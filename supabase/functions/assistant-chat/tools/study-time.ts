// Pure computation and compact Turkish formatting for the `focus` telemetry
// view ("Çalışma süreleri"): every minute from Tekrar's task stopwatch, the
// Focus Timer app, and manual Tekrar entries, without the model doing any math.
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { APP, APP_NAME } from '../../_shared/domain/app-name.ts';
import { localDateIn } from '../../_shared/domain/capacity.ts';
import { addDays, isoWeekday } from '../../_shared/domain/dates.ts';
import { minutesLabel } from './context.ts';

export type StudyTimeSource = 'stopwatch' | 'timer' | 'entry';

export interface StudyTimeSession {
  startedAt: string;
  minutes: number;
  source: StudyTimeSource;
  /** Course label (code or name), '?' when a task/course is missing, or null for "Konu dışı". */
  course: string | null;
  /** Topic title, or null for course-wide ("Konu geneli") / no-course stretches. */
  topic: string | null;
}

export interface StudyTimeInput {
  sessions: readonly StudyTimeSession[];
  timeZone: string;
  today: IsoDate;
  /** Calendar days in the reporting window, ending on `today` (inclusive). */
  days: number;
}

export interface SourceBucket {
  minutes: number;
  sessions: number;
}

export interface CourseStudyBreakdown {
  label: string;
  minutes: number;
  sessions: number;
  /** Minutes filed under this course without a specific topic ("Konu geneli"). */
  generalMinutes: number;
  topics: { title: string; minutes: number; sessions: number }[];
}

export interface DayStudyTotal {
  date: IsoDate;
  minutes: number;
  sessions: number;
}

export interface WeekdayAverage {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
  occurrences: number;
  totalMinutes: number;
  averageMinutes: number;
}

export interface TimeOfDayBuckets {
  /** 05:00–11:59 */
  sabah: number;
  /** 12:00–16:59 */
  ogle: number;
  /** 17:00–21:59 */
  aksam: number;
  /** 22:00–04:59 */
  gece: number;
}

export interface StudyTimeSummary {
  today: IsoDate;
  windowDays: number;
  windowStart: IsoDate;
  todayMinutes: number;
  weekStart: IsoDate;
  weekElapsedDays: number;
  weekMinutes: number;
  weekDailyAverage: number;
  monthStart: IsoDate;
  monthElapsedDays: number;
  monthMinutes: number;
  monthDailyAverage: number;
  windowMinutes: number;
  windowSessions: number;
  windowDailyAverage: number;
  bySource: Record<StudyTimeSource, SourceBucket>;
  courses: CourseStudyBreakdown[];
  noCourse: SourceBucket;
  /** Days in the window with >= 1 minute, newest first. */
  days: DayStudyTotal[];
  zeroDays: number;
  weekdayAverages: WeekdayAverage[];
  timeOfDay: TimeOfDayBuckets;
  longestStreak: number;
  currentStreak: number;
  bestDay: { date: IsoDate; minutes: number } | null;
  averageSessionMinutes: number;
  longestSessionMinutes: number;
}

const WEEKDAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;
const MAX_LINES = 40;
const MAX_COURSES = 10;
const MAX_TOPICS_PER_COURSE = 5;
const MAX_DAY_LINES = 14;

/** Local hour (0–23) of a timestamp in an IANA timezone; falls back to UTC as localDateIn does. */
export function localHourIn(timestamp: string, timeZone: string): number {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const raw = Number(parts.find((part) => part.type === 'hour')?.value);
    if (Number.isInteger(raw)) return raw % 24;
  } catch {
    // Unknown timezone falls back to UTC below.
  }
  return date.getUTCHours();
}

function bucketOfHour(hour: number): keyof TimeOfDayBuckets {
  if (hour >= 5 && hour < 12) return 'sabah';
  if (hour >= 12 && hour < 17) return 'ogle';
  if (hour >= 17 && hour < 22) return 'aksam';
  return 'gece';
}

/**
 * Computes totals, calendar-divided averages, source/course/topic breakdowns,
 * daily totals and study patterns from raw study sessions.
 */
