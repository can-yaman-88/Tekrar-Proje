import type { ReasoningEffort } from '@domain/reasoning-effort';
import { StepSlider } from '@shared/ui';
import { EFFORT_HINT, EFFORT_LABEL, type EffortView, stepLabel } from '../model/effort';

/**
 * "Düşünme seviyesi": the slider for one model, the line saying what the
 * level is good for, and a way back to the default. Used on a
 * conversation's bar and in Settings beside the default model.
 */
export function EffortSlider({
  view,
  onChange,
  resetLabel,
  inheritedLabel = 'Ayarlar’dan',
  disabled = false,
}: {
  view: EffortView;
  onChange: (effort: ReasoningEffort | null) => void;
  /** The way back to "not chosen here"; shown only when a level is chosen here. */
  resetLabel: string;
  /** How a level that comes from elsewhere is marked. */
  inheritedLabel?: string;
  disabled?: boolean;
}) {
  if (view.steps === null || view.shown === null) {
    return <p className="text-xs text-fg-muted">{view.unavailable}</p>;
  }
  const sourceLabel = view.source === 'own' ? null : view.source === 'inherited' ? inheritedLabel : 'modelin varsayılanı';
  return (
    <div className="space-y-2">
      <p className="text-xs text-fg-muted">
        Düşünme seviyesi: <span className="font-semibold whitespace-nowrap text-fg">{stepLabel(view, view.shown)}</span>
        {sourceLabel ? <span className="whitespace-nowrap text-fg-muted"> · {sourceLabel}</span> : null}
      </p>
      <StepSlider
        label="Düşünme seviyesi"
        steps={view.steps}
        value={view.shown}
        onChange={onChange}
        disabled={disabled}
        ends={['Hızlı', 'Derin']}
      />
      <p className="text-xs text-fg-muted">{EFFORT_HINT[view.shown]}</p>
      {view.movedFrom ? (
        <p className="text-xs text-fg-muted">
          Seçtiğin “{EFFORT_LABEL[view.movedFrom]}” bu modelde yok; en yakını “{EFFORT_LABEL[view.shown]}” kullanılır.
        </p>
      ) : null}
      {view.unknownModel ? (
        <p className="text-xs text-fg-muted">Bu modelin seviyeleri listede yok; kabul etmezse model kendi varsayılanıyla cevap verir.</p>
      ) : null}
      {view.source === 'own' ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(null)}
          className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg disabled:opacity-60"
        >
          {resetLabel}
        </button>
      ) : null}
    </div>
  );
}
