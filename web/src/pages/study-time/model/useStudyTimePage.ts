import { entriesBetween, NO_COURSE_LABEL, useStudyTimeRange, type StudySource } from '@entities/study-time';
import { addDays, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { localStore } from '@shared/lib/storage';
import { useCallback, useMemo, useState } from 'react';
import {
  ALL_RANGE_DAYS,
  buildDailySeries,
  buildSessionsCsv,
  computeSummary,
  filterSessions,
  GOAL_STORAGE_KEY,
  isStudyRange,
  isValidGoalMinutes,
  NO_COURSE_FILTER,
  RANGE_STORAGE_KEY,
  rangeStartOf,
  STUDY_RANGE_DAYS,
  STUDY_SOURCES,
  studyAskText,
  summarizeActiveDays,
  summarizeBySource,
  summarizeByTimeOfDay,
  summarizeByWeekday,
  summarizeCoursesWithShare,
  type StudyRange,
} from './stats';

const DAYS_PAGE_SIZE = 14;
const SESSIONS_PAGE_SIZE = 50;

export interface CourseFilterOption {
  value: string;
  label: string;
}

/** State, local preferences and derived statistics for the "Çalışma süreleri" page. */
export function useStudyTimePage() {
  const today = useToday();
  const historyFrom = useMemo(() => addDays(today, -(ALL_RANGE_DAYS - 1)), [today]);
  const query = useStudyTimeRange(historyFrom);

  const [range, setRangeState] = useState<StudyRange>(() =>
    localStore.get<StudyRange>(RANGE_STORAGE_KEY, '30d', isStudyRange),
  );
  const [goalMinutes, setGoalState] = useState<number | null>(() =>
    localStore.get<number | null>(
      GOAL_STORAGE_KEY,
      null,
      (value): value is number | null => value === null || isValidGoalMinutes(value),
    ),
  );
  const [sourceFilter, setSourceFilterState] = useState<StudySource | null>(null);
  const [courseFilter, setCourseFilterState] = useState<string>('');
  const [visibleDays, setVisibleDays] = useState(DAYS_PAGE_SIZE);
  const [visibleSessions, setVisibleSessions] = useState(SESSIONS_PAGE_SIZE);

  const setRange = useCallback((next: StudyRange) => {
    setRangeState(next);
    localStore.set(RANGE_STORAGE_KEY, next);
    setVisibleDays(DAYS_PAGE_SIZE);
    setVisibleSessions(SESSIONS_PAGE_SIZE);
  }, []);

  const setGoalMinutes = useCallback((next: number | null) => {
    if (next === null) {
      setGoalState(null);
      localStore.remove(GOAL_STORAGE_KEY);
      return;
    }
    const rounded = Math.round(next);
    if (!isValidGoalMinutes(rounded)) return;
    setGoalState(rounded);
    localStore.set(GOAL_STORAGE_KEY, rounded);
  }, []);

  const setSourceFilter = useCallback((next: StudySource | null) => {
    setSourceFilterState(next);
    setVisibleSessions(SESSIONS_PAGE_SIZE);
  }, []);

  const setCourseFilter = useCallback((next: string) => {
    setCourseFilterState(next);
    setVisibleSessions(SESSIONS_PAGE_SIZE);
  }, []);

  const allEntries = useMemo(() => query.data ?? [], [query.data]);
  const rangeFrom = useMemo(() => rangeStartOf(today, range), [today, range]);
  const rangeDays = STUDY_RANGE_DAYS[range];

  const rangeEntries = useMemo(
    () => entriesBetween(allEntries, rangeFrom, today),
    [allEntries, rangeFrom, today],
  );

  const summary = useMemo(
    () => computeSummary(allEntries, rangeEntries, today),
    [allEntries, rangeEntries, today],
  );

  const dailySeries = useMemo(
    () => buildDailySeries(rangeEntries, rangeFrom, today),
    [rangeEntries, rangeFrom, today],
  );

  const weekdays = useMemo(
    () => summarizeByWeekday(rangeEntries, rangeFrom, today),
    [rangeEntries, rangeFrom, today],
  );

  const timeOfDay = useMemo(
    () => summarizeByTimeOfDay(rangeEntries, rangeDays),
    [rangeEntries, rangeDays],
  );

  const courses = useMemo(() => summarizeCoursesWithShare(rangeEntries), [rangeEntries]);
  const sources = useMemo(() => summarizeBySource(rangeEntries), [rangeEntries]);
  const activeDays = useMemo(() => summarizeActiveDays(rangeEntries), [rangeEntries]);

  const sourceCounts = useMemo(() => {
    const counts: Record<StudySource, number> = { task: 0, timer: 0, entry: 0 };
    for (const entry of rangeEntries) counts[entry.source] += 1;
    return counts;
  }, [rangeEntries]);

  const courseOptions = useMemo<CourseFilterOption[]>(() => {
    const options: CourseFilterOption[] = [];
    for (const course of courses) {
      options.push({
        value: course.courseId ?? NO_COURSE_FILTER,
        label: course.courseId === null ? NO_COURSE_LABEL : course.label,
      });
    }
    return options;
  }, [courses]);

  // If the student switches to a narrower range where the previously picked course has no entries,
  // clear the stale filter instead of trapping them on an empty table.
  const effectiveCourseFilter = useMemo(() => {
    if (courseFilter === '') return '';
    return courseOptions.some((option) => option.value === courseFilter) ? courseFilter : '';
  }, [courseFilter, courseOptions]);

  const filteredSessions = useMemo(
    () => filterSessions(rangeEntries, sourceFilter, effectiveCourseFilter),
    [rangeEntries, sourceFilter, effectiveCourseFilter],
  );

  const askText = useMemo(() => studyAskText(range), [range]);

  const exportCsv = useCallback(() => {
    if (filteredSessions.length === 0) return;
    const csv = buildSessionsCsv(filteredSessions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `calisma-sureleri-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [filteredSessions, today]);

  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    today,
    isLoading: query.isPending && query.data === undefined,
    error: query.isError && query.data === undefined ? describeError(query.error) : null,
    retry,
    hasAnyData: allEntries.length > 0,
    hasRangeData: rangeEntries.length > 0,
    askText,
    range,
    rangeFrom,
    rangeDays,
    setRange,
    goalMinutes,
    setGoalMinutes,
    summary,
    dailySeries,
    weekdays,
    timeOfDay,
    courses,
    sources,
    days: {
      items: activeDays.slice(0, visibleDays),
      totalCount: activeDays.length,
      hasMore: activeDays.length > visibleDays,
      remaining: Math.max(0, activeDays.length - visibleDays),
      showMore: () => setVisibleDays((current) => current + DAYS_PAGE_SIZE),
    },
    sessions: {
      items: filteredSessions.slice(0, visibleSessions),
      totalCount: filteredSessions.length,
      allRangeCount: rangeEntries.length,
      hasMore: filteredSessions.length > visibleSessions,
      remaining: Math.max(0, filteredSessions.length - visibleSessions),
      showMore: () => setVisibleSessions((current) => current + SESSIONS_PAGE_SIZE),
      sourceFilter,
      setSourceFilter,
      sourceCounts,
      sources: STUDY_SOURCES,
      courseFilter: effectiveCourseFilter,
      setCourseFilter,
      courseOptions,
      clearFilters: () => {
        setSourceFilterState(null);
        setCourseFilterState('');
        setVisibleSessions(SESSIONS_PAGE_SIZE);
      },
      exportCsv,
    },
  };
}

export type StudyTimeController = ReturnType<typeof useStudyTimePage>;
