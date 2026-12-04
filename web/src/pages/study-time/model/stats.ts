import type { IsoDate } from '@contracts/enums.contract';
import {
  NO_COURSE_LABEL,
  NO_TOPIC_LABEL,
  STUDY_SOURCE_LABEL,
  summarizeByCourse,
  totalMinutes,
  type CourseStudyRow,
  type StudyEntry,
  type StudySource,
} from '@entities/study-time';
import { addDays, diffInDays, isoWeekday, localDateOf, weekStartOf } from '@shared/lib/date';

export type StudyRange = '7d' | '30d' | '90d' | 'all';

/** "Tümü" covers the last 400 calendar days. */
export const ALL_RANGE_DAYS = 400;

export const STUDY_RANGE_DAYS: Record<StudyRange, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  all: ALL_RANGE_DAYS,
};

export const STUDY_RANGE_OPTIONS: readonly { value: StudyRange; label: string }[] = [
  { value: '7d', label: '7 gün' },
  { value: '30d', label: '30 gün' },
  { value: '90d', label: '90 gün' },
  { value: 'all', label: 'Tümü' },
];

export const STUDY_SOURCES: readonly StudySource[] = ['task', 'timer', 'entry'];

/** Sentinel value for filtering sessions with no course ("Konu dışı"). */
export const NO_COURSE_FILTER = '__none__';

export const GOAL_STORAGE_KEY = 'tekrar.study-goal';
export const RANGE_STORAGE_KEY = 'tekrar.study-range';
export const MIN_GOAL_MINUTES = 5;
export const MAX_GOAL_MINUTES = 720;

export const isStudyRange = (value: unknown): value is StudyRange =>
  value === '7d' || value === '30d' || value === '90d' || value === 'all';

export const isValidGoalMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_GOAL_MINUTES && value <= MAX_GOAL_MINUTES;

/** Inclusive first calendar day of the selected range ending on `today`. */
export const rangeStartOf = (today: IsoDate, range: StudyRange): IsoDate =>
  addDays(today, -(STUDY_RANGE_DAYS[range] - 1));

