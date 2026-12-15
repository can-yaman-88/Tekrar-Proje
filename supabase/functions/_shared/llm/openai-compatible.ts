import { z } from 'zod';
import { effortFor, effortRank, type ModelReasoning, type ReasoningEffort } from '../domain/reasoning-effort.ts';
import { LlmError } from '../errors.ts';
import { postJsonWithRetry, THOUGHT_OUT_HINT } from './fetch-with-retry.ts';
import { assertAttachmentSize, assertPromptSize } from './guards.ts';
import { parseStructured, toStrictJsonSchema } from './json-schema.ts';
import type { FilePart, ImagePart, LlmProvider, LlmProviderName, StructuredRequest, StructuredResult } from './provider.ts';

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } };

/**
 * Chat Completions takes images and PDFs as data URLs inside the user
 * message. OpenRouter reads a PDF with the model's own file support, or OCRs
 * it first for a model without one.
 */
export function userContent(
  text: string,
  images: readonly ImagePart[] | undefined,
  files: readonly FilePart[] | undefined = undefined,
): string | ContentPart[] {
  if ((!images || images.length === 0) && (!files || files.length === 0)) return text;
  return [
    { type: 'text', text },
    ...(images ?? []).map((image): ContentPart => ({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
    })),
    ...(files ?? []).map((file): ContentPart => ({
      type: 'file',
      file: { filename: file.filename, file_data: `data:${file.mimeType};base64,${file.base64}` },
    })),
  ];
}

