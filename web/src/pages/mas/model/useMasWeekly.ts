import type { IsoDate } from '@contracts/enums.contract';
import { mondayOf } from '@domain/mas-goals';
import { useExamsBetween } from '@entities/exam';
import { useMasGoals, useMasProjects, useMasTasks, useUpdateMasTask, type MasTask } from '@entities/mas';
import { useWeekTasks } from '@entities/task';
import { useCapacityBudget } from '@features/capacity';
import { useMilestoneDistributor, type DistributeRequest } from '@features/mas-milestone-distribute';
import { addDays, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { freeDaysOf, goalMonths, milestoneRows, progressByMilestone, weekBoard, weekLoads, weekSummary, type MilestoneRow } from './mas-plan';
import { useMasShell } from './useMasShell';

/** A milestone overlapping the week may start or end this many days beyond it (weeks run 6–11 days). */
const MILESTONE_REACH = 11;

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/** "?week=2026-11-09" → that week's Monday; anything else → this week. */
export function weekFromParam(param: string | null, today: IsoDate): IsoDate {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !Number.isNaN(Date.parse(`${param}T00:00:00Z`))) return mondayOf(param);
  return weekStartOf(today);
}

/**
 * MAS · Haftalık: the week in numbers (a sentence and seven days of load),
 * the milestones the monthly goals give it — spread into tasks with one
 * click — and the week's board, day by day.
 */
export function useMasWeekly() {
  const today = useToday();
  const shell = useMasShell();
  const [params, setParams] = useSearchParams();
  const weekStart = weekFromParam(params.get('week'), today);
  const weekEnd = addDays(weekStart, 6);
  const reachFrom = addDays(weekStart, -MILESTONE_REACH);
  const reachTo = addDays(weekEnd, MILESTONE_REACH);

  const projects = useMasProjects();
  const tasks = useMasTasks(weekStart);
  const capacity = useCapacityBudget();
  const studyTasks = useWeekTasks(reachFrom, reachTo);
  const exams = useExamsBetween(reachFrom, reachTo);
  const months = goalMonths(today, weekStart, weekEnd);
  const goals = useMasGoals(months.from, months.to);
  const update = useUpdateMasTask();
  const distributor = useMilestoneDistributor();

  const masTasks = useMemo(() => tasks.data ?? [], [tasks.data]);
  const goalList = useMemo(() => goals.data ?? [], [goals.data]);
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const projectById = useMemo(() => new Map(projectList.map((project) => [project.id, project])), [projectList]);

  // Every day a milestone of the week can reach, so its free days are known.
  const reachLoads = useMemo(
    () =>
      weekLoads({
        weekStart: reachFrom,
        days: 7 + 2 * MILESTONE_REACH,
        budgetByWeekday: capacity.budgetByWeekday,
        studyTasks: studyTasks.data ?? [],
        masTasks,
        exams: exams.data ?? [],
      }),
    [capacity.budgetByWeekday, exams.data, masTasks, reachFrom, studyTasks.data],
  );
  const days = useMemo(() => reachLoads.filter((day) => day.date >= weekStart && day.date <= weekEnd), [reachLoads, weekEnd, weekStart]);

  const progress = useMemo(() => progressByMilestone(goalList, masTasks), [goalList, masTasks]);
  const milestones = useMemo(() => milestoneRows(goalList, progress, shell.handles, weekStart, weekEnd), [goalList, progress, shell.handles, weekEnd, weekStart]);
  const summary = useMemo(() => weekSummary(masTasks, milestones, weekStart), [masTasks, milestones, weekStart]);
  const board = useMemo(
    () => weekBoard(masTasks, weekStart, new Set(milestones.map((row) => row.milestone.id))),
    [masTasks, milestones, weekStart],
  );
  const weekDays = useMemo(() => board.days.map((day) => day.date), [board.days]);

  const milestoneById = useMemo(() => {
    const out = new Map<string, { handle: string | null; title: string }>();
    for (const goal of goalList) for (const week of goal.milestones) out.set(week.id, { handle: shell.handles.milestone.get(week.id) ?? null, title: week.title });
    return out;
  }, [goalList, shell.handles]);

  const distributeRequest = useCallback(
    (row: MilestoneRow): DistributeRequest => ({
      milestone: row.milestone,
      projectId: row.goal.projectId,
      days: freeDaysOf(reachLoads, row.milestone),
      linkedMinutes: row.progress.plannedMinutes,
    }),
    [reachLoads],
  );

  const goTo = useCallback(
    (start: IsoDate | null) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (start === null || start === weekStartOf(today)) next.delete('week');
          else next.set('week', start);
          return next;
        },
        { replace: true },
      ),
    [setParams, today],
  );

  const setStatus = useCallback((task: MasTask, status: MasTask['status']) => update.mutate({ id: task.id, changes: { status } }, { onError }), [update]);
  const moveTo = useCallback(
    (task: MasTask, scheduledDate: string | null) => update.mutate({ id: task.id, changes: { scheduledDate } }, { onError }),
    [update],
  );

  /** A new task for a day of the week, or for a milestone (its first day still ahead, its project). */
  const addFor = useCallback(
    (row: MilestoneRow) => {
      const first = row.milestone.weekStart > today ? row.milestone.weekStart : today;
      shell.openTask(null, {
        milestoneId: row.milestone.id,
        projectId: row.goal.projectId,
        scheduledDate: first <= row.milestone.weekEnd ? first : row.milestone.weekEnd,
      });
    },
    [shell, today],
  );

  return {
    today,
    shell,
    weekStart,
    weekEnd,
    isThisWeek: weekStart === weekStartOf(today),
    previous: () => goTo(addDays(weekStart, -7)),
    next: () => goTo(addDays(weekStart, 7)),
    thisWeek: () => goTo(null),
    isLoading: projects.isPending || tasks.isPending,
    error: projects.error ?? tasks.error ?? null,
    retry: () => {
      void projects.refetch();
      void tasks.refetch();
    },
    loadsReady: capacity.isReady && studyTasks.data !== undefined && tasks.data !== undefined,
    days,
    summary,
    milestones,
    milestonesLoading: goals.isPending,
    distributor,
    distributeRequest,
    addFor,
    board,
    weekDays,
    projects: projectList,
    projectById,
    milestoneById,
    setStatus,
    moveTo,
  };
}

export type MasWeeklyModel = ReturnType<typeof useMasWeekly>;