/** Prompt handed to Tekrar's assistant or an outside AI from the page header. */
export function studyAskText(range: StudyRange): string {
  const prefix = range === 'all' ? 'Tüm' : `Son ${STUDY_RANGE_DAYS[range]} günkü`;
  return `${prefix} çalışma sürelerimi incele: günlük ortalamam, en verimli günlerim ve saatlerim, derslere dağılım ve düzenim. Neyi değiştirmeliyim?`;
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Local HH:MM of a timestamp, or empty when unparseable. */
export function formatClockTime(timestamp: string): string {
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return '';
  return `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}

export function formatTimeRange(startedAt: string, endedAt: string | null): string {
  const start = formatClockTime(startedAt);
  const end = endedAt ? formatClockTime(endedAt) : '';
  if (start && end) return `${start}–${end}`;
  return start;
}

function localHourOf(timestamp: string): number | null {
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getHours();
}

export interface StudyStreaks {
  /** Consecutive days with >= 1 min ending today (or yesterday if today is still empty). */
  current: number;
  /** Longest consecutive run of days with >= 1 min across the loaded history. */
  longest: number;
}

/** Streak of calendar days with at least one recorded minute, up to `today`. */
export function computeStreaks(entries: readonly StudyEntry[], today: IsoDate): StudyStreaks {
  const minutesByDay = new Map<IsoDate, number>();
  for (const entry of entries) {
    const day = localDateOf(entry.startedAt);
    if (day > today) continue;
    minutesByDay.set(day, (minutesByDay.get(day) ?? 0) + entry.minutes);
  }

  const activeDays = [...minutesByDay.entries()]
    .filter(([, minutes]) => minutes >= 1)
    .map(([day]) => day)
    .sort();

  if (activeDays.length === 0) return { current: 0, longest: 0 };

  let longest = 0;
  let run = 0;
  let prev: IsoDate | null = null;
  for (const day of activeDays) {
    run = prev !== null && diffInDays(prev, day) === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = day;
  }

  const activeSet = new Set(activeDays);
  const yesterday = addDays(today, -1);
  let cursor: IsoDate | null = activeSet.has(today) ? today : activeSet.has(yesterday) ? yesterday : null;
  let current = 0;
  while (cursor !== null && activeSet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  return { current, longest };
}

export interface StudySummary {
  todayMinutes: number;
  weekMinutes: number;
  weekDaysElapsed: number;
  weekDailyAverage: number;
  monthMinutes: number;
  monthDaysElapsed: number;
  monthDailyAverage: number;
  currentStreak: number;
  longestStreak: number;
  sessionCount: number;
  rangeTotalMinutes: number;
  averageSessionMinutes: number;
}

/**
 * Top-line KPIs: today/week/month totals, calendar-day averages (empty days
 * count in the divisor), streak, and session count/average for the selected range.
 */
export function computeSummary(
  allEntries: readonly StudyEntry[],
  rangeEntries: readonly StudyEntry[],
  today: IsoDate,
): StudySummary {
  const weekStart = weekStartOf(today);
  const monthStart: IsoDate = `${today.slice(0, 7)}-01`;
  const weekDaysElapsed = Math.max(1, diffInDays(weekStart, today) + 1);
  const monthDaysElapsed = Math.max(1, diffInDays(monthStart, today) + 1);

  let todayMinutes = 0;
  let weekMinutes = 0;
  let monthMinutes = 0;
  for (const entry of allEntries) {
    const day = localDateOf(entry.startedAt);
    if (day === today) todayMinutes += entry.minutes;
    if (day >= weekStart && day <= today) weekMinutes += entry.minutes;
    if (day >= monthStart && day <= today) monthMinutes += entry.minutes;
  }

  const streaks = computeStreaks(allEntries, today);
  const sessionCount = rangeEntries.length;
  const rangeTotalMinutes = totalMinutes(rangeEntries);

  return {
    todayMinutes,
    weekMinutes,
    weekDaysElapsed,
    weekDailyAverage: Math.round(weekMinutes / weekDaysElapsed),
    monthMinutes,
    monthDaysElapsed,
    monthDailyAverage: Math.round(monthMinutes / monthDaysElapsed),
    currentStreak: streaks.current,
    longestStreak: streaks.longest,
    sessionCount,
    rangeTotalMinutes,
    averageSessionMinutes: sessionCount > 0 ? Math.round(rangeTotalMinutes / sessionCount) : 0,
  };
}

export interface DailyPoint {
  date: IsoDate;
  total: number;
  sessions: number;
  bySource: Record<StudySource, number>;
}

export interface DailySeries {
  days: DailyPoint[];
  totalMinutes: number;
  dailyAverage: number;
  maxDayMinutes: number;
}

/** One entry per calendar day in `[from, to]` inclusive, zero days filled in. */
export function buildDailySeries(entries: readonly StudyEntry[], from: IsoDate, to: IsoDate): DailySeries {
  const byDay = new Map<IsoDate, DailyPoint>();
  for (const entry of entries) {
    const day = localDateOf(entry.startedAt);
    if (day < from || day > to) continue;
    const current = byDay.get(day) ?? {
      date: day,
      total: 0,
      sessions: 0,
      bySource: { task: 0, timer: 0, entry: 0 },
    };
    current.total += entry.minutes;
    current.sessions += 1;
    current.bySource[entry.source] += entry.minutes;
    byDay.set(day, current);
  }

  const days: DailyPoint[] = [];
  let sum = 0;
  let maxDayMinutes = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const point = byDay.get(day) ?? {
      date: day,
      total: 0,
      sessions: 0,
      bySource: { task: 0, timer: 0, entry: 0 },
    };
    days.push(point);
    sum += point.total;
    if (point.total > maxDayMinutes) maxDayMinutes = point.total;
  }

  return {
    days,
    totalMinutes: sum,
    dailyAverage: days.length > 0 ? Math.round(sum / days.length) : 0,
    maxDayMinutes,
  };
}

const WEEKDAY_LABELS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

export interface WeekdayAverageRow {
  /** ISO weekday: 1 = Monday .. 7 = Sunday. */
  weekday: number;
  label: string;
  totalMinutes: number;
  occurrences: number;
  averageMinutes: number;
}

/** Calendar-day average per weekday across `[from, to]` inclusive. */
export function summarizeByWeekday(entries: readonly StudyEntry[], from: IsoDate, to: IsoDate): WeekdayAverageRow[] {
  const occurrences = new Map<number, number>();
  const totals = new Map<number, number>();
  for (let weekday = 1; weekday <= 7; weekday++) {
    occurrences.set(weekday, 0);
    totals.set(weekday, 0);
  }

  for (let day = from; day <= to; day = addDays(day, 1)) {
    const wd = isoWeekday(day);
    occurrences.set(wd, (occurrences.get(wd) ?? 0) + 1);
  }

  for (const entry of entries) {
    const day = localDateOf(entry.startedAt);
    if (day < from || day > to) continue;
    const wd = isoWeekday(day);
    totals.set(wd, (totals.get(wd) ?? 0) + entry.minutes);
  }

  return WEEKDAY_LABELS.map((label, index) => {
    const weekday = index + 1;
    const count = occurrences.get(weekday) ?? 0;
    const minutes = totals.get(weekday) ?? 0;
    return {
      weekday,
      label,
      totalMinutes: minutes,
      occurrences: count,
      averageMinutes: count > 0 ? Math.round(minutes / count) : 0,
    };
  });
}

export type TimeOfDayBucket = 'morning' | 'afternoon' | 'evening' | 'night';

interface TimeOfDaySpec {
  bucket: TimeOfDayBucket;
  label: string;
  hoursLabel: string;
}

const TIME_OF_DAY_SPECS: readonly TimeOfDaySpec[] = [
  { bucket: 'morning', label: 'Sabah', hoursLabel: '05–12' },
  { bucket: 'afternoon', label: 'Öğle', hoursLabel: '12–17' },
  { bucket: 'evening', label: 'Akşam', hoursLabel: '17–22' },
  { bucket: 'night', label: 'Gece', hoursLabel: '22–05' },
];

/** Maps a local hour (0–23) to its time-of-day bucket; 22–05 wraps midnight. */
export function timeOfDayBucketOf(hour: number): TimeOfDayBucket {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

export interface TimeOfDayRow {
  bucket: TimeOfDayBucket;
  label: string;
  hoursLabel: string;
  totalMinutes: number;
  averageMinutes: number;
  sessions: number;
  share: number;
}

/** Minutes and daily average per time-of-day bucket across `dayCount` calendar days. */
export function summarizeByTimeOfDay(entries: readonly StudyEntry[], dayCount: number): TimeOfDayRow[] {
  const totals: Record<TimeOfDayBucket, { minutes: number; sessions: number }> = {
    morning: { minutes: 0, sessions: 0 },
    afternoon: { minutes: 0, sessions: 0 },
    evening: { minutes: 0, sessions: 0 },
    night: { minutes: 0, sessions: 0 },
  };

  let grandTotal = 0;
  for (const entry of entries) {
    const hour = localHourOf(entry.startedAt);
    if (hour === null) continue;
    const bucket = timeOfDayBucketOf(hour);
    totals[bucket].minutes += entry.minutes;
    totals[bucket].sessions += 1;
    grandTotal += entry.minutes;
  }

  const divisor = Math.max(1, dayCount);
  return TIME_OF_DAY_SPECS.map((spec) => {
    const row = totals[spec.bucket];
    return {
      ...spec,
      totalMinutes: row.minutes,
      averageMinutes: Math.round(row.minutes / divisor),
      sessions: row.sessions,
      share: grandTotal > 0 ? row.minutes / grandTotal : 0,
    };
  });
}

export interface SourceSummaryRow {
  source: StudySource;
  label: string;
  minutes: number;
  sessions: number;
  share: number;
}

/** Minutes and share per clock/source in consistent legend order. */
export function summarizeBySource(entries: readonly StudyEntry[]): SourceSummaryRow[] {
  const totals: Record<StudySource, { minutes: number; sessions: number }> = {
    task: { minutes: 0, sessions: 0 },
    timer: { minutes: 0, sessions: 0 },
    entry: { minutes: 0, sessions: 0 },
  };
  let grandTotal = 0;
  for (const entry of entries) {
    totals[entry.source].minutes += entry.minutes;
    totals[entry.source].sessions += 1;
    grandTotal += entry.minutes;
  }
  return STUDY_SOURCES.map((source) => ({
    source,
    label: STUDY_SOURCE_LABEL[source],
    minutes: totals[source].minutes,
    sessions: totals[source].sessions,
    share: grandTotal > 0 ? totals[source].minutes / grandTotal : 0,
  }));
}

export interface CourseBreakdownRow extends CourseStudyRow {
  share: number;
}

/** Courses most-first with topics, "Konu geneli" and a final "Konu dışı" row, plus total share. */
export function summarizeCoursesWithShare(entries: readonly StudyEntry[]): CourseBreakdownRow[] {
  const grandTotal = totalMinutes(entries);
  return summarizeByCourse(entries).map((row) => ({
    ...row,
    share: grandTotal > 0 ? row.minutes / grandTotal : 0,
  }));
}

/** Days with study time, newest first, with per-source minutes. */
export function summarizeActiveDays(entries: readonly StudyEntry[]): DailyPoint[] {
  const byDay = new Map<IsoDate, DailyPoint>();
  for (const entry of entries) {
    if (entry.minutes <= 0) continue;
    const day = localDateOf(entry.startedAt);
    const current = byDay.get(day) ?? {
      date: day,
      total: 0,
      sessions: 0,
      bySource: { task: 0, timer: 0, entry: 0 },
    };
    current.total += entry.minutes;
    current.sessions += 1;
    current.bySource[entry.source] += entry.minutes;
    byDay.set(day, current);
  }
  return [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function filterSessions(
  entries: readonly StudyEntry[],
  sourceFilter: StudySource | null,
  courseFilter: string,
): StudyEntry[] {
  return entries
    .filter((entry) => {
      if (sourceFilter !== null && entry.source !== sourceFilter) return false;
      if (courseFilter === NO_COURSE_FILTER) return entry.courseId === null;
      if (courseFilter !== '') return entry.courseId === courseFilter;
      return true;
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Human-readable subject trail for a single session. */
export function formatSubject(
  entry: Pick<StudyEntry, 'courseId' | 'courseLabel' | 'topicTitle' | 'taskTitle'>,
): string {
  if (entry.courseId === null) return NO_COURSE_LABEL;
  const parts = [entry.courseLabel ?? NO_COURSE_LABEL, entry.topicTitle ?? NO_TOPIC_LABEL];
  if (entry.taskTitle) parts.push(entry.taskTitle);
  return parts.join(' › ');
}

const CSV_HEADER = 'tarih,başlangıç,bitiş,dakika,kaynak,ders,konu,görev';

/**
 * RFC 4180 cell escaping for commas, quotes, and line breaks. A cell that a
 * spreadsheet would read as a formula (a title starting with =, +, -, @) gets
 * a leading apostrophe, so opening the file never runs anything.
 */
export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** UTF-8 with BOM CSV export of the given session rows. */
export function buildSessionsCsv(entries: readonly StudyEntry[]): string {
  const rows = entries.map((entry) =>
    [
      localDateOf(entry.startedAt),
      formatClockTime(entry.startedAt),
      entry.endedAt ? formatClockTime(entry.endedAt) : '',
      String(entry.minutes),
      STUDY_SOURCE_LABEL[entry.source],
      entry.courseLabel ?? NO_COURSE_LABEL,
      entry.courseId === null ? '' : (entry.topicTitle ?? NO_TOPIC_LABEL),
      entry.taskTitle ?? '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return `\uFEFF${[CSV_HEADER, ...rows].join('\n')}`;
}
