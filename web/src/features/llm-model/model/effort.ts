import type { LlmModel } from '@contracts/llm-models.contract';
import { effortFor, type ModelReasoning, type ReasoningEffort, restingEffort } from '@domain/reasoning-effort';

export const EFFORT_LABEL: Record<ReasoningEffort, string> = {
  none: 'Kapalı',
  minimal: 'En az',
  low: 'Düşük',
  medium: 'Orta',
  high: 'Yüksek',
  xhigh: 'Çok yüksek',
  max: 'En yüksek',
};

/** One line under the slider: what the level is good for, and what it costs. */
export const EFFORT_HINT: Record<ReasoningEffort, string> = {
  none: 'Düşünmeden cevaplar: en hızlı ve en ucuz. Basit işler için.',
  minimal: 'Çok kısa düşünür: hızlı, basit sorular için.',
  low: 'Kısa düşünür: hızlı, çoğu günlük iş için yeterli.',
  medium: 'Dengeli: çoğu soru için iyi bir hız–özen dengesi.',
  high: 'Derin düşünür: zor problemler için. Daha yavaş ve daha pahalı.',
  xhigh: 'Çok derin düşünür: uzun çözümler, zor ispatlar. Belirgin şekilde yavaş.',
  max: 'Modelin en derin düşünmesi: en yavaş ve en pahalı.',
};

/** A model the catalogue does not describe: the usual scale, the provider is the judge. */
const UNKNOWN_SCALE: ModelReasoning = { mode: 'levels', efforts: ['none', 'low', 'medium', 'high'], defaultEffort: null };

/**
 * What the slider shows for one model.
 *
 * `choice` is the level saved where the slider lives (a conversation, or
 * Settings); `inherited` is what applies when it is null (Settings' level,
 * for a conversation). The knob sits on the level the model will actually
 * get: the saved one moved to the nearest the model takes, else the
 * model's own default.
 */
export interface EffortView {
  /** null: nothing to choose (it does not think, or decides by itself). */
  steps: { value: ReasoningEffort; label: string }[] | null;
  /** Why there is nothing to choose; null when there is. */
  unavailable: string | null;
  /** The catalogue does not know this model: shown the usual scale. */
  unknownModel: boolean;
  shown: ReasoningEffort | null;
  /** Where `shown` comes from. */
  source: 'own' | 'inherited' | 'model';
  /** The saved level this model does not take, when it was moved to `shown`. */
  movedFrom: ReasoningEffort | null;
}

export function effortView(
  model: Pick<LlmModel, 'reasoning'> | null | undefined,
  choice: ReasoningEffort | null,
  inherited: ReasoningEffort | null = null,
): EffortView {
  const known = model !== null && model !== undefined;
  const reasoning = known ? model.reasoning : UNKNOWN_SCALE;
  const base = { unknownModel: !known, movedFrom: null };
  if (reasoning === null) {
    return { ...base, steps: null, unavailable: 'Bu model ayrı bir düşünme adımı kullanmıyor; seviye seçilemez.', shown: null, source: 'model' };
  }
  if (reasoning.mode === 'fixed') {
    return { ...base, steps: null, unavailable: 'Bu model her zaman düşünür; ne kadar düşüneceğine kendisi karar verir.', shown: null, source: 'model' };
  }
  const steps =
    reasoning.mode === 'toggle'
      ? [
          { value: 'none' as const, label: 'Kapalı' },
          { value: reasoning.efforts.find((effort) => effort !== 'none') ?? ('medium' as const), label: 'Açık' },
        ]
      : reasoning.efforts.map((effort) => ({ value: effort, label: EFFORT_LABEL[effort] }));
  const wanted = choice ?? inherited;
  const fitted = effortFor(wanted, reasoning);
  const shown = fitted ?? restingEffort(reasoning);
  return {
    ...base,
    steps,
    unavailable: null,
    shown,
    source: choice !== null ? 'own' : inherited !== null ? 'inherited' : 'model',
    movedFrom: wanted !== null && fitted !== null && fitted !== wanted && reasoning.mode === 'levels' ? wanted : null,
  };
}

/** A step's name as the slider says it ("Açık" on a model that only turns thinking on or off). */
export function stepLabel(view: EffortView, effort: ReasoningEffort | null): string {
  if (effort === null) return '—';
  return view.steps?.find((step) => step.value === effort)?.label ?? EFFORT_LABEL[effort];
}
