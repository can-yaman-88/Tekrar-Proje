import { WINDOW_DAYS } from '@domain/workload';
import { useLastCheckinDate } from '@entities/daily-log';
import { nextExamDaysByCourse, toExamChipModel, useUpcomingExams } from '@entities/exam';
import { isMixedSet, useMissionTasks, useWeekTasks, type Task } from '@entities/task';
import { useSessionsSince } from '@entities/task-session';
import { useReviewRadar } from '@entities/topic';
import { useCapacityBudget } from '@features/capacity';
import { useMixedSet } from '@features/mixed-set';
import { useEnsureReviewTasks } from '@features/review-cycle';
import { useToggleTaskStatus } from '@features/task-toggle-status';
import { addDays, diffInDays, formatLongDate, formatMinutes, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import type { TaskGroupFilterValue } from '@widgets/task-group-filter';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
  boardTasksOf,
  buildSections,
  buildWorkload,
  countGroups,
  freeTodayMinutes,
  groupsResolver,
  measuredByTask,
  withTheirSteps,
} from './board';
import { usePressureBanner } from './pressureBanner.store';

const isGroupFilter = (value: string | null): boolean =>
  value === 'concepts' || value === 'quiz' || value === 'feynman' || value === 'homework';

/** All of the day's board; the page component only renders what this returns. */
export function useTodayPage() {
  const today = useToday();
  const tasksQuery = useMissionTasks(today);
  const examsQuery = useUpcomingExams(today);
  const capacity = useCapacityBudget();
  const toggleStatus = useToggleTaskStatus();
  const mixedSet = useMixedSet();
  // The backlog dialog's state lives in the address, so a link can open it.
  const [params, setParams] = useSearchParams();
  const backlogOpen = params.get('backlog') === 'open';
  const lastCheckin = useLastCheckinDate();
  const filter: TaskGroupFilterValue = isGroupFilter(params.get('label')) ? (params.get('label') as TaskGroupFilterValue) : 'all';
  const setFilter = useCallback(
    (value: TaskGroupFilterValue) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value === 'all') next.delete('label');
          else next.set('label', value);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const banner = usePressureBanner();

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const exams = useMemo(() => examsQuery.data ?? [], [examsQuery.data]);

  // What the days ahead already hold, so a homework's share is carved out of
  // the time that is actually free — not out of the weekday average.
  const horizonEnd = useMemo(() => addDays(today, WINDOW_DAYS), [today]);
  const weekTasks = useWeekTasks(today, horizonEnd);
  const sessions = useSessionsSince(useMemo(() => addDays(today, -30), [today]));

  const workload = useMemo(
    () =>
      buildWorkload({
        today,
        horizonEnd,
        board: tasks,
        scheduled: weekTasks.data ?? [],
        measuredMinutes: measuredByTask(sessions.data ?? []),
        capacityByWeekday: capacity.budgetByWeekday,
        reservedByDate: capacity.reservedByDate,
      }),
    [capacity.budgetByWeekday, capacity.reservedByDate, horizonEnd, sessions.data, tasks, today, weekTasks.data],
  );

  const load = useMemo(
    () =>
      tasksQuery.data === undefined || !capacity.isReady
        ? null
        : freeTodayMinutes({
            today,
            tasks,
            shares: workload.shares,
            capacityByWeekday: capacity.budgetByWeekday,
            reservedByDate: capacity.reservedByDate,
          }),
    [capacity.budgetByWeekday, capacity.isReady, capacity.reservedByDate, tasks, tasksQuery.data, today, workload.shares],
  );

  // A review that comes due today lands on today's board, within what is left
  // of today's budget — not on next Monday's plan.
  const radar = useReviewRadar();
  const dueReviews = useMemo(
    () => (radar.data ?? []).filter((topic) => topic.nextReviewOn !== null && topic.nextReviewOn <= today).length,
    [radar.data, today],
  );
  useEnsureReviewTasks(today, dueReviews, load === null ? null : load.free);

  const boardTasks = useMemo(() => boardTasksOf(tasks, today, workload.shares), [tasks, today, workload.shares]);
  const groupsOf = useMemo(() => groupsResolver(tasks), [tasks]);
  const groupCounts = useMemo(() => countGroups(boardTasks, groupsOf), [boardTasks, groupsOf]);
  const visibleTasks = useMemo(
    () => (filter === 'all' ? boardTasks : boardTasks.filter((task) => groupsOf(task).has(filter))),
    [boardTasks, filter, groupsOf],
  );

  const summary = useMemo(
    () =>
      buildSections(
        // Steps travel with their parent so the card can show them; only the parent is a row.
        withTheirSteps(visibleTasks, tasks),
        today,
        nextExamDaysByCourse(exams, today),
        workload.shares,
      ),
    [visibleTasks, tasks, exams, today, workload.shares],
  );

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const { toggle } = toggleStatus;
  const { openFor: openMixedSet } = mixedSet;
  // A mixed set is finished by scoring each topic, not by ticking the box.
  const onToggle = useCallback(
    (taskId: string) => {
      const task: Task | undefined = taskById.get(taskId);
      if (!task) return;
      if (isMixedSet(task)) openMixedSet(task);
      else toggle(task);
    },
    [openMixedSet, taskById, toggle],
  );

  const headline =
    summary.total === 0
      ? 'Bugün görev yok'
      : summary.done === summary.total
        ? 'Bugünü bitirdin'
        : `${summary.total - summary.done} görev kaldı`;

  return {
    state:
      tasksQuery.data !== undefined
        ? ({ kind: 'ready' } as const)
        : tasksQuery.isError
          ? ({ kind: 'error', error: describeError(tasksQuery.error) } as const)
          : ({ kind: 'loading' } as const),
    retry: () => void tasksQuery.refetch(),
    header: {
      dateLabel: formatLongDate(today),
      headline,
      done: summary.done,
      total: summary.total,
      overdue: summary.overdue,
    },
    /** The board failed to refresh but still shows what it had. */
    staleWarning: tasksQuery.isError && tasksQuery.data !== undefined ? describeError(tasksQuery.error) : null,
    deadlinePressure:
      workload.pressureMessage === null || banner.hiddenOn === today
        ? null
        : {
            message: workload.pressureMessage,
            isExpanded: banner.expanded,
            onToggle: banner.toggle,
            onHideForToday: () => banner.hideFor(today),
          },
    load:
      load === null
        ? null
        : {
            budgetLabel: formatMinutes(load.budget),
            bookedLabel: formatMinutes(load.booked),
            freeLabel: load.free >= 0 ? `${formatMinutes(load.free)} boş` : `${formatMinutes(-load.free)} fazla`,
            ratio: load.budget === 0 ? (load.booked > 0 ? 1 : 0) : load.booked / load.budget,
            isOver: load.free < 0,
            isClosedDay: load.budget === 0,
          },
    exams: { exams: exams.map((exam) => toExamChipModel(exam, today)), loading: examsQuery.isPending },
    filter: { value: filter, counts: groupCounts, onChange: setFilter },
    list: {
      sections: summary.sections,
      isEmpty: summary.sections.length === 0,
      isFiltered: filter !== 'all',
      onToggle,
      pendingId: toggleStatus.pendingTaskId,
    },
    rating: toggleStatus.rating,
    mixedSet,
    backlog: {
      // The dialog loads its own lists, and only once it is opened.
      capacityByWeekday: capacity.budgetByWeekday,
      open: backlogOpen,
      onOpen: () =>
        setParams((current) => {
          const next = new URLSearchParams(current);
          next.set('backlog', 'open');
          return next;
        }),
      onClose: () =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.delete('backlog');
            return next;
          },
          { replace: true },
        ),
    },
    // After a break, one report can cover the whole gap.
    catchUp: (() => {
      const last = lastCheckin.data;
      if (last === undefined) return null;
      const missedDays = last === null ? null : diffInDays(last, today);
      if (missedDays !== null && missedDays <= 1) return null;
      return missedDays === null
        ? {
            title: 'Henüz değerlendirme yazmadın',
            message: 'İlkini yazınca plan sana göre şekillenmeye başlar: neyi bitirdin, nerede takıldın, neye bakamadın.',
          }
        : {
            title: `${missedDays} gündür değerlendirme yok`,
            message: 'Hepsini tek seferde anlatabilirsin: “pazartesi şunu bitirdim, dün hiç çalışamadım” gibi.',
          };
    })(),
  };
}
