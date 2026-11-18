import { useUpcomingExams } from '@entities/exam';
import { groupMasTasks, useMasGoals, useMasProjects, useMasTasks, useUpdateMasTask, type MasTask } from '@entities/mas';
import { useWeekTasks } from '@entities/task';
import { useCapacityBudget } from '@features/capacity';
import { addDays, isoWeekday, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';
import { academicBridge, pulseSegments, todaysPulse } from './mas-page';
import { goalMonths, laterThisWeek, milestoneRows, progressByMilestone } from './mas-plan';
import { useMasShell } from './useMasShell';

/** How far the academic bridge looks ahead. */
const BRIDGE_DAYS = 14;

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/**
 * MAS · Günlük: today only — the day's pulse, this week's milestones in one
 * strip, the radar and the academic bridge, the command box, and the tasks
 * that are late or due today. The study side is read here and never written.
 */
export function useMasDaily() {
  const today = useToday();
  const shell = useMasShell();
  const projects = useMasProjects();
  const tasks = useMasTasks();
  const capacity = useCapacityBudget();
  const studyTasks = useWeekTasks(today, useMemo(() => addDays(today, BRIDGE_DAYS), [today]));
  const exams = useUpcomingExams(today);
  const months = goalMonths(today);
  const goals = useMasGoals(months.from, months.to);
  const update = useUpdateMasTask();

  const masTasks = useMemo(() => tasks.data ?? [], [tasks.data]);
  const goalList = useMemo(() => goals.data ?? [], [goals.data]);
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const projectById = useMemo(() => new Map(projectList.map((project) => [project.id, project])), [projectList]);

  const pulse = useMemo(
    () =>
      todaysPulse({
        today,
        // The day's budget before MAS: the pulse shows MAS taking its share.
        capacityMinutes: capacity.budgetByWeekday[isoWeekday(today)] ?? 0,
        studyTasks: studyTasks.data ?? [],
        masTasks,
      }),
    [capacity.budgetByWeekday, masTasks, studyTasks.data, today],
  );

  const bridge = useMemo(
    () => academicBridge({ today, studyTasks: studyTasks.data ?? [], exams: exams.data ?? [] }),
    [exams.data, studyTasks.data, today],
  );

  const progress = useMemo(() => progressByMilestone(goalList, masTasks), [goalList, masTasks]);
  const focus = useMemo(() => milestoneRows(goalList, progress, shell.handles, today, today), [goalList, progress, shell.handles, today]);

  // Today's board: late and today only; the rest of the week lives on the weekly page.
  const sections = useMemo(
    () => groupMasTasks(masTasks, today).filter(({ section }) => section === 'overdue' || section === 'today'),
    [masTasks, today],
  );
  const laterCount = useMemo(() => laterThisWeek(masTasks, today, weekStartOf(today)), [masTasks, today]);

  const milestoneById = useMemo(() => {
    const out = new Map<string, { handle: string | null; title: string }>();
    for (const goal of goalList) for (const week of goal.milestones) out.set(week.id, { handle: shell.handles.milestone.get(week.id) ?? null, title: week.title });
    return out;
  }, [goalList, shell.handles]);

  const setStatus = useCallback((task: MasTask, status: MasTask['status']) => update.mutate({ id: task.id, changes: { status } }, { onError }), [update]);
  const moveTo = useCallback(
    (task: MasTask, scheduledDate: string | null) => update.mutate({ id: task.id, changes: { scheduledDate } }, { onError }),
    [update],
  );

  return {
    today,
    shell,
    isLoading: projects.isPending || tasks.isPending,
    error: projects.error ?? tasks.error ?? null,
    retry: () => {
      void projects.refetch();
      void tasks.refetch();
    },
    pulse,
    segments: pulseSegments(pulse),
    pulseReady: capacity.isReady && studyTasks.data !== undefined && tasks.data !== undefined,
    bridge,
    bridgeLoading: studyTasks.isPending || exams.isPending,
    projects: projectList,
    projectById,
    focus,
    focusLoading: goals.isPending,
    sections,
    laterCount,
    milestoneById,
    setStatus,
    moveTo,
  };
}

export type MasDailyModel = ReturnType<typeof useMasDaily>;
