import { z } from 'zod';
import { REASONING_EFFORTS } from '../domain/reasoning-effort.ts';

/** How hard the model thinks before answering; see domain/reasoning-effort.ts. */
export const ReasoningEffortSchema = z.enum(REASONING_EFFORTS);

/** `{}` lists the usable models; `{ test: "<model id>" }` tries one out. */
export const LlmModelsRequestSchema = z.object({
  test: z.string().min(2).max(120).optional(),
  /** The thinking level to try the model with; absent = the student's saved one. */
  effort: ReasoningEffortSchema.nullable().optional(),
});
export type LlmModelsRequest = z.infer<typeof LlmModelsRequestSchema>;

/** What a model lets the student choose about its thinking (domain ModelReasoning). */
export const ModelReasoningSchema = z.object({
  mode: z.enum(['levels', 'toggle', 'fixed']),
  /** Lowest first; "none" is there when thinking can be turned off. */
  efforts: z.array(ReasoningEffortSchema),
  defaultEffort: ReasoningEffortSchema.nullable(),
});

export const LlmModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Prompt price per million tokens, as reported by the provider. */
  promptPricePerMillion: z.number().nullable(),
  isFree: z.boolean(),
  /**
   * Its thinking controls. null: it does not think, or nothing about it can be
   * chosen. Absent from servers older than the effort setting.
   */
  reasoning: ModelReasoningSchema.nullable().default(null),
});
export type LlmModel = z.infer<typeof LlmModelSchema>;

export const LlmModelsResponseSchema = z.object({
  provider: z.enum(['openai', 'openrouter', 'gemini']),
  /** The project default, used when the student picks nothing. */
  defaultModel: z.string(),
  /** The student's current choice, if any. */
  selectedModel: z.string().nullable(),
  /** The student's thinking level, if any; null lets each model think as it does by default. */
  selectedEffort: ReasoningEffortSchema.nullable().default(null),
  models: z.array(LlmModelSchema),
  /** Present when the request asked for a test. */
  test: z
    .object({
      model: z.string(),
      ok: z.boolean(),
      message: z.string(),
      ms: z.number().int(),
      /** The level the test asked for; null when it asked for none. */
      effort: ReasoningEffortSchema.nullable().default(null),
      /** The provider refused that level and the model answered with its own default. */
      effortIgnored: z.boolean().default(false),
    })
    .nullable(),
});
export type LlmModelsResponse = z.infer<typeof LlmModelsResponseSchema>;
