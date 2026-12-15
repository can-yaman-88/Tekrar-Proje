import type { FocusSessionRejection, FocusSessionUpsert } from '../_shared/contracts/focus-timer.contract.ts';

/** A row ready for `focus_sessions`, already checked against the student's own data. */
export interface FocusSessionRow {
  user_id: string;
  client_id: string;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  kind: FocusSessionUpsert['kind'];
  origin: 'timer';
  started_at: string;
  ended_at: string;
  minutes: number;
}

/** Where a task lives: the stretch is filed under its topic and course. */
export interface TaskPlace {
  topicId: string;
  courseId: string;
}

export interface SortedUpserts {
  rows: FocusSessionRow[];
  topicDropped: string[];
  taskDropped: string[];
  courseDropped: string[];
  rejected: { clientId: string; reason: FocusSessionRejection }[];
}

/** A clock a few minutes fast is normal; a stretch that ends tomorrow is not. */
const FUTURE_SLACK_MS = 10 * 60_000;

/**
 * Decides what happens to each stretch the timer sent, against the courses and
 * topics the student really has:
 *
 *  - a clientId already owned by a Tekrar entry (`origin = 'tekrar'`) → refused (`read_only`);
 *  - the times are impossible, or claim more minutes than they span → refused (`invalid_time`);
 *  - a known task decides the topic and course, whatever the timer sent (even if courseId was null);
 *  - the task is gone → the time stays with the topic/course the timer sent (`taskDropped`);
 *  - the course is gone (deleted in Tekrar) → kept with no course/topic/task (`courseDropped`);
 *  - courseId is null → kept with no course/topic/task (a stray topic is dropped via `topicDropped`);
 *  - the topic is gone or belongs to another course → kept under the course alone (`topicDropped`).
 *
 * A clientId sent twice in one batch keeps its last version, as an edit would.
 */
export function sortUpserts(
  userId: string,
  upserts: readonly FocusSessionUpsert[],
  courseIds: ReadonlySet<string>,
  topicCourse: ReadonlyMap<string, string>,
  taskPlaces: ReadonlyMap<string, TaskPlace> = new Map(),
  readOnlyClientIds: ReadonlySet<string> = new Set(),
  now: Date = new Date(),
): SortedUpserts {
  const latest = new Map<string, FocusSessionUpsert>();
  for (const upsert of upserts) latest.set(upsert.clientId, upsert);

  const rows: FocusSessionRow[] = [];
  const topicDropped: string[] = [];
  const taskDropped: string[] = [];
  const courseDropped: string[] = [];
  const rejected: SortedUpserts['rejected'] = [];

  for (const sent of latest.values()) {
    if (readOnlyClientIds.has(sent.clientId)) {
      rejected.push({ clientId: sent.clientId, reason: 'read_only' });
      continue;
    }

    const started = Date.parse(sent.startedAt);
    const ended = Date.parse(sent.endedAt);
    if (
      !Number.isFinite(started) ||
      !Number.isFinite(ended) ||
      ended < started ||
      ended > now.getTime() + FUTURE_SLACK_MS ||
      // Security R-22: no more focus minutes than the stretch itself lasted (a minute of rounding allowed).
      sent.minutes > Math.ceil((ended - started) / 60_000) + 1
    ) {
      rejected.push({ clientId: sent.clientId, reason: 'invalid_time' });
      continue;
    }

    let courseId = sent.courseId;
    let topicId = sent.topicId;
    let taskId = sent.taskId;

    if (taskId !== null) {
      const place = taskPlaces.get(taskId);
      if (place) {
        courseId = place.courseId;
        topicId = place.topicId;
      } else {
        taskId = null;
        taskDropped.push(sent.clientId);
      }
    }

    // Placed by its task: topic and course come from the database, nothing to check.
    if (taskId === null) {
      if (courseId !== null && !courseIds.has(courseId)) {
        courseId = null;
        topicId = null;
        courseDropped.push(sent.clientId);
      } else if (topicId !== null && (courseId === null || topicCourse.get(topicId) !== courseId)) {
        topicId = null;
        topicDropped.push(sent.clientId);
      }
    }

    rows.push({
      user_id: userId,
      client_id: sent.clientId,
      course_id: courseId,
      topic_id: topicId,
      task_id: taskId,
      kind: sent.kind,
      origin: 'timer',
      started_at: new Date(started).toISOString(),
      ended_at: new Date(ended).toISOString(),
      minutes: sent.minutes,
    });
  }

  return { rows, topicDropped, taskDropped, courseDropped, rejected };
}

/** SHA-256 of the pairing token, as `issue_focus_timer_link` stores it. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
