import { cn } from '@shared/lib/cn';
import { Badge, type BadgeTone } from '@shared/ui';
import { CheckSquare, ChevronRight, Sparkles, Square } from 'lucide-react';
import { Link } from 'react-router';
import type { MasteryLevel } from '../domain/topic';

export interface TopicRowModel {
  id: string;
  title: string;
  weekLabel: string | null;
  mastery: MasteryLevel;
  masteryLabel: string;
  reviewLabel: string | null;
  /** Shown in the warning colour when the review is due or late. */
  reviewIsDue?: boolean;
  /** "Son çalışma 3 gün önce · güven 4/5" — what the last review looked like. */
  lastReviewLabel?: string | null;
  statsLabel: string | null;
  hasAdvancedMaterial: boolean;
  /** False: dimmed, labelled "Döngü dışı" instead of a mastery level. Defaults to true. */
  inStudyCycle?: boolean;
  /** True: topic skipped in class ("İşlenmedi"); planners generate no work for it. */
  notCovered?: boolean;
}

const MASTERY_TONE: Record<MasteryLevel, BadgeTone> = {
  new: 'neutral',
  weak: 'danger',
  learning: 'warning',
  solid: 'success',
};

export interface TopicRowProps {
  model: TopicRowModel;
  /** Link destination for the topic's own screen. */
  to?: string;
  /** Callback when clicked if not a Link. */
  onClick?: (topicId: string) => void;
  /** Omitted on read-only screens. */
  onToggleAdvanced?: (topicId: string, hasAdvancedMaterial: boolean) => void;
  toggleDisabled?: boolean;
  /** Edit mode: a click ticks the row, and a checkbox replaces its other controls. */
  selection?: { selected: boolean; onToggle: (topicId: string) => void };
}

export function TopicRow({ model, to, onClick, onToggleAdvanced, toggleDisabled = false, selection }: TopicRowProps) {
  const inCycle = model.inStudyCycle !== false;
  const metaLine = [model.weekLabel, model.statsLabel].filter(Boolean).join(' · ');

  const mainContent = (
    <div className="min-w-0 flex-1 space-y-1">
      {metaLine ? <p className="text-xs text-fg-muted">{metaLine}</p> : null}
      <p className="text-sm font-medium text-fg">{model.title}</p>
      {model.reviewLabel ? (
        <p className={cn('text-xs font-medium', model.reviewIsDue ? 'text-warning' : 'text-fg-muted')}>
          {model.reviewLabel}
        </p>
      ) : null}
      {model.lastReviewLabel ? <p className="text-xs text-fg-muted">{model.lastReviewLabel}</p> : null}
    </div>
  );

  const sideContent = (
    <div className="flex shrink-0 items-center gap-2.5">
      {model.hasAdvancedMaterial && inCycle && !onToggleAdvanced ? (
        <Badge tone="primary">
          <Sparkles className="size-3" aria-hidden />
          Zor soru
        </Badge>
      ) : null}
      {model.notCovered ? <Badge tone="warning">İşlenmedi</Badge> : null}
      <Badge tone={inCycle ? MASTERY_TONE[model.mastery] : 'neutral'}>
        {inCycle ? model.masteryLabel : 'Döngü dışı'}
      </Badge>
      {selection ? (
        selection.selected ? (
          <CheckSquare className="size-5 text-primary" aria-hidden />
        ) : (
          <Square className="size-5 text-fg-subtle" aria-hidden />
        )
      ) : onToggleAdvanced && inCycle ? (
        <button
          type="button"
          role="switch"
          aria-checked={model.hasAdvancedMaterial}
          aria-label={`${model.title} için elimde ileri seviye sorular var`}
          disabled={toggleDisabled}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleAdvanced(model.id, !model.hasAdvancedMaterial);
          }}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
            model.hasAdvancedMaterial
              ? 'border-primary bg-primary-muted text-primary'
              : 'border-border bg-surface-muted text-fg-muted hover:text-fg',
          )}
        >
          <Sparkles className="size-3" aria-hidden />
          Zor soru
        </button>
      ) : to || onClick ? (
        <ChevronRight className="size-4 text-fg-subtle" aria-hidden />
      ) : null}
    </div>
  );

  const containerClass = cn(
    'flex items-center justify-between gap-4 rounded-xl border bg-surface px-4 py-3.5 transition-colors',
    selection?.selected
      ? 'border-primary bg-primary-muted/20'
      : 'border-border hover:border-border-strong',
    (!inCycle || model.notCovered) && !selection?.selected && 'opacity-65',
  );

  if (selection) {
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={selection.selected}
        aria-label={`${model.title}${inCycle ? '' : ' (döngü dışı)'}`}
        onClick={() => selection.onToggle(model.id)}
        className={cn(containerClass, 'w-full text-left')}
      >
        {mainContent}
        {sideContent}
      </button>
    );
  }

  if (to) {
    return (
      <Link to={to} className={containerClass} aria-label={`${model.title} — tekrar durumu`}>
        {mainContent}
        {sideContent}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={() => onClick(model.id)}
        aria-label={`${model.title} — tekrar durumu`}
        className={cn(containerClass, 'w-full text-left')}
      >
        {mainContent}
        {sideContent}
      </button>
    );
  }

  return (
    <div className={containerClass}>
      {mainContent}
      {sideContent}
    </div>
  );
}
