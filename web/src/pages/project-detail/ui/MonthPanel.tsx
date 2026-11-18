import { MAS_GOAL_TITLE_MAX } from '@contracts/mas.contract';
import { monthLabel, mondayOf } from '@domain/mas-goals';
import { carriedForm, InlineTitle, NewGoalForm } from '@features/mas-goal-planner';
import { masMonthPath, masWeekPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { Button, Menu, MenuItem, MenuSeparator, SegmentedControl, Skeleton, Spinner } from '@shared/ui';
import { CalendarPlus, CheckCircle2, ChevronRight, GraduationCap, MoreHorizontal, PencilLine, RotateCcw, Sparkles, Target, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import type { ProjectDetailModel } from '../model/useProjectDetailPage';

const MONTH_OPTIONS = [
  { value: 'this' as const, label: 'Bu ay' },
  { value: 'next' as const, label: 'Gelecek ay' },
];

/**
 * The project's month: its goal (M…) cut into four weeks around the exams,
 * how far it is, this week's milestone — or, with no goal yet, last month's
 * to carry forward ("Aralık'ı planla — aynısı mı?") or a new one. Past
 * months sit underneath as a strip.
 */
export function MonthPanel({ vm }: { vm: ProjectDetailModel }) {
  const { month, planner, project } = vm;
  if (!project) return null;
  const goal = month?.goal ?? null;
  const planning = goal !== null && planner.planning === goal.id;
  return (
    <section aria-labelledby="month-title" className="neon-panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Target className="size-[18px] text-primary" aria-hidden />
        <h2 id="month-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          {monthLabel(vm.viewMonth)} hedefi
        </h2>
        <SegmentedControl label="Hangi ay" options={MONTH_OPTIONS} value={vm.monthView} onChange={vm.setMonthView} className="ml-auto" />
      </div>

      {vm.goalsLoading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : goal && month ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            {vm.goalHandle(goal) ? (
              <span className="mt-0.5 inline-flex h-5 items-center rounded-md border border-primary/40 px-1.5 font-mono text-[11px] font-semibold text-primary">
                {vm.goalHandle(goal)}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <InlineTitle
                value={goal.title}
                label="Hedefin adı"
                maxLength={MAS_GOAL_TITLE_MAX}
                onSave={(title) => planner.renameGoal(goal, title)}
                className="text-base font-semibold text-fg"
              />
              {goal.status === 'completed' ? <p className="text-xs text-primary">Tamamlandı</p> : null}
            </div>
            <div className="text-right">
              <p className="font-mono text-lg text-fg tabular-nums">%{month.progress.percent}</p>
              <p className="font-mono text-[11px] text-fg-muted tabular-nums">
                {formatMinutes(month.progress.creditedMinutes)} / {formatMinutes(goal.targetTotalMinutes)}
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
              <MenuItem icon={Sparkles} onSelect={() => void planner.replan(goal)}>
                {goal.milestones.length > 0 ? 'Yeniden planla (4 haftaya böl)' : '4 haftaya böl'}
              </MenuItem>
              {goal.status === 'completed' ? (
                <MenuItem icon={RotateCcw} onSelect={() => planner.setGoalStatus(goal, 'active')}>
                  Yeniden aç
                </MenuItem>
              ) : (
                <MenuItem icon={CheckCircle2} onSelect={() => planner.setGoalStatus(goal, 'completed')}>
                  Tamamlandı olarak işaretle
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem icon={Trash2} onSelect={() => void planner.deleteGoal(goal)}>
                Sil
              </MenuItem>
            </Menu>
          </div>
          <Bar percent={month.progress.percent} expected={month.progress.expectedPercent} />
          {goal.strategyNote ? <p className="text-[13px] text-fg-muted">{goal.strategyNote}</p> : null}
          {planning ? (
            <p className="flex items-center gap-2 rounded-xl border border-dashed border-primary/50 px-4 py-5 font-mono text-xs text-fg-muted">
              <Spinner className="size-3.5" /> takvim ve sınavlar okunuyor, ay 4 haftaya bölünüyor…
            </p>
          ) : month.weeks.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-muted">
              Henüz haftalara bölünmedi.
              <Button size="sm" icon={Sparkles} onClick={() => void planner.replan(goal)}>
                4 haftaya böl
              </Button>
            </div>
          ) : (
            <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {month.weeks.map(({ milestone, progress, isNow }) => (
                <li
                  key={milestone.id}
                  className={cn(
                    'flex min-w-0 flex-col gap-1.5 rounded-xl border bg-background/60 p-3',
                    isNow ? 'border-primary/70 neon-ring' : milestone.isExamWeek ? 'border-warning/50' : 'border-border',
                    milestone.allocatedMinutes === 0 && 'opacity-60',
                  )}
                >
                  <p className="flex items-center gap-1.5 font-mono text-[11px] text-fg-subtle tabular-nums">
                    <span className="font-semibold text-fg uppercase">{milestone.weekNumber}. hafta</span>
                    {vm.milestoneHandle(milestone.id) ? <span className="text-primary">{vm.milestoneHandle(milestone.id)}</span> : null}
                    <span className="ml-auto">%{progress.percent}</span>
                  </p>
                  <p className="font-mono text-[11px] text-fg-subtle">
                    {formatShortDate(milestone.weekStart)} – {formatShortDate(milestone.weekEnd)}
                    {isNow ? ' · bu hafta' : ''}
                  </p>
                  {milestone.isExamWeek ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-warning" title={milestone.examSummary ?? undefined}>
                      <GraduationCap className="size-3" aria-hidden /> sınav haftası
                    </span>
                  ) : null}
                  <p className={cn('text-[13px] text-fg', milestone.status === 'completed' && 'line-through decoration-fg-subtle')}>{milestone.title}</p>
                  <span className="mt-auto block h-1 overflow-hidden rounded-full bg-background" aria-hidden>
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${progress.percent}%` }} />
                  </span>
                  <p className="font-mono text-[11px] text-fg-muted tabular-nums">
                    {formatMinutes(progress.doneMinutes)} / {formatMinutes(milestone.allocatedMinutes)} · {progress.doneTasks}/{progress.totalTasks} görev
                  </p>
                  {isNow ? (
                    <Link to={masWeekPath(mondayOf(vm.today))} className="inline-flex items-center gap-1 text-[11px] text-fg-muted hover:text-primary">
                      Haftalık planda aç <ChevronRight className="size-3" aria-hidden />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : vm.goalForm !== 'closed' ? (
        <NewGoalForm
          planner={planner}
          projects={vm.projects}
          monthDate={vm.viewMonth}
          projectHandles={new Map()}
          projectId={project.id}
          initial={vm.goalForm === 'carry' && vm.carry ? carriedForm(vm.carry) : null}
          onDone={() => vm.setGoalForm('closed')}
        />
      ) : vm.carry ? (
        <div className="space-y-3 rounded-xl border border-dashed border-primary/50 p-4">
          <p className="text-sm text-fg">
            <CalendarPlus className="mr-1.5 inline size-4 text-primary" aria-hidden />
            {monthLabel(vm.carry.monthDate)} hedefin: <span className="font-medium">{vm.carry.title}</span> ({formatMinutes(vm.carry.targetTotalMinutes)}).{' '}
            {monthLabel(vm.viewMonth)} için de aynısı mı?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              icon={Sparkles}
              loading={planner.planning !== null}
              onClick={() => {
                if (vm.carry) {
                  const problem = planner.carryForward(vm.carry, vm.viewMonth);
                  if (problem) vm.setGoalForm('carry');
                }
              }}
            >
              Aynısıyla planla
            </Button>
            <Button size="sm" variant="secondary" icon={PencilLine} onClick={() => vm.setGoalForm('carry')}>
              Düzenleyerek planla
            </Button>
            <Button size="sm" variant="ghost" onClick={() => vm.setGoalForm('new')}>
              Yeni hedef
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-muted">
          {monthLabel(vm.viewMonth)} için hedef yok. Ayın hedefi, sınav haftaları gözetilerek dört haftaya bölünür.
          <Button size="sm" icon={Target} onClick={() => vm.setGoalForm('new')}>
            Hedef koy
          </Button>
        </div>
      )}

      {vm.history.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
          <span className="mr-1 font-mono text-[11px] tracking-wider text-fg-subtle uppercase">Geçmiş aylar</span>
          {vm.history.map(({ goal: past, percent }) => (
            <Link
              key={past.id}
              to={masMonthPath(past.monthDate)}
              title={past.title}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 font-mono text-[11px] tabular-nums',
                percent >= 100 || past.status === 'completed' ? 'border-primary/60 text-primary' : 'border-border text-fg-muted hover:text-fg',
              )}
            >
              {monthLabel(past.monthDate).split(' ')[0]?.slice(0, 3)} %{percent}
              {percent >= 100 || past.status === 'completed' ? ' ✓' : ''}
            </Link>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Finished minutes against the target, with a tick where the plan says it should be by today. */
function Bar({ percent, expected }: { percent: number; expected: number }) {
  return (
    <span className="relative block h-2 overflow-hidden rounded-full bg-background" aria-hidden>
      <span className="block h-full rounded-full bg-[var(--project)] neon:shadow-[0_0_10px_var(--project)]" style={{ width: `${Math.min(100, percent)}%` }} />
      {expected > 0 && expected < 100 ? <span className="absolute top-0 h-full w-0.5 bg-fg-subtle" style={{ left: `${expected}%` }} title={`Plana göre %${expected}`} /> : null}
    </span>
  );
}
