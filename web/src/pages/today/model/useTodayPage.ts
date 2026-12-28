import { WINDOW_DAYS } from '@domain/workload';
import { useLastCheckinDate } from '@entities/daily-log';
import { nextExamDaysByCourse, useUpcomingExams } from '@entities/exam';
import { openQuestions, useStudentQuestions } from '@entities/outside-ai';
import { useModuleOpen, useStudyStyle } from '@entities/profile';
import { useSetupGuide } from '@entities/setup-guide';
import { isMixedSet, useMissionTasks, useWeekTasks, type Task } from '@entities/task';
import { useRunningSession, useSessionsSince } from '@entities/task-session';
import { useReviewRadar } from '@entities/topic';
import { useCapacityBudget } from '@features/capacity';
import { useLmsInbox } from '@features/lms-inbox';
import { useMixedSet } from '@features/mixed-set';
import { useEnsureReviewTasks } from '@features/review-cycle';
import { usePostponeTask } from '@features/task-postpone';
import { useToggleTaskStatus } from '@features/task-toggle-status';
import { addDays, diffInDays, formatLongDate, formatMinutes, localDateOf, useToday } from '@shared/lib/date';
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
import { arrangeDay } from './day';
import { noticesOf } from './notices';
import { usePressureBanner } from './pressureBanner.store';
import { upcomingOf } from './upcoming';
import { useTodayCards } from './useTodayCards';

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
  const postpone = usePostponeTask();
  const running = useRunningSession().data ?? null;
  const setup = useSetupGuide();
  const inbox = useLmsInbox();
  const questionRows = useStudentQuestions().data;
  const questions = useMemo(() => openQuestions(questionRows ?? []), [questionRows]);
  const cards = useTodayCards();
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
  // of today's budget — not on next Monday's plan. None with Aralıklı tekrar turned off.
  const radar = useReviewRadar();
  const reviewsOpen = useModuleOpen('spaced_review');
  const dueReviews = useMemo(
    () => (reviewsOpen ? (radar.data ?? []) : []).filter((topic) => topic.nextReviewOn !== null && topic.nextReviewOn <= today).length,
    [radar.data, reviewsOpen, today],
  );
  useEnsureReviewTasks(today, dueReviews, load === null ? null : load.free);

  const boardTasks = useMemo(() => boardTasksOf(tasks, today, workload.shares), [tasks, today, workload.shares]);
  const groupsOf = useMemo(() => groupsResolver(tasks), [tasks]);
  const studyStyle = useStudyStyle();
  const groupCounts = useMemo(() => countGroups(boardTasks, groupsOf), [boardTasks, groupsOf]);
  const summary = useMemo(
    () =>
      buildSections(
        // Steps travel with their parent so the card can show them; only the parent is a row.
        withTheirSteps(boardTasks, tasks),
        today,
        nextExamDaysByCourse(exams, today),
        workload.shares,
        studyStyle,
      ),
    [boardTasks, tasks, exams, studyStyle, today, workload.shares],
  );
  const day = useMemo(() => arrangeDay(summary.sections, running?.taskId ?? null), [running?.taskId, summary.sections]);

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

  // The label picks among the jobs in the list; the next job stays what it is.
  const inFilter = (cardId: string): boolean => {
    const task = taskById.get(cardId);
    return filter === 'all' || (task !== undefined && groupsOf(task).has(filter));
  };

  const last = lastCheckin.data;
  const notices = noticesOf({
    isStale: tasksQuery.isError && tasksQuery.data !== undefined,
    setupNext: setup.shown ? (setup.progress?.next?.title ?? null) : null,
    hasPressure: workload.pressureMessage !== null && banner.hiddenOn !== today,
    questions: { count: questions.length, urgent: questions.some((question) => question.urgent) },
    late: summary.overdue,
    // Just applied: what it did shows in the same place until it is closed.
    schoolUpdates: inbox.link ? (inbox.result ? Math.max(1, inbox.inbox.length) : inbox.inbox.length) : 0,
    daysSinceReport: last ? diffInDays(last, today) : null,
    cardDrafts: cards.drafts,
  });

  const upcoming = upcomingOf(exams, tasks, today);
  const minutesToday = (sessions.data ?? [])
    .filter((session) => localDateOf(session.startedAt) === today)
    .reduce((sum, session) => sum + (session.minutes ?? 0), 0);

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
      done: summary.done,
      total: summary.total,
      /** "3/7 görev tamam · 1 sa 20 dk kaldı". */
      progressLabel: [
        `${summary.done}/${summary.total} görev tamam`,
        load !== null && load.booked > 0 ? `${formatMinutes(load.booked)} kaldı` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    },
    notices: {
      list: notices,
      pressureMessage: workload.pressureMessage,
      onHidePressure: () => banner.hideFor(today),
      setup,
      questions,
      inbox,
    },
    /** The next job, with its task for the clock. */
    next: day.next ? { card: day.next, task: taskById.get(day.next.id) ?? null } : null,
    list: {
      rows: day.rest.filter((card) => inFilter(card.id)),
      total: day.rest.length,
      done: day.done,
      taskOf: (cardId: string): Task | undefined => taskById.get(cardId),
      onToggle,
      pendingId: toggleStatus.pendingTaskId,
      onPostpone: (task: Task) => postpone.postpone(task, tasks),
      isPostponing: postpone.isPending,
    },
    filter: { value: filter, counts: groupCounts, onChange: setFilter },
    cards,
    upcoming,
    clock: { minutesToday, running },
    /** Whether today's report is written. */
    isDayClosed: last === today,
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
  };
}

export type TodayPageModel = ReturnType<typeof useTodayPage>;
