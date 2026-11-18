// The writers behind the outside tools — study material, quizzes, the
// Feynman check, a research plan and its report — each its own model call
// with its own prompt, run against what is left of the answer's time.
import type { z } from 'zod';
import { createLlmProvider, type ImagePart, type StructuredResult } from '../../_shared/llm/index.ts';
import type { ToolContext } from './context.ts';

/** Less than this left for a writer, and it does not start: the answer still has to be written. */
export const MIN_WRITER_MS = 12_000;
/** What a writer leaves when the answer can hand on: this step's last writes and the hand-off, not a whole next step. */
const HANDED_ON_RESERVE_MS = 6_000;

/**
 * Time a writer leaves for what comes after it. `alone` is what the rest of
 * the answer needs on this worker; when the answer can hand on to a fresh
 * one, the rest gets that worker's time instead.
 */
export function reserveAfter(ctx: Pick<ToolContext, 'canHandOn'>, alone: number): number {
  return ctx.canHandOn() ? Math.min(alone, HANDED_ON_RESERVE_MS) : alone;
}

/** Thrown when a writer would run past the answer's deadline. */
export class OutOfTimeError extends Error {
  constructor() {
    super('Bu cevabın süresi yetmedi; aynı isteği tekrar sorarsan baştan yazarım.');
    this.name = 'OutOfTimeError';
  }
}

export interface WriterRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  schemaName: string;
  images?: readonly ImagePart[];
  maxOutputTokens?: number;
  /** Time to leave for what comes after: the answer's own last step. */
  reserveMs: number;
}

/**
 * An outside AI writes the document itself (mcp-server): the first time a
 * writer runs, `write` keeps the brief it would have sent a model — the
 * topic's place in the syllabus, the mistake book, the lecturer's material,
 * the rules of the kind — for the outside AI to write from; the second time,
 * it takes the draft the outside AI sent, checked against the same schema.
 * Everything after the writer (topics, the mixed set's order, the canvas,
 * the drafts on Kartlar) runs as it does for Tekrar's own model.
 */
export interface OutsideWriter {
  /** The drafts sent with the call, by the writer's schemaName: 'quiz', 'study_material', 'flashcards', 'feynman_review'. */
  drafts: ReadonlyMap<string, unknown>;
  /** The writers that ran without a draft, with their brief. */
  asked: { schemaName: string; system: string; user: string; schema: z.ZodType<unknown> }[];
}

/** Thrown by `write` when the outside AI has not sent this writer's draft yet: its brief is in `asked`. */
export class DraftNeededError extends Error {
  constructor(readonly schemaName: string) {
    super('Bu içeriği dış yapay zekâ yazacak; yazım talimatı ona gönderildi.');
    this.name = 'DraftNeededError';
  }
}

function outsideDraft<T>(outside: OutsideWriter, request: WriterRequest<T>): StructuredResult<T> {
  const draft = outside.drafts.get(request.schemaName);
  if (draft === undefined) {
    outside.asked.push({ schemaName: request.schemaName, system: request.system, user: request.user, schema: request.schema as z.ZodType<unknown> });
    throw new DraftNeededError(request.schemaName);
  }
  const parsed = request.schema.safeParse(draft);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Gönderilen içerik beklenen biçimde değil (${issue?.path.join('.') || 'içerik'}: ${issue?.message ?? 'geçersiz'}).`);
  }
  return { data: parsed.data, model: 'outside', outputTokens: null };
}

export async function write<T>(ctx: ToolContext, request: WriterRequest<T>): Promise<StructuredResult<T>> {
  if (ctx.outside) return outsideDraft(ctx.outside, request);
  const left = ctx.deadline - Date.now() - request.reserveMs;
  if (left < MIN_WRITER_MS) throw new OutOfTimeError();
  // All of what is left, not LLM_TIMEOUT_MS: a slow thinker cut off at a fixed
  // limit fails although the answer still had the time.
  const llm = createLlmProvider(
    { ...ctx.env, LLM_TIMEOUT_MS: Math.max(1_000, left) },
    ctx.settings.model,
    ctx.settings.apiKey,
    ctx.settings.effort,
  );
  const started = Date.now();
  const result = await llm.generateStructured({
    system: request.system,
    user: request.user,
    images: request.images,
    schema: request.schema,
    schemaName: request.schemaName,
    maxOutputTokens: Math.min(ctx.env.LLM_MAX_OUTPUT_TOKENS, request.maxOutputTokens ?? ctx.env.LLM_MAX_OUTPUT_TOKENS),
  });
  ctx.meter.calls++;
  ctx.meter.ms += Date.now() - started;
  ctx.meter.outputTokens += result.outputTokens ?? 0;
  return result;
}
