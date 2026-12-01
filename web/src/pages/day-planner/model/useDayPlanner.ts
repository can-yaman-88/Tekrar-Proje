import { parseQuickTask } from '@domain/mas-day';
import { useExamsBetween } from '@entities/exam';
import {
  masPlannerReady,
  useCloseMasDay,
  useCreateMasTask,
  useEnsureMasRoutines,
  useMasDayPlans,
  useMasPages,
  useMasProjects,
  useMasTasks,
  useReopenMasDay,
  useSaveDayPlan,
  useUpdateMasTask,
  type MasTask,
} from '@entities/mas';
import { useWeekTasks } from '@entities/task';
import { paths } from '@shared/config';
import { addDays, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { dayFromSearch, dayView, studyDay, weekStrip } from './day-plan';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/**
 * Günüm: one day of MAS — its tasks on a list or a timeline, the week around
 * it, the inbox, the routines and the day's own words. The study side is read
 * (the day's study work and exams), never written.
 */
export function useDayPlanner() {
  const today = useToday();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const day = dayFromSearch(search.get('date'), today);
  const weekStart = weekStartOf(day);
  const weekEnd = addDays(weekStart, 6);

  useEnsureMasRoutines();
  const tasks = useMasTasks(weekStart < today ? weekStart : null);
  const projects = useMasProjects();
  const pages = useMasPages();
  const plans = useMasDayPlans(weekStart, weekEnd);
  const studyTasks = useWeekTasks(day, day);
  const exams = useExamsBetween(day, day);
  const create = useCreateMasTask();
  const update = useUpdateMasTask();
  const save = useSaveDayPlan();
  const close = useCloseMasDay();
  const reopen = useReopenMasDay();

  const taskList = useMemo(() => tasks.data ?? [], [tasks.data]);
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const projectById = useMemo(() => new Map(projectList.map((project) => [project.id, project])), [projectList]);
  const planList = useMemo(() => plans.data ?? [], [plans.data]);
  const plan = planList.find((one) => one.day === day) ?? null;
  const closedDays = useMemo(() => new Set(planList.filter((one) => one.closedAt !== null).map((one) => one.day)), [planList]);

  const view = useMemo(() => dayView(taskList, day, today), [day, taskList, today]);
  const strip = useMemo(() => weekStrip(taskList, day, today, closedDays), [closedDays, day, taskList, today]);
  const study = useMemo(() => studyDay(studyTasks.data ?? [], day), [day, studyTasks.data]);

  const goTo = useCallback(
    (date: string) => navigate(date === today ? paths.projectsDay : `${paths.projectsDay}?date=${date}`, { replace: true }),
    [navigate, today],
  );

  /** One line of quick add: its time, minutes, priority, project and "yarın" read off it. */
  const quickAdd = useCallback(
    (line: string) => {
      const parsed = parseQuickTask(line, projectList);
      if (!parsed.title) return false;
      const date = parsed.dayOffset === null ? day : addDays(today, parsed.dayOffset);
      create.mutate(
        {
          id: crypto.randomUUID(),
          projectId: parsed.projectId,
          title: parsed.title,
          note: null,
          scheduledDate: date,
          dueDate: null,
          estimatedMinutes: parsed.minutes ?? 15,
          consumesCapacity: parsed.projectId !== null,
          milestoneId: null,
          startTime: parsed.startTime,
          priority: parsed.priority,
          checklist: [],
        },
        { onError },
      );
      if (date !== day) showToast(`"${parsed.title}" ${date === today ? 'bugüne' : 'yarına'} eklendi.`, 'success');
      return true;
    },
    [create, day, projectList, today],
  );

  const setStatus = useCallback((task: MasTask, status: MasTask['status']) => update.mutate({ id: task.id, changes: { status } }, { onError }), [update]);
  const moveTo = useCallback(
    (task: MasTask, scheduledDate: string | null) => update.mutate({ id: task.id, changes: { scheduledDate } }, { onError }),
    [update],
  );
  const toggleStep = useCallback(
    (task: MasTask, stepId: string) =>
      update.mutate({ id: task.id, changes: { checklist: task.checklist.map((step) => (step.id === stepId ? { ...step, done: !step.done } : step)) } }, { onError }),
    [update],
  );
  const setTime = useCallback(
    (task: MasTask, startTime: string | null) => update.mutate({ id: task.id, changes: { startTime } }, { onError }),
    [update],
  );
  const bringAllToDay = useCallback((list: readonly MasTask[]) => list.forEach((task) => moveTo(task, day)), [day, moveTo]);

  return {
    today,
    day,
    isToday: day === today,
    isPast: day < today,
    weekStart,
    isLoading: tasks.isPending || projects.isPending,
    error: tasks.error ?? projects.error ?? null,
    retry: () => {
      void tasks.refetch();
      void projects.refetch();
    },
    plannerMissing: masPlannerReady() === false,
    projects: projectList,
    projectById,
    pages: pages.data ?? [],
    view,
    strip,
    study,
    studyLoading: studyTasks.isPending,
    exams: exams.data ?? [],
    plan,
    /** The week's day plans are read: the day's words can be shown. */
    plansReady: plans.data !== undefined,
    closed: plan?.closedAt != null,
    goTo,
    quickAdd,
    setStatus,
    moveTo,
    toggleStep,
    setTime,
    bringAllToDay,
    saveWords: (changes: Parameters<typeof save.mutate>[0]['changes']) => save.mutate({ day, changes }, { onError }),
    closeDay: (options: { toPool: boolean; reflection: string; energy: number | null }) =>
      close.mutate(
        { day, toPool: options.toPool, reflection: options.reflection, energy: options.energy },
        {
          onSuccess: (result) =>
            showToast(
              result.moved + result.skipped === 0
                ? 'Gün kapandı. Açık iş kalmamıştı.'
                : `Gün kapandı: ${result.moved} iş ${result.to ? 'yarına' : 'havuza'} taşındı${result.skipped ? `, ${result.skipped} rutin atlandı` : ''}.`,
              'success',
            ),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    closing: close.isPending,
    reopenDay: () =>
      reopen.mutate(day, {
        onSuccess: (restored) => showToast(restored > 0 ? `Gün yeniden açıldı: ${restored} iş geri geldi.` : 'Gün yeniden açıldı.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
  };
}

export type DayPlannerModel = ReturnType<typeof useDayPlanner>;
