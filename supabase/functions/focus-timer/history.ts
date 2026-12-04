import {
  HISTORY_MAX_DAYS,
  HISTORY_MAX_ITEMS,
  type FocusTimerHistoryItem,
} from '../_shared/contracts/focus-timer.contract.ts';

const DAY_MS = 86_400_000;

/** One closed `task_sessions` stretch with its task, topic and course labels. */
export interface StopwatchHistoryRow {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
  task: {
    title: string;
    topic_id?: string;
    topic: {
      id: string;
      title: string;
      course: {
        id: string;
        name: string;
        code: string | null;
      } | null;
    } | null;
  } | null;
}

/** One `focus_sessions` stretch entered in Tekrar (`origin = 'tekrar'`). */
export interface EntryHistoryRow {
  client_id: string;
  started_at: string;
  ended_at: string;
  minutes: number;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  course: { name: string; code: string | null } | null;
  topic: { title: string } | null;
  task: { title: string } | null;
}

/** Clamps a requested `since` timestamp to at most HISTORY_MAX_DAYS before now, in UTC. */
export function clampHistorySince(since: string, now: Date = new Date()): string {
  const floor = now.getTime() - HISTORY_MAX_DAYS * DAY_MS;
  const parsed = Date.parse(since);
  const clamped = !Number.isFinite(parsed) || parsed < floor ? floor : parsed;
  return new Date(clamped).toISOString();
}

/** Course code when non-blank, otherwise its name — matching how the timer labels courses. */
export function courseLabel(course: { name: string; code: string | null } | null): string | null {
  if (!course) return null;
  const code = course.code?.trim();
  return code ? code : course.name;
}

/**
 * Merges Tekrar's stopwatch stretches and manual entries into the read-only list
 * the timer shows beside its own, newest first (ties by id), capped at `limit`.
 *
 * `truncated` is true when either query returned more than `limit` rows (each
 * query asks for `limit + 1`) or the merged list exceeds `limit`.
 */
export function buildHistory(
  stopwatchRows: readonly StopwatchHistoryRow[],
  entryRows: readonly EntryHistoryRow[],
  limit: number = HISTORY_MAX_ITEMS,
): { items: FocusTimerHistoryItem[]; truncated: boolean } {
  const items: FocusTimerHistoryItem[] = [];

  for (const row of stopwatchRows) {
    if (row.ended_at === null || row.minutes === null || row.minutes <= 0) continue;
    const task = row.task;
    const topic = task?.topic ?? null;
    const course = topic?.course ?? null;
    if (!task || !topic || !course) continue;
    items.push({
      id: row.id,
      source: 'stopwatch',
      startedAt: row.started_at,
      endedAt: row.ended_at,
      minutes: row.minutes,
      courseId: course.id,
      courseLabel: courseLabel(course),
      topicId: topic.id,
      topicTitle: topic.title,
      taskId: row.task_id,
      taskTitle: task.title,
    });
  }

  for (const row of entryRows) {
    if (row.minutes <= 0) continue;
    const course = row.course_id !== null ? row.course : null;
    const topic = course !== null && row.topic_id !== null ? row.topic : null;
    const task = topic !== null && row.task_id !== null ? row.task : null;
    items.push({
      id: row.client_id,
      source: 'entry',
      startedAt: row.started_at,
      endedAt: row.ended_at,
      minutes: row.minutes,
      courseId: course !== null ? row.course_id : null,
      courseLabel: courseLabel(course),
      topicId: topic !== null ? row.topic_id : null,
      topicTitle: topic !== null ? topic.title : null,
      taskId: task !== null ? row.task_id : null,
      taskTitle: task !== null ? task.title : null,
    });
  }

  const max = Math.max(0, limit);
  const truncated = stopwatchRows.length > max || entryRows.length > max || items.length > max;
  items.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || a.id.localeCompare(b.id));
  return { items: items.slice(0, max), truncated };
}
