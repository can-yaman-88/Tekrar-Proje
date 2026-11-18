// How hard a model thinks before it answers: one scale for every provider.
//
// The scale is OpenRouter's (itself OpenAI's, stretched both ways): from
// "none" — no thinking step at all — to "max". Not every model takes every
// level: OpenRouter's catalogue says which ones each model accepts, and the
// app offers only those. A choice made for one model is carried to another
// by moving it to the nearest level the new model has.

/** Lowest first. */
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const isReasoningEffort = (value: unknown): value is ReasoningEffort =>
  typeof value === 'string' && (REASONING_EFFORTS as readonly string[]).includes(value);

/** Position on the scale; higher thinks more. */
export const effortRank = (effort: ReasoningEffort): number => REASONING_EFFORTS.indexOf(effort);

/** The given levels, known ones only, lowest first and each once. */
export function sortEfforts(efforts: readonly string[]): ReasoningEffort[] {
  return REASONING_EFFORTS.filter((effort) => efforts.includes(effort));
}

/**
 * What a model lets the student choose.
 *
 * - `levels`: a scale (`efforts`, lowest first; "none" in it when thinking
 *   can be turned off).
 * - `toggle`: thinking on or off, nothing between: `efforts` is
 *   ["none", "medium"], shown as Kapalı / Açık.
 * - `fixed`: it always thinks, and how much is the model's own business.
 */
export type ReasoningMode = 'levels' | 'toggle' | 'fixed';

export interface ModelReasoning {
  mode: ReasoningMode;
  efforts: ReasoningEffort[];
  /** Where the model sits when nothing is sent; null when the catalogue does not say. */
  defaultEffort: ReasoningEffort | null;
}

/** The level a toggle model's "Açık" is stored as. */
export const TOGGLE_ON: ReasoningEffort = 'medium';

/**
 * The offered level closest to the one wanted. On a tie the lower one wins:
 * between "too slow" and "a little less careful", the student is not kept
 * waiting. "none" is only ever chosen for "none" — a student who asked for
 * some thinking never gets none, unless none is all there is.
 */
export function nearestEffort(wanted: ReasoningEffort, offered: readonly ReasoningEffort[]): ReasoningEffort | null {
  if (offered.length === 0) return null;
  if (offered.includes(wanted)) return wanted;
  const thinking = wanted === 'none' ? offered : offered.filter((effort) => effort !== 'none');
  const pool = thinking.length > 0 ? thinking : offered;
  let best: ReasoningEffort | null = null;
  for (const effort of pool) {
    if (best === null) {
      best = effort;
      continue;
    }
    const distance = Math.abs(effortRank(effort) - effortRank(wanted));
    const bestDistance = Math.abs(effortRank(best) - effortRank(wanted));
    if (distance < bestDistance || (distance === bestDistance && effortRank(effort) < effortRank(best))) best = effort;
  }
  return best;
}

/**
 * The level to send to this model for a stored choice: null means "send
 * nothing, let the model think as it does by default". A model the catalogue
 * knows nothing about (null) gets the choice as it is — the provider is the
 * judge, and the call falls back to no setting if it refuses.
 */
export function effortFor(choice: ReasoningEffort | null, reasoning: ModelReasoning | null | undefined): ReasoningEffort | null {
  if (choice === null) return null;
  if (reasoning === undefined) return choice;
  if (reasoning === null || reasoning.mode === 'fixed') return null;
  if (reasoning.mode === 'toggle') return choice === 'none' ? 'none' : TOGGLE_ON;
  return nearestEffort(choice, reasoning.efforts);
}

/** Where the slider sits for this model when the student has not chosen: the model's own default. */
export function restingEffort(reasoning: ModelReasoning): ReasoningEffort | null {
  if (reasoning.mode === 'fixed') return null;
  if (reasoning.mode === 'toggle') return reasoning.defaultEffort === 'none' ? 'none' : TOGGLE_ON;
  if (reasoning.defaultEffort) return nearestEffort(reasoning.defaultEffort, reasoning.efforts);
  // The catalogue does not say: the middle of what the model takes, medium when it has it.
  if (reasoning.efforts.includes('medium')) return 'medium';
  const thinking = reasoning.efforts.filter((effort) => effort !== 'none');
  return thinking[Math.floor((thinking.length - 1) / 2)] ?? reasoning.efforts[0] ?? null;
}
