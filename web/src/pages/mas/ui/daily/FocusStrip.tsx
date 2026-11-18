import { masMonthPath, masWeekPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes, weekStartOf } from '@shared/lib/date';
import { Skeleton } from '@shared/ui';
import { ChevronRight, GraduationCap, Target } from 'lucide-react';
import { Link } from 'react-router';
import type { MasDailyModel } from '../../model/useMasDaily';

/**
 * Bu haftanın odak şeridi: the milestones of this week, one line each —
 * "Bu hafta (Hafta 2/4): Projeler sayfası yayında — %40 tamamlandı". A click
 * opens the weekly page.
 */
export function FocusStrip({ vm }: { vm: MasDailyModel }) {
  if (vm.focusLoading) return <Skeleton className="h-12 w-full rounded-2xl" />;
  if (vm.focus.length === 0) {
    return (
      <Link
        to={masMonthPath()}
        className="neon-panel group flex items-center gap-3 px-4 py-3 text-sm text-fg-muted transition-colors hover:border-primary/60 hover:text-fg"
      >
        <Target className="size-4 shrink-0 text-fg-subtle group-hover:text-primary" aria-hidden />
        <span className="min-w-0 flex-1">Bu haftaya bağlı bir aylık hedef yok. Aylık sekmesinde bir hedef koy, dört haftaya bölünsün.</span>
        <ChevronRight className="size-4 shrink-0" aria-hidden />
      </Link>
    );
  }
  return (
    <section aria-label="Bu haftanın odak şeridi" className="neon-panel divide-y divide-border overflow-hidden">
      {vm.focus.map(({ milestone, goal, handle, goalHandle, progress }) => (
        <Link
          key={milestone.id}
          to={masWeekPath(weekStartOf(vm.today))}
          className="group flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 transition-colors hover:bg-surface-hover/60"
        >
          <Target className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="font-mono text-xs tracking-wide text-fg-subtle uppercase">
            Bu hafta (Hafta {milestone.weekNumber}/4){handle ? ` · ${handle}` : ''}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg" title={`${goalHandle ? `${goalHandle} · ` : ''}${goal.title}`}>
            {milestone.title}
          </span>
          {milestone.isExamWeek ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning-muted px-2 py-0.5 text-[11px] text-warning" title={milestone.examSummary ?? undefined}>
              <GraduationCap className="size-3" aria-hidden /> sınav haftası
            </span>
          ) : null}
          <span className="flex w-full items-center gap-2 sm:w-auto">
            <span className="h-1.5 w-full overflow-hidden rounded-full bg-background sm:w-28" aria-hidden>
              <span
                className={cn('block h-full rounded-full bg-primary', progress.percent > 0 && 'neon:shadow-[0_0_10px_var(--neon)]')}
                style={{ width: `${progress.percent}%` }}
              />
            </span>
            <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
              %{progress.percent} tamamlandı · {formatMinutes(progress.doneMinutes)}/{formatMinutes(milestone.allocatedMinutes)}
            </span>
          </span>
          <ChevronRight className="hidden size-4 shrink-0 text-fg-subtle group-hover:text-primary sm:block" aria-hidden />
        </Link>
      ))}
    </section>
  );
}
