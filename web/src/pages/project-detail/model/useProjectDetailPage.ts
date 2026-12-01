import type { IsoDate } from '@contracts/enums.contract';
import { addMonths, monthStartOf, planHandles } from '@domain/mas-goals';
import { useExamsBetween } from '@entities/exam';
import {
  useEnsureMasRoutines,
  effortBetween,
  measuredByTask,
  projectHandles,
  totalEffort,
  useMasGoals,
  useMasLinks,
  useMasPages,
  useMasProjects,
  useMasProjectStats,
  useMasSessions,
  useMasTasks,
  useUpdateMasProject,
  useUpdateMasTask,
  type MasGoal,
  type MasProject,
  type MasTask,
} from '@entities/mas';
import { useWeekTasks } from '@entities/task';
import { useCapacityBudget } from '@features/capacity';
import { useGoalPlanner } from '@features/mas-goal-planner';
import {
  carrySuggestion,
  goalOfMonth,
  pastGoals,
  projectMonthOf,
  sleepSuggestion,
  splitProjectTasks,
  usePageActions,
  useProjectFreeze,
} from '@features/mas-project-room';
import type { MasTaskDefaults, MilestoneOption } from '@features/mas-task-form';
import { weekLoads } from '@features/mas-week-load';
import { addDays, formatDayShort, formatMinutes, localDateOf, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/** How many months back the room reads goals and tasks: the month strip's history. */
const HISTORY_MONTHS = 5;
/** How far ahead an exam makes "Dondur" offer to sleep until after it. */
const EXAM_HORIZON_DAYS = 28;

type TaskDialog = { open: false } | { open: true; task: MasTask | null; defaults: MasTaskDefaults };

/**
 * A project's own room: where it was left (Bağlam çapası), its links, this
 * month's goal and its four weeks, the time it took, its pages, its tasks on
 * a day and in the pool, and its scratchpad.
 */
export function useProjectDetailPage(projectId: string) {
  const today = useToday();
  const thisMonth = monthStartOf(today);
  const firstMonth = addMonths(thisMonth, -HISTORY_MONTHS);
  const weekStart = weekStartOf(today);
  const weekEnd = addDays(weekStart, 6);

  const projects = useMasProjects();
  const stats = useMasProjectStats();
  const pages = useMasPages();
  const links = useMasLinks();
  const goals = useMasGoals(firstMonth, addMonths(thisMonth, 1));
  useEnsureMasRoutines();
  const tasks = useMasTasks(firstMonth);
  const sessions = useMasSessions(firstMonth);
  const exams = useExamsBetween(today, addDays(today, EXAM_HORIZON_DAYS));
  const capacity = useCapacityBudget();
  const studyTasks = useWeekTasks(weekStart, weekEnd);
  const updateTask = useUpdateMasTask();
  const updateProject = useUpdateMasProject();
  const planner = useGoalPlanner();
  const pageActions = usePageActions();

  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const project = projectList.find((one) => one.id === projectId) ?? null;
  const goalList = useMemo(() => goals.data ?? [], [goals.data]);
  const taskList = useMemo(() => tasks.data ?? [], [tasks.data]);
  const sessionList = useMemo(() => sessions.data ?? [], [sessions.data]);
  const allPages = useMemo(() => pages.data ?? [], [pages.data]);
  const myPages = useMemo(
    () => allPages.filter((page) => page.projectId === projectId).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
    [allPages, projectId],
  );
  const myLinks = useMemo(() => (links.data ?? []).filter((link) => link.projectId === projectId), [links.data, projectId]);
  const own = (stats.data ?? []).find((row) => row.projectId === projectId) ?? null;

  // This month and the next; a goal's progress from the tasks linked to its weeks.
  const [monthView, setMonthView] = useState<'this' | 'next'>('this');
  const viewMonth = monthView === 'this' ? thisMonth : addMonths(thisMonth, 1);
  const goal = goalOfMonth(goalList, projectId, viewMonth);
  const month = goal ? projectMonthOf(goal, taskList, today) : null;
  const carry = monthView === 'this' ? carrySuggestion(goalList, projectId, thisMonth) : carrySuggestion(goalList, projectId, viewMonth);
  const history = pastGoals(goalList, projectId, thisMonth).map((past) => ({
    goal: past,
    percent: projectMonthOf(past, taskList, today).progress.percent,
  }));
  const plan = useMemo(
    () =>
      planHandles(
        goalList,
        goalList.flatMap((one) => one.milestones.map((week) => ({ ...week, goalId: one.id }))),
        today,
      ),
    [goalList, today],
  );

  // Tasks: on a day (the cockpit's) and in the pool; time measured on each.
  const split = useMemo(() => splitProjectTasks(taskList, projectId), [projectId, taskList]);
  const measured = useMemo(() => measuredByTask(sessionList), [sessionList]);
  const pageTitle = useMemo(() => new Map(myPages.map((page) => [page.id, page.title])), [myPages]);
  const pageCounts = useMemo(() => {
    const out = new Map<string, { open: number; done: number }>();
    for (const task of taskList) {
      if (!task.pageId || task.projectId !== projectId) continue;
      const row = out.get(task.pageId) ?? { open: 0, done: 0 };
      if (task.status === 'todo') row.open += 1;
      else if (task.status === 'done') row.done += 1;
      out.set(task.pageId, row);
    }
    return out;
  }, [projectId, taskList]);

  // Effort: this week, and all time (measured, or estimated where nothing was measured).
  const weekEffort = useMemo(
    () => effortBetween({ projectId, tasks: taskList, sessions: sessionList, from: weekStart, to: weekEnd, localDate: localDateOf }),
    [projectId, sessionList, taskList, weekEnd, weekStart],
  );
  const accuracy = useMemo(() => {
    let estimate = 0;
    let actual = 0;
    for (const task of taskList) {
      if (task.projectId !== projectId || task.status !== 'done') continue;
      const minutes = measured.get(task.id);
      if (!minutes) continue;
      estimate += task.estimatedMinutes;
      actual += minutes;
    }
    return estimate === 0 ? null : { estimate, actual, ratio: actual / estimate };
  }, [measured, projectId, taskList]);

  // "Gün seç": this week's days ahead, each with the time it has free.
  const loads = useMemo(
    () =>
      weekLoads({
        weekStart,
        budgetByWeekday: capacity.budgetByWeekday,
        studyTasks: studyTasks.data ?? [],
        masTasks: taskList,
        exams: [],
      }),
    [capacity.budgetByWeekday, studyTasks.data, taskList, weekStart],
  );
  const daysAhead = useMemo(() => loads.map((day) => day.date).filter((date) => date >= today), [loads, today]);
  const freeOn = useMemo(() => new Map(loads.map((day) => [day.date, day.pulse.freeMinutes])), [loads]);
  const dayLabel = useCallback(
    (date: IsoDate) => {
      const free = freeOn.get(date);
      return free === undefined || !capacity.isReady ? formatDayShort(date) : `${formatDayShort(date)} · ${free > 0 ? `${formatMinutes(free)} boş` : 'dolu'}`;
    },
    [capacity.isReady, freeOn],
  );
  const freestDay = useMemo(() => {
    let best: IsoDate | null = null;
    let most = -1;
    for (const date of daysAhead) {
      const free = freeOn.get(date) ?? 0;
      if (free > most) {
        most = free;
        best = date;
      }
    }
    return best;
  }, [daysAhead, freeOn]);

  // The weeks a task of this project can serve (this month and the next).
  const milestoneOptions = useMemo<MilestoneOption[]>(
    () =>
      goalList
        .filter((one) => one.projectId === projectId && one.status === 'active')
        .flatMap((one) =>
          one.milestones
            .filter((week) => week.weekEnd >= today && week.status !== 'completed' && week.allocatedMinutes > 0)
            .map((week) => ({
              id: week.id,
              handle: plan.milestoneHandle.get(week.id) ?? null,
              title: week.title,
              goalId: one.id,
              goalTitle: one.title,
              goalHandle: plan.goalHandle.get(one.id) ?? null,
              projectId: one.projectId,
              weekNumber: week.weekNumber,
              weekStart: week.weekStart,
              weekEnd: week.weekEnd,
            })),
        )
        .sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    [goalList, plan, projectId, today],
  );

  // Dondur / uyandır: the month's plan is weighed again around the sleep.
  const reweighFor = (sleeper: MasProject, pausedUntil: IsoDate | null) => {
    const current = goalOfMonth(goalList, sleeper.id, thisMonth);
    if (current && current.status === 'active') void planner.reweigh(current, pausedUntil);
  };
  const freeze = useProjectFreeze(reweighFor);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const sleep = useMemo(
    () =>
      sleepSuggestion(
        (exams.data ?? []).map((exam) => ({ date: exam.examDate, label: `${exam.course.code ?? exam.course.name} — ${exam.title}` })),
        today,
        EXAM_HORIZON_DAYS,
      ),
    [exams.data, today],
  );

  const [taskDialog, setTaskDialog] = useState<TaskDialog>({ open: false });
  const [projectDialog, setProjectDialog] = useState(false);
  const [goalForm, setGoalForm] = useState<'closed' | 'new' | 'carry'>('closed');

  const setStatus = useCallback((task: MasTask, status: MasTask['status']) => updateTask.mutate({ id: task.id, changes: { status } }, { onError }), [updateTask]);
  const moveTo = useCallback(
    (task: MasTask, scheduledDate: IsoDate | null) => updateTask.mutate({ id: task.id, changes: { scheduledDate } }, { onError }),
    [updateTask],
  );
  const setProjectStatus = useCallback(
    (status: MasProject['status']) => {
      if (project) updateProject.mutate({ id: project.id, changes: { status } }, { onError });
    },
    [project, updateProject],
  );

  return {
    today,
    projectId,
    project,
    handle: project ? (projectHandles(projectList).get(project.id) ?? null) : null,
    projects: projectList,
    isLoading: projects.isPending,
    notFound: !projects.isPending && project === null,
    error: projects.error ?? null,
    retry: () => void projects.refetch(),
    stats: own,
    totalMinutes: own ? totalEffort(own) : 0,
    weekEffort,
    accuracy,
    pages: myPages,
    allPages,
    pageTitle,
    pageCounts,
    pagesLoading: pages.isPending,
    pageActions,
    links: myLinks,
    monthView,
    setMonthView,
    viewMonth,
    month,
    carry,
    history,
    goalHandle: (one: MasGoal) => plan.goalHandle.get(one.id) ?? null,
    milestoneHandle: (id: string) => plan.milestoneHandle.get(id) ?? null,
    goalsLoading: goals.isPending,
    planner,
    goalForm,
    setGoalForm,
    split,
    tasksLoading: tasks.isPending,
    measured,
    daysAhead,
    dayLabel,
    freestDay,
    milestoneOptions,
    setStatus,
    moveTo,
    setProjectStatus,
    freeze,
    freezeOpen,
    openFreeze: () => setFreezeOpen(true),
    closeFreeze: () => setFreezeOpen(false),
    sleep,
    taskDialog,
    openTask: (task: MasTask | null, defaults: MasTaskDefaults = {}) => setTaskDialog({ open: true, task, defaults }),
    closeTask: () => setTaskDialog({ open: false }),
    projectDialog,
    openProjectDialog: () => setProjectDialog(true),
    closeProjectDialog: () => setProjectDialog(false),
  };
}

export type ProjectDetailModel = ReturnType<typeof useProjectDetailPage>;
