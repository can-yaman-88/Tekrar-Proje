import { z } from 'zod';
import { effortRank, type ReasoningEffort } from '../domain/reasoning-effort.ts';
import { LlmError } from '../errors.ts';
import { postJsonWithRetry, THOUGHT_OUT_HINT } from './fetch-with-retry.ts';
import { assertAttachmentSize, assertPromptSize } from './guards.ts';
import { parseStructured, toStrictJsonSchema } from './json-schema.ts';
import type { LlmProvider, StructuredRequest, StructuredResult } from './provider.ts';

const GenerateContentSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  modelVersion: z.string().optional(),
  usageMetadata: z
    .object({
      candidatesTokenCount: z.number().int().nonnegative().optional(),
      thoughtsTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

/** Gemini 2.5 thinks within a token budget; 0 turns thinking off where the model allows it. */
const THINKING_BUDGET: Record<ReasoningEffort, number> = {
  none: 0,
  minimal: 512,
  low: 1_024,
  medium: 8_192,
  high: 16_384,
  xhigh: 24_576,
  max: 24_576,
};

/** Gemini's own words for a thinking level: a level on Gemini 3, a budget before it. */
export function thinkingConfig(model: string, effort: ReasoningEffort | null | undefined): Record<string, unknown> | null {
  if (!effort) return null;
  if (/gemini-3/.test(model)) return { thinkingLevel: effortRank(effort) <= effortRank('low') ? 'low' : 'high' };
  return { thinkingBudget: THINKING_BUDGET[effort] };
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    /** For the whole answer, retries included. */
    private readonly timeoutMs: number,
    private readonly maxOutputTokens: number,
    /** How hard to think; null sends nothing and the model decides. */
    private readonly effort: ReasoningEffort | null = null,
  ) {}

  async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    assertPromptSize(request.user);
    assertAttachmentSize(request);

    const deadline = Date.now() + this.timeoutMs;
    const thinking = thinkingConfig(this.model, this.effort);
    const post = (withThinking: boolean) => postJsonWithRetry(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      { 'x-goog-api-key': this.apiKey },
      {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: request.user },
              // Gemini takes images as inline base64 parts.
              ...(request.images ?? []).map((image) => ({
                inlineData: { mimeType: image.mimeType, data: image.base64 },
              })),
              // PDFs too: Gemini reads every page, handwriting included.
              ...(request.files ?? []).map((file) => ({
                inlineData: { mimeType: file.mimeType, data: file.base64 },
              })),
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: toStrictJsonSchema(request.schema),
          maxOutputTokens: Math.min(request.maxOutputTokens ?? this.maxOutputTokens, this.maxOutputTokens),
          ...(withThinking && thinking ? { thinkingConfig: thinking } : {}),
        },
      },
      { attempts: 3, deadline },
    );

    let effortIgnored = false;
    let raw: unknown;
    try {
      raw = await post(true);
    } catch (error) {
      // A level this model does not take (Pro cannot think 0 tokens): asked again with the model's own.
      if (!thinking || !(error instanceof LlmError) || error.status !== 400) throw error;
      effortIgnored = true;
      console.warn(JSON.stringify({ event: 'llm_effort_refused', model: this.model, effort: this.effort, message: error.message.slice(0, 300) }));
      raw = await post(false);
    }

    const parsed = GenerateContentSchema.safeParse(raw);
    if (!parsed.success) throw new LlmError('invalid_output', 'Unexpected Gemini response shape.', { cause: parsed.error });

    const blockReason = parsed.data.promptFeedback?.blockReason;
    if (blockReason) throw new LlmError('refused', `Prompt blocked: ${blockReason}`);

    const candidate = parsed.data.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') {
      // Thinking counts against the output limit here too: say so when that is what used it up.
      const thoughts = parsed.data.usageMetadata?.thoughtsTokenCount ?? 0;
      throw new LlmError('invalid_output', `Model output was truncated (${thoughts} thinking tokens).`, {
        hint: thoughts > 0 ? THOUGHT_OUT_HINT : undefined,
      });
    }
    const text = candidate?.content?.parts.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new LlmError('invalid_output', `Model returned no content (${candidate?.finishReason ?? 'unknown'}).`);

    return {
      data: parseStructured(text, request.schema, request.salvage),
      model: parsed.data.modelVersion ?? this.model,
      outputTokens: parsed.data.usageMetadata?.candidatesTokenCount ?? null,
      ...(effortIgnored ? { effortIgnored } : {}),
    };
  }
}