export function summarizeStudyTime(input: StudyTimeInput): StudyTimeSummary {
  const { timeZone, today } = input;
  const windowDays = Math.max(1, Math.round(input.days));
  const windowStart = addDays(today, -(windowDays - 1));
  const weekElapsedDays = isoWeekday(today);
  const weekStart = addDays(today, -(weekElapsedDays - 1));
  const monthElapsedDays = Math.max(1, Number(today.slice(8, 10)) || 1);
  const monthStart: IsoDate = `${today.slice(0, 8)}01`;

  let todayMinutes = 0;
  let weekMinutes = 0;
  let monthMinutes = 0;
  let windowMinutes = 0;
  let windowSessions = 0;
  let longestSessionMinutes = 0;

  const bySource: Record<StudyTimeSource, SourceBucket> = {
    stopwatch: { minutes: 0, sessions: 0 },
    timer: { minutes: 0, sessions: 0 },
    entry: { minutes: 0, sessions: 0 },
  };
  const noCourse: SourceBucket = { minutes: 0, sessions: 0 };
  const courseMap = new Map<
    string,
    {
      minutes: number;
      sessions: number;
      generalMinutes: number;
      topics: Map<string, { minutes: number; sessions: number }>;
    }
  >();
  const dayMap = new Map<IsoDate, { minutes: number; sessions: number }>();
  const timeOfDay: TimeOfDayBuckets = { sabah: 0, ogle: 0, aksam: 0, gece: 0 };

  for (const session of input.sessions) {
    if (!Number.isFinite(session.minutes) || session.minutes <= 0) continue;
    const minutes = Math.round(session.minutes);
    if (minutes <= 0) continue;
    const day = localDateIn(session.startedAt, timeZone);
    if (day > today) continue;

    if (day === today) todayMinutes += minutes;
    if (day >= weekStart) weekMinutes += minutes;
    if (day >= monthStart) monthMinutes += minutes;

    if (day < windowStart) continue;

    windowMinutes += minutes;
    windowSessions += 1;
    if (minutes > longestSessionMinutes) longestSessionMinutes = minutes;

    bySource[session.source].minutes += minutes;
    bySource[session.source].sessions += 1;

    const dayEntry = dayMap.get(day) ?? { minutes: 0, sessions: 0 };
    dayEntry.minutes += minutes;
    dayEntry.sessions += 1;
    dayMap.set(day, dayEntry);

    timeOfDay[bucketOfHour(localHourIn(session.startedAt, timeZone))] += minutes;

    if (session.course === null) {
      noCourse.minutes += minutes;
      noCourse.sessions += 1;
    } else {
      const course = courseMap.get(session.course) ?? {
        minutes: 0,
        sessions: 0,
        generalMinutes: 0,
        topics: new Map<string, { minutes: number; sessions: number }>(),
      };
      course.minutes += minutes;
      course.sessions += 1;
      if (session.topic === null) {
        course.generalMinutes += minutes;
      } else {
        const topic = course.topics.get(session.topic) ?? { minutes: 0, sessions: 0 };
        topic.minutes += minutes;
        topic.sessions += 1;
        course.topics.set(session.topic, topic);
      }
      courseMap.set(session.course, course);
    }
  }

  // Courses sorted by minutes descending; unresolved '?' kept last among ties.
  const courses: CourseStudyBreakdown[] = [...courseMap.entries()]
    .map(([label, data]) => ({
      label,
      minutes: data.minutes,
      sessions: data.sessions,
      generalMinutes: data.generalMinutes,
      topics: [...data.topics.entries()]
        .map(([title, topic]) => ({ title, minutes: topic.minutes, sessions: topic.sessions }))
        .sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title, 'tr')),
    }))
    .sort(
      (a, b) =>
        b.minutes - a.minutes ||
        Number(a.label === '?') - Number(b.label === '?') ||
        a.label.localeCompare(b.label, 'tr'),
    );

  // Per-day list (active days only, newest first) and calendar weekday counts / streaks.
  const days: DayStudyTotal[] = [...dayMap.entries()]
    .map(([date, data]) => ({ date, minutes: data.minutes, sessions: data.sessions }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const weekdayTotals = new Map<number, { occurrences: number; totalMinutes: number }>();
  let longestStreak = 0;
  let run = 0;
  for (let i = 0; i < windowDays; i++) {
    const date = addDays(windowStart, i);
    const weekday = isoWeekday(date);
    const minutes = dayMap.get(date)?.minutes ?? 0;
    const slot = weekdayTotals.get(weekday) ?? { occurrences: 0, totalMinutes: 0 };
    slot.occurrences += 1;
    slot.totalMinutes += minutes;
    weekdayTotals.set(weekday, slot);
    if (minutes >= 1) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  }

  // Current streak: counts back from today, or from yesterday if today has no study yet.
  let currentStreak = 0;
  const yesterday = addDays(today, -1);
  let cursor: IsoDate | null =
    (dayMap.get(today)?.minutes ?? 0) >= 1
      ? today
      : windowDays > 1 && yesterday >= windowStart && (dayMap.get(yesterday)?.minutes ?? 0) >= 1
        ? yesterday
        : null;
  while (cursor !== null && cursor >= windowStart && (dayMap.get(cursor)?.minutes ?? 0) >= 1) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  const weekdayAverages: WeekdayAverage[] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const slot = weekdayTotals.get(weekday);
    if (!slot || slot.occurrences === 0) continue;
    weekdayAverages.push({
      weekday,
      occurrences: slot.occurrences,
      totalMinutes: slot.totalMinutes,
      averageMinutes: Math.round(slot.totalMinutes / slot.occurrences),
    });
  }

  let bestDay: { date: IsoDate; minutes: number } | null = null;
  for (const day of days) {
    // `days` is newest first, so strict `>` keeps the newest date on ties.
    if (bestDay === null || day.minutes > bestDay.minutes) {
      bestDay = { date: day.date, minutes: day.minutes };
    }
  }

  return {
    today,
    windowDays,
    windowStart,
    todayMinutes,
    weekStart,
    weekElapsedDays,
    weekMinutes,
    weekDailyAverage: Math.round(weekMinutes / weekElapsedDays),
    monthStart,
    monthElapsedDays,
    monthMinutes,
    monthDailyAverage: Math.round(monthMinutes / monthElapsedDays),
    windowMinutes,
    windowSessions,
    windowDailyAverage: Math.round(windowMinutes / windowDays),
    bySource,
    courses,
    noCourse,
    days,
    zeroDays: windowDays - days.length,
    weekdayAverages,
    timeOfDay,
    longestStreak,
    currentStreak,
    bestDay,
    averageSessionMinutes: windowSessions > 0 ? Math.round(windowMinutes / windowSessions) : 0,
    longestSessionMinutes,
  };
}

