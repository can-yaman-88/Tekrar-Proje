// What a model lets the student choose about its thinking, as OpenRouter's
// catalogue says — for the model list (llm-models) and for every call, which
// sends the level the student chose moved to the nearest one the model takes.
//
// The catalogue (≈0.8 MB, ≈0.6 s) is read once per worker and kept for an
// hour. Failing to read it is never fatal: the level then goes out as it is,
// and a provider that refuses it is asked again without one.
import { z } from 'zod';
import {
  isReasoningEffort,
  type ModelReasoning,
  type ReasoningEffort,
  sortEfforts,
  TOGGLE_ON,
} from '../domain/reasoning-effort.ts';

/**
 * OpenRouter's word on a model's thinking. Absent: it does not think.
 * `supported_efforts` absent: no levels to choose from (on/off at most).
 * `mandatory`: thinking cannot be turned off — "none" would be refused.
 */
export const OpenRouterReasoningSchema = z.object({
  supported_efforts: z.array(z.string()).nullable().optional(),
  default_effort: z.string().nullable().optional(),
  default_enabled: z.boolean().nullable().optional(),
  supports_max_tokens: z.boolean().nullable().optional(),
  mandatory: z.boolean().nullable().optional(),
});

/** Every level the gateway takes, for `supported_efforts: null` ("all of them"). */
const ALL_EFFORTS: ReasoningEffort[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** A model that takes a thinking budget: OpenRouter turns a level into a share of it. */
const BUDGET_EFFORTS: ReasoningEffort[] = ['low', 'medium', 'high'];

/** OpenRouter's description of a model's thinking, as the app's choice. */
export function reasoningFromCatalogue(raw: z.infer<typeof OpenRouterReasoningSchema> | null | undefined): ModelReasoning | null {
  if (!raw) return null;
  const mandatory = raw.mandatory === true;
  const declared = raw.supported_efforts === null ? ALL_EFFORTS : raw.supported_efforts;
  const levels = declared ? sortEfforts(declared) : raw.supports_max_tokens ? BUDGET_EFFORTS : [];
  const thinking = levels.filter((effort) => effort !== 'none');
  // Off by default: the slider rests on "none" (OpenRouter: default_enabled false, or default_effort "none").
  const offByDefault = !mandatory && (raw.default_enabled === false || raw.default_effort === 'none');
  const declaredDefault = isReasoningEffort(raw.default_effort) ? raw.default_effort : null;

  if (thinking.length === 0) {
    if (mandatory) return { mode: 'fixed', efforts: [], defaultEffort: null };
    return { mode: 'toggle', efforts: ['none', TOGGLE_ON], defaultEffort: offByDefault ? 'none' : TOGGLE_ON };
  }
  if (thinking.length === 1 && mandatory) return { mode: 'fixed', efforts: [], defaultEffort: null };
  return {
    mode: 'levels',
    efforts: mandatory ? thinking : ['none', ...thinking],
    defaultEffort: offByDefault ? 'none' : declaredDefault,
  };
}

const CatalogueSchema = z.object({
  data: z.array(z.object({ id: z.string(), reasoning: OpenRouterReasoningSchema.nullable().optional().catch(null) })),
});

const KEEP_MS = 60 * 60_000;
const READ_TIMEOUT_MS = 4_000;
let kept: { at: number; byModel: Map<string, ModelReasoning | null> } | null = null;
let reading: Promise<Map<string, ModelReasoning | null> | null> | null = null;

async function readCatalogue(baseUrl: string, apiKey: string): Promise<Map<string, ModelReasoning | null> | null> {
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const parsed = CatalogueSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return new Map(parsed.data.data.map((model) => [model.id, reasoningFromCatalogue(model.reasoning)]));
  } catch (error) {
    console.warn(JSON.stringify({ event: 'model_catalogue_unread', message: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

/**
 * The model's thinking controls: null when it does not think (or offers
 * nothing to choose), undefined when the catalogue could not be read or does
 * not list it — then the level goes out as chosen.
 */
export async function catalogueReasoning(baseUrl: string, apiKey: string, model: string): Promise<ModelReasoning | null | undefined> {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    reading ??= readCatalogue(baseUrl, apiKey).finally(() => (reading = null));
    const byModel = await reading;
    if (byModel) kept = { at: Date.now(), byModel };
    else if (!kept) return undefined;
  }
  return kept.byModel.has(model) ? kept.byModel.get(model) : undefined;
}

/** Tests only: forget the catalogue. */
export function forgetCatalogue(): void {
  kept = null;
  reading = null;
}