const ChatCompletionSchema = z.object({
  model: z.string().optional(),
  error: z.object({ message: z.string(), code: z.union([z.number(), z.string()]).nullable().optional() }).optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable(),
        message: z.object({
          content: z.string().nullable(),
          refusal: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1)
    .optional(),
  usage: z
    .object({
      completion_tokens: z.number().int().nonnegative().nullable().optional(),
      completion_tokens_details: z
        .object({ reasoning_tokens: z.number().int().nonnegative().nullable().optional() })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export interface OpenAiCompatibleOptions {
  /** 'openai' or any OpenAI-compatible gateway such as 'openrouter'. */
  name: LlmProviderName;
  apiKey: string;
  model: string;
  /** For the whole answer, retries included. */
  timeoutMs: number;
  maxOutputTokens: number;
  baseUrl: string;
  /** Extra headers required by the gateway (OpenRouter's attribution headers). */
  headers?: Record<string, string>;
  /** How hard to think; null or absent sends nothing and the model thinks as it does by default. */
  effort?: ReasoningEffort | null;
  /**
   * What the model takes (the gateway's catalogue): the chosen level is moved
   * to the nearest one it has. undefined from it = unknown, sent as chosen.
   */
  reasoningOf?: (model: string) => Promise<ModelReasoning | null | undefined>;
}

/** Below this, an answer would be cut off mid-list: better to say the balance is empty. */
const MIN_RETRY_TOKENS = 1_024;
/** The balance moves between the refusal and the retry; stay a little under it. */
const RETRY_MARGIN_TOKENS = 32;
/** Less than this left, and asking again with less thinking could only time out. */
const MIN_LOW_EFFORT_MS = 15_000;

/**
 * Asked again after the model thought its whole output limit away. On most
 * gateways max_tokens counts the thinking too, so a long thinker can end with
 * finish_reason "length" and no answer at all; lower effort leaves it room.
 */
const LOW_EFFORT: Record<LlmProviderName, Record<string, unknown>> = {
  openai: { reasoning_effort: 'low' },
  openrouter: { reasoning: { effort: 'low' } },
  gemini: {},
};

/**
 * The student's thinking level, in each gateway's words. OpenRouter takes the
 * whole scale and translates it per model (a share of the output limit for
 * models that take a thinking budget). OpenAI has no "max": its top is "xhigh".
 */
export function effortParams(name: LlmProviderName, effort: ReasoningEffort | null | undefined): Record<string, unknown> {
  if (!effort) return {};
  switch (name) {
    case 'openrouter':
      return { reasoning: { effort } };
    case 'openai':
      return { reasoning_effort: effort === 'max' ? 'xhigh' : effort };
    case 'gemini':
      return {};
  }
}

/**
 * How a provider says "this model does not take that setting": a 400 (or a
 * 422, or OpenRouter's 404 for "no endpoint takes these parameters"). Asked
 * again without the level, the model answers with its own.
 */
const EFFORT_REFUSED = new Set([400, 404, 422]);

/** A cut-off answer the model spent thinking: worth one more try with less of it. */
class ThoughtOut {
  constructor(readonly reasoningTokens: number) {}
}

/** Chat Completions with strict JSON-schema structured outputs. */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: LlmProviderName;

  constructor(private readonly options: OpenAiCompatibleOptions) {
    this.name = options.name;
  }

  async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    assertPromptSize(request.user);
    assertAttachmentSize(request);

    const limit = Math.min(request.maxOutputTokens ?? this.options.maxOutputTokens, this.options.maxOutputTokens);
    // One budget for the answer: the 402 retry below spends what is left of it.
    const deadline = Date.now() + this.options.timeoutMs;
    const effort = await this.effortForModel();
    const thinking = effortParams(this.name, effort);
    let effortIgnored = false;
    const send = (maxTokens: number, extra: Record<string, unknown> = {}) =>
      postJsonWithRetry(
        `${this.options.baseUrl}/chat/completions`,
        { Authorization: `Bearer ${this.options.apiKey}`, ...this.options.headers },
        {
          model: this.options.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: userContent(request.user, request.images, request.files) },
          ],
          max_tokens: maxTokens,
          response_format: {
            type: 'json_schema',
            json_schema: { name: request.schemaName, strict: true, schema: toStrictJsonSchema(request.schema) },
          },
          ...(effortIgnored ? {} : thinking),
          ...extra,
        },
        { attempts: 3, deadline },
      );
    // A level the model does not take costs one quick refusal, never the answer.
    const sendWithEffort = async (maxTokens: number): Promise<unknown> => {
      try {
        return await send(maxTokens);
      } catch (error) {
        const refused = error instanceof LlmError && error.status !== undefined && EFFORT_REFUSED.has(error.status);
        if (!refused || effortIgnored || Object.keys(thinking).length === 0) throw error;
        effortIgnored = true;
        console.warn(JSON.stringify({
          event: 'llm_effort_refused',
          model: this.options.model,
          effort,
          message: error.message.slice(0, 300),
        }));
        return await send(maxTokens);
      }
    };

    let maxTokens = limit;
    let raw: unknown;
    try {
      raw = await sendWithEffort(maxTokens);
    } catch (error) {
      // A 402 is priced at the worst case: the whole output limit. When the
      // gateway says how much the balance still covers, and that is enough for
      // a real answer, ask again within it — the answer itself rarely needs a
      // tenth of the reservation.
      const affordable = error instanceof LlmError ? error.affordableTokens : undefined;
      if (affordable === undefined || affordable < MIN_RETRY_TOKENS || affordable >= limit) throw error;
      console.warn(JSON.stringify({ event: 'llm_limit_lowered_for_balance', requested: limit, affordable }));
      maxTokens = affordable - RETRY_MARGIN_TOKENS;
      raw = await sendWithEffort(maxTokens);
    }

    const first = this.read(raw, request);
    if (!(first instanceof ThoughtOut)) return effortIgnored ? { ...first, effortIgnored } : first;

    const thoughtOut = new LlmError(
      'invalid_output',
      `Model output was truncated after ${first.reasoningTokens} reasoning tokens.`,
      { hint: THOUGHT_OUT_HINT },
    );
    if (deadline - Date.now() < MIN_LOW_EFFORT_MS) throw thoughtOut;
    // Asked for "low" or less already: asking again with low would think as much, or more.
    const chosen = effortIgnored ? null : effort;
    if (chosen !== null && effortRank(chosen) <= effortRank('low')) throw thoughtOut;
    console.warn(JSON.stringify({
      event: 'llm_reasoning_exhausted',
      model: this.options.model,
      reasoningTokens: first.reasoningTokens,
      maxTokens,
    }));
    let second: StructuredResult<T> | ThoughtOut;
    try {
      second = this.read(await send(maxTokens, LOW_EFFORT[this.name]), request);
    } catch (error) {
      // A gateway that does not take the effort setting says nothing new: the first failure is the story.
      console.warn(JSON.stringify({ event: 'llm_low_effort_failed', message: error instanceof Error ? error.message : String(error) }));
      throw thoughtOut;
    }
    if (second instanceof ThoughtOut) throw thoughtOut;
    return effortIgnored ? { ...second, effortIgnored } : second;
  }

  /** The student's level as this model takes it: the nearest it has, nothing for a model that does not think. */
  private async effortForModel(): Promise<ReasoningEffort | null> {
    const chosen = this.options.effort ?? null;
    if (chosen === null || !this.options.reasoningOf) return chosen;
    const reasoning = await this.options.reasoningOf(this.options.model).catch(() => undefined);
    return effortFor(chosen, reasoning);
  }

  /** The completion, checked; a ThoughtOut when the model spent its limit thinking. */
  private read<T>(raw: unknown, request: StructuredRequest<T>): StructuredResult<T> | ThoughtOut {
    const parsed = ChatCompletionSchema.safeParse(raw);
    if (!parsed.success)
      throw new LlmError('invalid_output', `Unexpected ${this.name} response shape.`, { cause: parsed.error });

    // OpenRouter can report upstream failures in a 200 response body.
    if (parsed.data.error) throw new LlmError('unavailable', `Gateway error: ${parsed.data.error.message}`);

    const [choice] = parsed.data.choices ?? [];
    if (choice?.message.refusal) throw new LlmError('refused', `Model refused: ${choice.message.refusal}`);
    if (choice?.finish_reason === 'length') {
      const reasoningTokens = parsed.data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      if (reasoningTokens > 0) return new ThoughtOut(reasoningTokens);
      throw new LlmError('invalid_output', 'Model output was truncated.');
    }
    if (!choice?.message.content) throw new LlmError('invalid_output', 'Model returned empty content.');

    return {
      data: parseStructured(choice.message.content, request.schema, request.salvage),
      model: parsed.data.model ?? this.options.model,
      outputTokens: parsed.data.usage?.completion_tokens ?? null,
    };
  }
}
