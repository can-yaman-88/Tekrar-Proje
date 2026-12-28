import type { IsoDate } from '@contracts/enums.contract';
import { APP_NAME } from '@domain/app-name';
import { localDateOf } from '@shared/lib/date';

/**
 * Where a stretch of study time came from: Tekrar's own stopwatch on a task,
 * the Focus Timer phone app, or an entry logged by hand in Tekrar.
 */
export type StudySource = 'task' | 'timer' | 'entry';

export const STUDY_SOURCE_LABEL: Record<StudySource, string> = {
  task: `${APP_NAME} kronometresi`,
  timer: 'Focus Timer',
  entry: 'Elle girilen',
};

/** One closed stretch of study time, whichever clock measured it. */
export interface StudyEntry {
  id: string;
  source: StudySource;
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  /** Null for "Konu dışı" stretches filed under no course. */
  courseId: string | null;
  courseLabel: string | null;
  /** Null for stretches filed under the course alone or under no course. */
  topicId: string | null;
  topicTitle: string | null;
  /** The task it was measured on; null for timer/manual stretches without a task. */
  taskId: string | null;
  taskTitle: string | null;
}

export interface TopicStudyRow {
  /** Null gathers the course's time that has no topic. */
  topicId: string | null;
  title: string;
  minutes: number;
  sessions: number;
  lastStudiedOn: IsoDate;
}

export interface CourseStudyRow {
  /** Null gathers stretches filed under no course ("Konu dışı"). */
  courseId: string | null;
  label: string;
  minutes: number;
  sessions: number;
  /** Where the course's time went, most first (empty for "Konu dışı"). */
  topics: TopicStudyRow[];
}

/** What a course's time without a topic is called on screen. */
export const NO_TOPIC_LABEL = 'Konu geneli';

/** What study time filed under no course at all is called on screen. */
export const NO_COURSE_LABEL = 'Konu dışı';

export const totalMinutes = (entries: readonly StudyEntry[]): number =>
  entries.reduce((sum, entry) => sum + entry.minutes, 0);

export function entriesBetween(entries: readonly StudyEntry[], from: IsoDate, to: IsoDate): StudyEntry[] {
  return entries.filter((entry) => {
    const day = localDateOf(entry.startedAt);
    return day >= from && day <= to;
  });
}

/** Time per topic, most first; time without a topic comes last whatever its size. */
export function summarizeByTopic(entries: readonly StudyEntry[]): TopicStudyRow[] {
  const rows = new Map<string | null, TopicStudyRow>();
  for (const entry of entries) {
    const day = localDateOf(entry.startedAt);
    const row = rows.get(entry.topicId);
    if (row) {
      row.minutes += entry.minutes;
      row.sessions += 1;
      if (day > row.lastStudiedOn) row.lastStudiedOn = day;
    } else {
      rows.set(entry.topicId, {
        topicId: entry.topicId,
        title: entry.topicTitle ?? NO_TOPIC_LABEL,
        minutes: entry.minutes,
        sessions: 1,
        lastStudiedOn: day,
      });
    }
  }
  return [...rows.values()].sort(
    (a, b) => Number(a.topicId === null) - Number(b.topicId === null) || b.minutes - a.minutes,
  );
}

/** Time per course, most first, each with its topics; "Konu dışı" comes last whatever its size. */
export function summarizeByCourse(entries: readonly StudyEntry[]): CourseStudyRow[] {
  const byCourse = new Map<string | null, StudyEntry[]>();
  for (const entry of entries) {
    const list = byCourse.get(entry.courseId);
    if (list) list.push(entry);
    else byCourse.set(entry.courseId, [entry]);
  }
  return [...byCourse.entries()]
    .map(([courseId, list]) => ({
      courseId,
      label: courseId === null ? NO_COURSE_LABEL : (list[0]?.courseLabel ?? NO_COURSE_LABEL),
      minutes: totalMinutes(list),
      sessions: list.length,
      topics: courseId === null ? [] : summarizeByTopic(list),
    }))
    .sort((a, b) => Number(a.courseId === null) - Number(b.courseId === null) || b.minutes - a.minutes);
}
