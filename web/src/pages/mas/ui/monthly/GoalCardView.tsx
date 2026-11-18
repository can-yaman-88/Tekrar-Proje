import { MAS_GOAL_TITLE_MAX, MAS_MILESTONE_TITLE_MAX } from '@contracts/mas.contract';
import { GOAL_STATUS_LABEL, projectVars } from '@entities/mas';
import { InlineMinutes, InlineTitle } from '@features/mas-goal-planner';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { Button, Menu, MenuItem, MenuSeparator, Spinner } from '@shared/ui';
import { Archive, ArchiveRestore, CheckCircle2, ChevronRight, Circle, MoreHorizontal, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { projectPath } from '@shared/config';
import { Link } from 'react-router';
import type { GoalCard } from '../../model/mas-plan';
import type { MasMonthlyModel } from '../../model/useMasMonthly';
import { ExamWeekBadge, HandleChip, ProgressLine } from '../MilestoneBits';

/** One monthly goal (M1…) and its four weeks side by side — each week's title and minutes editable in place. */
export function GoalCardView({ card, vm }: { card: GoalCard; vm: MasMonthlyModel }) {
  const { goal, progress, project } = card;
  const { planner } = vm;
  const planning = planner.planning === goal.id;
  const archived = goal.status === 'archived';
  const completed = goal.status === 'completed';
  return (
    <li className={cn('neon-panel space-y-4 p-4 sm:p-5', archived && 'opacity-60')} style={projectVars(project?.color ?? null)}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <HandleChip handle={card.handle} className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <InlineTitle
            value={goal.title}
            label="Hedefin adı"
            maxLength={MAS_GOAL_TITLE_MAX}
            onSave={(title) => planner.renameGoal(goal, title)}
            className="text-base font-semibold text-fg"
          />
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
            {project ? (
              <Link to={projectPath(project.id)} className="inline-flex items-center gap-1.5 hover:text-[var(--project)]">
                <span className="size-2 rounded-full bg-[var(--project)]" aria-hidden />
                {vm.shell.projectHandles.get(project.id) ? `${vm.shell.projectHandles.get(project.id)} · ` : ''}
                {project.title}
              </Link>
            ) : (
              <span>projesiz hedef</span>
            )}
            {goal.status !== 'active' ? <span className="rounded-full border border-border px-2 py-0.5">{GOAL_STATUS_LABEL[goal.status]}</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="text-right">
            <p className="font-mono text-lg text-fg tabular-nums">%{progress.percent}</p>
            <p className="font-mono text-[11px] text-fg-muted tabular-nums">
              {formatMinutes(progress.creditedMinutes)} / {formatMinutes(goal.targetTotalMinutes)}
            </p>
          </div>
          <Menu
            label={`${goal.title} işlemleri`}
            trigger={(props) => (
              <button {...props} aria-label={`${goal.title} işlemleri`} className="grid size-8 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-fg">
                <MoreHorizontal className="size-4" aria-hidden />
              </button>
            )}
          >
            {vm.canPlan && !archived ? (
              <MenuItem icon={Sparkles} onSelect={() => void planner.replan(goal)}>
                {goal.milestones.length > 0 ? 'Yeniden planla (4 haftaya böl)' : '4 haftaya böl'}
              </MenuItem>
            ) : null}
            {completed ? (
              <MenuItem icon={RotateCcw} onSelect={() => planner.setGoalStatus(goal, 'active')}>
                Yeniden aç
              </MenuItem>
            ) : (
              <MenuItem icon={CheckCircle2} onSelect={() => planner.setGoalStatus(goal, 'completed')}>
                Tamamlandı olarak işaretle
              </MenuItem>
            )}
            {archived ? (
              <MenuItem icon={ArchiveRestore} onSelect={() => planner.setGoalStatus(goal, 'active')}>
                Arşivden çıkar
              </MenuItem>
            ) : (
              <MenuItem icon={Archive} onSelect={() => planner.setGoalStatus(goal, 'archived')}>
                Arşivle
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem icon={Trash2} onSelect={() => void planner.deleteGoal(goal)}>
              Sil
            </MenuItem>
          </Menu>
        </div>
      </div>

      <ProgressLine percent={progress.percent} />
      {goal.strategyNote ? <p className="text-[13px] text-fg-muted">{goal.strategyNote}</p> : null}

      {planning ? (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-primary/50 px-4 py-6 font-mono text-xs text-fg-muted">
          <Spinner className="size-3.5" /> takvim ve sınavlar okunuyor, ay 4 haftaya bölünüyor…
        </p>
      ) : card.weeks.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-muted">
          Henüz haftalara bölünmedi.
          {vm.canPlan ? (
            <Button size="sm" icon={Sparkles} onClick={() => void planner.replan(goal)}>
              4 haftaya böl
            </Button>
          ) : null}
        </div>
      ) : (
        <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {card.weeks.map(({ milestone, handle, progress: week }) => {
            const now = milestone.weekStart <= vm.today && vm.today <= milestone.weekEnd;
            const done = milestone.status === 'completed';
            return (
              <li
                key={milestone.id}
                className={cn(
                  'flex min-w-0 flex-col gap-2 rounded-xl border bg-background/60 p-3',
                  now ? 'border-primary/70 neon-ring' : milestone.isExamWeek ? 'border-warning/50' : 'border-border',
                  milestone.allocatedMinutes === 0 && 'opacity-60',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold tracking-wide text-fg uppercase">{milestone.weekNumber}. Hafta</span>
                  <HandleChip handle={handle} />
                  <span className="ml-auto font-mono text-sm text-primary tabular-nums">%{milestone.weightPercent}</span>
                  <button
                    type="button"
                    onClick={() => planner.setWeekStatus(milestone, done ? 'active' : 'completed')}
                    aria-label={done ? `${milestone.weekNumber}. hafta: yeniden aç` : `${milestone.weekNumber}. hafta: tamamlandı`}
                    aria-pressed={done}
                    className="grid size-6 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-primary"
                  >
                    {done ? <CheckCircle2 className="size-4 text-primary" aria-hidden /> : <Circle className="size-4" aria-hidden />}
                  </button>
                </div>
                <p className="font-mono text-[11px] text-fg-subtle tabular-nums">
                  {formatShortDate(milestone.weekStart)} – {formatShortDate(milestone.weekEnd)}
                  {now ? ' · bu hafta' : ''}
                </p>
                {milestone.isExamWeek ? <ExamWeekBadge summary={milestone.examSummary} compact /> : null}
                {milestone.isExamWeek && milestone.examSummary ? <p className="text-[11px] text-warning">{milestone.examSummary}</p> : null}
                <InlineTitle
                  value={milestone.title}
                  label={`${milestone.weekNumber}. haftanın kilometre taşı`}
                  maxLength={MAS_MILESTONE_TITLE_MAX}
                  onSave={(title) => planner.renameWeek(milestone, title)}
                  className={cn('text-sm font-medium text-fg', done && 'line-through decoration-fg-subtle')}
                />
                {milestone.focusNote ? <p className="text-xs text-fg-muted">{milestone.focusNote}</p> : null}
                <div className="mt-auto space-y-1.5 pt-1">
                  <ProgressLine percent={week.percent} />
                  <p className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-fg-muted">
                    <span className="font-mono tabular-nums">
                      {formatMinutes(week.doneMinutes)} /{' '}
                      {archived ? (
                        formatMinutes(milestone.allocatedMinutes)
                      ) : (
                        <InlineMinutes
                          value={milestone.allocatedMinutes}
                          label={`${milestone.weekNumber}. haftanın dakikası`}
                          onSave={(minutes) => planner.setWeekMinutes(goal, milestone.weekNumber, minutes)}
                        />
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      {week.doneTasks}/{week.totalTasks} görev
                    </span>
                  </p>
                  <Link to={vm.weekLink(milestone)} className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-primary">
                    Haftalık planda aç <ChevronRight className="size-3.5" aria-hidden />
                  </Link>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </li>
  );
}
