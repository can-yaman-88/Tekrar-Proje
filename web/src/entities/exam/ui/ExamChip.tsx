import { cn } from '@shared/lib/cn';
import { Skeleton } from '@shared/ui';
import { Link } from 'react-router';
import type { ExamUrgency } from '../domain/exam';
import type { ExamChipModel } from '../model/exam.view-model';

const COUNTDOWN_TONE: Record<ExamUrgency, string> = {
  critical: 'text-danger',
  soon: 'text-warning',
  later: 'text-fg-muted',
};

export interface ExamChipProps {
  model: ExamChipModel;
  to?: string;
}

/** One upcoming exam: course, title and how many days are left. */
export function ExamChip({ model, to }: ExamChipProps) {
  const className = cn(
    'flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors',
    model.urgency === 'critical'
      ? 'border-danger/40 bg-danger-muted hover:border-danger'
      : 'border-border bg-surface hover:border-border-strong',
  );

  const inner = (
    <>
      <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: model.accent }} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-fg-muted">{model.courseLabel}</p>
        <p className="truncate text-sm font-medium text-fg">{model.title}</p>
      </div>
      <p className={cn('shrink-0 text-sm font-semibold tabular-nums', COUNTDOWN_TONE[model.urgency])}>
        {model.countdown}
      </p>
    </>
  );

  if (to) {
    return (
      <Link to={to} className={className} aria-label={`${model.courseLabel} · ${model.title} (${model.countdown})`}>
        {inner}
      </Link>
    );
  }

  return <div className={className}>{inner}</div>;
}

export function ExamChipSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
      <Skeleton className="h-8 w-1" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-4 w-28" />
      </div>
      <Skeleton className="h-4 w-10" />
    </div>
  );
}