function formatCourseLine(course: CourseStudyBreakdown): string {
  const head = `- ${course.label}: ${minutesLabel(course.minutes)} (${course.sessions} oturum)`;
  if (course.label === '?' && course.topics.length === 0) return head;
  const parts: string[] = [];
  const shown = course.topics.slice(0, MAX_TOPICS_PER_COURSE);
  for (const topic of shown) parts.push(`${topic.title} ${minutesLabel(topic.minutes)}`);
  if (course.topics.length > shown.length) {
    const rest = course.topics.slice(shown.length);
    const restMinutes = rest.reduce((sum, topic) => sum + topic.minutes, 0);
    parts.push(`+${rest.length} konu ${minutesLabel(restMinutes)}`);
  }
  if (course.generalMinutes > 0) {
    parts.push(parts.length === 0 ? 'Konu geneli' : `Konu geneli ${minutesLabel(course.generalMinutes)}`);
  }
  return parts.length > 0 ? `${head} — ${parts.join(', ')}` : head;
}

/** Formats a summary into compact Turkish prompt lines (no ids, <= 40 lines). */
export function formatStudyTime(
  summary: StudyTimeSummary,
  formatDay: (date: IsoDate) => string,
  options?: { courseFilterLabel?: string | null },
): string[] {
  const scope = options?.courseFilterLabel ? `${options.courseFilterLabel} için ` : '';
  if (summary.windowSessions === 0) {
    const extra: string[] = [];
    if (summary.weekMinutes > 0) extra.push(`bu hafta toplam ${minutesLabel(summary.weekMinutes)}`);
    if (summary.monthMinutes > 0) {
      extra.push(`bu ay toplam ${minutesLabel(summary.monthMinutes)}, günlük ort. ${minutesLabel(summary.monthDailyAverage)}`);
    }
    const suffix = extra.length > 0 ? ` (${extra.join('; ')})` : '';
    return [`Son ${summary.windowDays} günde ${scope}çalışma kaydı yok${suffix}.`];
  }

  const streakNote = summary.currentStreak > 0 && summary.todayMinutes === 0 ? ' (bugün henüz yok)' : '';
  const bestText = summary.bestDay ? `${formatDay(summary.bestDay.date)} (${minutesLabel(summary.bestDay.minutes)})` : '-';
  const lines: string[] = [
    `Bugün: ${minutesLabel(summary.todayMinutes)} · ` +
      `Bu hafta (Pzt→bugün, ${summary.weekElapsedDays} gün): ${minutesLabel(summary.weekMinutes)} (günlük ort. ${minutesLabel(summary.weekDailyAverage)}) · ` +
      `Bu ay (${summary.monthElapsedDays} gün): ${minutesLabel(summary.monthMinutes)} (günlük ort. ${minutesLabel(summary.monthDailyAverage)})`,
    `Son ${summary.windowDays} gün${options?.courseFilterLabel ? ` (${options.courseFilterLabel})` : ''}: ` +
      `toplam ${minutesLabel(summary.windowMinutes)} (${summary.windowSessions} oturum), günlük ort. ${minutesLabel(summary.windowDailyAverage)} · ` +
      `${summary.days.length} aktif gün, ${summary.zeroDays} gün çalışma yok`,
    `Kaynaklar: ${APP_NAME} kronometresi ${minutesLabel(summary.bySource.stopwatch.minutes)} (${summary.bySource.stopwatch.sessions}) · ` +
      `Focus Timer ${minutesLabel(summary.bySource.timer.minutes)} (${summary.bySource.timer.sessions}) · ` +
      `${APP.to} girilen ${minutesLabel(summary.bySource.entry.minutes)} (${summary.bySource.entry.sessions})`,
    `Örüntü: seri mevcut ${summary.currentStreak} gün${streakNote}, en uzun ${summary.longestStreak} gün · ` +
      `en iyi gün ${bestText} · oturum ort. ${minutesLabel(summary.averageSessionMinutes)}, en uzun ${minutesLabel(summary.longestSessionMinutes)}`,
    `Haftanın günleri ort.: ${summary.weekdayAverages.map((row) => `${WEEKDAY_SHORT[row.weekday - 1]} ${minutesLabel(row.averageMinutes)}`).join(' · ')}`,
    `Saat dilimleri: sabah (05–12) ${minutesLabel(summary.timeOfDay.sabah)} · öğle (12–17) ${minutesLabel(summary.timeOfDay.ogle)} · ` +
      `akşam (17–22) ${minutesLabel(summary.timeOfDay.aksam)} · gece (22–05) ${minutesLabel(summary.timeOfDay.gece)}`,
  ];

  if (summary.courses.length > 0 || summary.noCourse.sessions > 0) {
    lines.push('Dersler:');
    const shownCourses = summary.courses.slice(0, MAX_COURSES);
    for (const course of shownCourses) lines.push(formatCourseLine(course));
    if (summary.courses.length > shownCourses.length) {
      const rest = summary.courses.slice(shownCourses.length);
      const restMinutes = rest.reduce((sum, course) => sum + course.minutes, 0);
      const restSessions = rest.reduce((sum, course) => sum + course.sessions, 0);
      lines.push(`- Diğer ${rest.length} ders: ${minutesLabel(restMinutes)} (${restSessions} oturum)`);
    }
    if (summary.noCourse.sessions > 0) {
      lines.push(`- Konu dışı: ${minutesLabel(summary.noCourse.minutes)} (${summary.noCourse.sessions} oturum)`);
    }
  }

  lines.push('Günler (en yeniden eskiye):');
  const room = Math.max(1, MAX_LINES - lines.length);
  const needsCap = summary.days.length > Math.min(MAX_DAY_LINES, room);
  const take = needsCap ? Math.max(1, Math.min(MAX_DAY_LINES, room - 1)) : summary.days.length;
  for (const day of summary.days.slice(0, take)) {
    lines.push(`${formatDay(day.date)} | ${day.minutes} dk | ${day.sessions} oturum`);
  }
  if (summary.days.length > take) {
    lines.push(`(… ${summary.days.length - take} önceki gün daha var)`);
  }

  return lines;
}
