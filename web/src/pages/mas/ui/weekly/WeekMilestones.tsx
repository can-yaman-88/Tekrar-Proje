import { MILESTONE_STATUS_LABEL } from '@entities/mas';
import { DistributeButton } from '@features/mas-milestone-distribute';
import { masMonthPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { Button, EmptyState, Skeleton } from '@shared/ui';
import { CheckCircle2, ChevronRight, Flag, Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { MasWeeklyModel } from '../../model/useMasWeekly';
import { ExamWeekBadge, HandleChip, ProgressLine } from '../MilestoneBits';

/** Bu haftanın kilometre taşları: what the monthly goals give this week, each one a click from its tasks. */
export function WeekMilestones({ vm }: { vm: MasWeeklyModel }) {
  return (
    <section aria-labelledby="mas-milestones-title" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Flag className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-milestones-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Bu haftanın kilometre taşları
        </h2>
        <Link to={masMonthPath(vm.weekStart)} className="ml-auto inline-flex items-center gap-1 text-xs text-fg-muted hover:text-primary">
          Aylık hedefler <ChevronRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {vm.milestonesLoading ? (
        <Skeleton className="h-36 w-full rounded-2xl" />
      ) : vm.milestones.length === 0 ? (
        <EmptyState
          icon={Flag}
          title="Bu haftaya düşen kilometre taşı yok"
          message="Aylık sekmesinde bir hedef koy; dört haftaya bölünür ve her hafta burada bir kilometre taşı olur."
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {vm.milestones.map((row) => {
            const { milestone, goal, progress } = row;
            const done = milestone.status === 'completed';
            const over = milestone.weekEnd < vm.today;
            return (
              <li key={milestone.id} className={cn('neon-panel flex min-w-0 flex-col gap-3 p-4', done && 'opacity-75')}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <HandleChip handle={row.handle} />
                  <HandleChip handle={row.goalHandle} className="border-border text-fg-muted" />
                  <span className="min-w-0 truncate text-xs text-fg-muted" title={goal.title}>
                    {goal.title}
                  </span>
                  <span className="ml-auto font-mono text-[11px] text-fg-subtle tabular-nums">
                    {milestone.weekNumber}/4 · {formatShortDate(milestone.weekStart)} – {formatShortDate(milestone.weekEnd)}
                  </span>
                </div>
                <div className="space-y-1">
                  <p className="flex items-start gap-2 font-semibold text-fg">
                    {done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-label="tamamlandı" /> : null}
                    <span>{milestone.title}</span>
                  </p>
                  {milestone.focusNote ? <p className="text-[13px] text-fg-muted">{milestone.focusNote}</p> : null}
                  {milestone.isExamWeek ? <ExamWeekBadge summary={milestone.examSummary} /> : null}
                </div>
                <div className="space-y-1.5">
                  <ProgressLine percent={progress.percent} />
                  <p className="flex flex-wrap justify-between gap-x-3 font-mono text-xs text-fg-muted tabular-nums">
                    <span>
                      %{progress.percent} · {formatMinutes(progress.doneMinutes)} / {formatMinutes(milestone.allocatedMinutes)}
                    </span>
                    <span>
                      {progress.doneTasks}/{progress.totalTasks} görev · {MILESTONE_STATUS_LABEL[milestone.status].toLocaleLowerCase('tr')}
                    </span>
                  </p>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  {done || over ? null : <DistributeButton distributor={vm.distributor} request={vm.distributeRequest(row)} />}
                  <Button size="sm" variant="secondary" icon={Plus} onClick={() => vm.addFor(row)}>
                    Görev ekle
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
