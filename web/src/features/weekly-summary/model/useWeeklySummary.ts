import { useCheckinHistory } from '@entities/daily-log';
import { entriesBetween, summarizeByCourse, useStudyTimeSince } from '@entities/study-time';
import { useModuleOpen, useStudyStyle } from '@entities/profile';
import { taskGroupOf, useWeekTasks } from '@entities/task';
import { useMeasuredWork } from '@entities/task-session';
import { useReviewRadar } from '@entities/topic';
import { addDays, formatDayShort, formatLongDate, formatMinutes, formatShortDate, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useMemo, useState } from 'react';
import { buildWeekSummary, type SummaryTask } from '../domain/weekly-summary';

/** Topics named under each course; the rest is on the course's own page. */
const TOPICS_PER_COURSE = 3;
/** How far back the summary goes. */
const MAX_WEEKS_BACK = 26;

/**
 * The week in review, composed from reads the app already makes: the week's
 * tasks, timed work from both clocks, check-ins and the review schedule.
 */
export function useWeeklySummary() {
  const today = useToday();
  // Sunday evening is when this is read, so "this week" is the week just lived.
  const [offset, setOffset] = useState(0);
  const weekStart = useMemo(() => addDays(weekStartOf(today), offset * 7), [today, offset]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  const tasksQuery = useWeekTasks(weekStart, weekEnd);
  const sessionsQuery = useMeasuredWork(weekStart);
  const checkinsQuery = useCheckinHistory();
  const topicsQuery = useReviewRadar();
  const reviewsOpen = useModuleOpen('spaced_review');
  const cardsOpen = useModuleOpen('cards');
  const studyStyle = useStudyStyle();
  // Extra detail, not a pillar of the page: if it fails, the week still shows without it.
  const studyQuery = useStudyTimeSince(weekStart);

  const queries = [tasksQuery, sessionsQuery, checkinsQuery, topicsQuery];
  const failed = queries.find((query) => query.isError && query.data === undefined);

  const summary = useMemo(() => {
    const tasks: SummaryTask[] = (tasksQuery.data ?? []).map((task) => ({
      id: task.id,
      type: task.type,
      group: taskGroupOf(task),
      status: task.status,
      dueDate: task.dueDate,
      estimatedMinutes: task.estimatedMinutes,
      topicId: task.topic.id,
      topicTitle: task.topic.title,
      courseLabel: task.course.code ?? task.course.name,
    }));

    return buildWeekSummary({
      weekStart,
      tasks,
      sessions: (sessionsQuery.data ?? []).map((work) => ({
        taskId: work.taskId,
        taskType: work.taskType,
        startedAt: work.startedAt,
        minutes: work.minutes,
        estimatedMinutes: work.estimatedMinutes,
      })),
      // Timer and manual stretches on a task already arrive with the measured work above.
      timerSessions: (studyQuery.data ?? []).filter((entry) => entry.source !== 'task' && entry.taskId === null),
      checkinDates: (checkinsQuery.data ?? []).filter((record) => record.revertedAt === null).map((record) => record.logDate),
      topics: (topicsQuery.data ?? []).map((topic) => ({
        id: topic.id,
        title: topic.title,
        courseLabel: topic.courseLabel,
        easeFactor: topic.easeFactor,
        // Next week's list is empty with Aralıklı tekrar turned off.
        nextReviewOn: reviewsOpen ? topic.nextReviewOn : null,
        failedTasks: topic.failedTasks,
      })),
      studyStyle,
    });
  }, [checkinsQuery.data, reviewsOpen, sessionsQuery.data, studyQuery.data, studyStyle, tasksQuery.data, topicsQuery.data, weekStart]);

  // Where the week's time went, from both clocks: the task stopwatch and Focus Timer.
  const courses = useMemo(() => {
    const rows = summarizeByCourse(entriesBetween(studyQuery.data ?? [], weekStart, weekEnd));
    const longest = Math.max(1, ...rows.map((row) => row.minutes));
    return rows.map((row) => ({
      id: row.courseId ?? 'no-course',
      label: row.label,
      minutes: row.minutes,
      minutesLabel: formatMinutes(row.minutes),
      ratio: row.minutes / longest,
      topicsLabel: row.topics
        .slice(0, TOPICS_PER_COURSE)
        .map((topic) => `${topic.title} ${formatMinutes(topic.minutes)}`)
        .join(' · '),
    }));
  }, [studyQuery.data, weekEnd, weekStart]);

  return {
    isLoading: queries.some((query) => query.isPending),
    error: failed ? describeError(failed.error) : null,
    retry: () => [...queries, studyQuery].forEach((query) => void query.refetch()),
    weekStart,
    weekEnd,
    rangeLabel: `${formatShortDate(weekStart)} – ${formatShortDate(weekEnd)}`,
    weekLabel: offset === 0 ? 'Bu hafta' : offset === -1 ? 'Geçen hafta' : `${-offset} hafta önce`,
    isCurrentWeek: offset === 0,
    canGoBack: offset > -MAX_WEEKS_BACK,
    onPreviousWeek: () => setOffset((current) => Math.max(-MAX_WEEKS_BACK, current - 1)),
    onNextWeek: () => setOffset((current) => Math.min(0, current + 1)),
    onThisWeek: () => setOffset(0),
    headline: summary.headline,
    stats: [
      { label: 'Biten görev', value: `${summary.completed}/${summary.total}` },
      {
        label: summary.hasMeasuredTime ? 'Ölçülen süre' : 'Tahmini süre',
        value: formatMinutes(summary.hasMeasuredTime ? summary.measuredMinutes : summary.estimatedMinutes),
      },
      { label: 'Değerlendirme', value: `${summary.checkinDays} gün` },
      { label: 'Takılan görev', value: String(summary.failed) },
    ],
    days: summary.byDay.map((day) => ({
      date: day.date,
      label: formatDayShort(day.date).split(' ')[0] ?? day.date,
      fullLabel: formatLongDate(day.date),
      minutes: day.minutes,
      completed: day.completed,
    })),
    groups: summary.byGroup.filter((group) => group.total > 0),
    courses,
    calibration: summary.calibration.map((row) => ({
      ...row,
      /** Positive means the work takes longer than the planner budgets for. */
      drift: row.actual - row.estimated,
    })),
    struggling: summary.struggling.map((topic) => ({
      id: topic.id,
      title: topic.title,
      detail: `${topic.courseLabel} · kolaylık ${topic.easeFactor.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${topic.failedTasks > 0 ? ` · ${topic.failedTasks} takılan görev` : ''}`,
    })),
    nextWeek: summary.nextWeekReviews.map((topic) => ({
      id: topic.id,
      title: topic.title,
      detail: `${topic.courseLabel} · ${topic.nextReviewOn ? formatLongDate(topic.nextReviewOn) : ''}`,
    })),
    /** False with Aralıklı tekrar turned off: next week has no review list then. */
    reviewsOpen,
    cardsOpen,
    hasMeasuredTime: summary.hasMeasuredTime,
  };
}

export type WeeklySummaryController = ReturnType<typeof useWeeklySummary>;
