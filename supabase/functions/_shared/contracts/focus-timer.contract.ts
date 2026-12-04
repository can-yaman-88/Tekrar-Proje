// POST /functions/v1/focus-timer — spoken by the Focus Timer Android app, not by Tekrar.
//
// Both ways since 2026-12-04: the timer sends every focus stretch it records
// (with a subject or none), and reads back the time measured in Tekrar itself
// (`history`: the task stopwatch and entries made in Tekrar) to show it
// read-only beside its own.
//
// The caller is identified by the pairing token in `x-timer-token`, never by a
// Supabase session: the timer holds no account credentials. The one exception
// is `claim`, which trades a pairing code from Tekrar's Settings for a token.
import { z } from 'zod';

/**
 * Which install of the timer is calling. A device that pairs again replaces
 * only its own older pairing, so the student can keep the timer on several
 * devices. The name is what Settings lists.
 */
export const TimerDeviceSchema = z.object({
  id: z.uuid(),
  name: z
    .string()
    .max(200)
    .nullable()
    .default(null)
    .transform((name) => name?.trim().slice(0, 60) || null),
});
export type TimerDevice = z.infer<typeof TimerDeviceSchema>;

/** Timers from before devices send none. */
const OptionalDevice = TimerDeviceSchema.optional();

/** One focus stretch as the timer recorded it. */
export const FocusSessionUpsertSchema = z.object({
  /** The timer's own id for the stretch; resending it updates instead of duplicating. */
  clientId: z.uuid(),
  /**
   * Null: no subject ("No subject" on the timer, "konu dışı" to the student).
   * Such time is still study time; it has no topic and no task either.
   */
  courseId: z.uuid().nullable(),
  topicId: z.uuid().nullable(),
  /**
   * The task the time went into. When set, the server files the stretch under
   * the task's own topic and course, whatever the timer sent for those.
   * Optional so a timer from before tasks still syncs.
   */
  taskId: z.uuid().nullable().default(null),
  kind: z.enum(['timer', 'stopwatch', 'manual']),
  startedAt: z.iso.datetime({ offset: true }),
  endedAt: z.iso.datetime({ offset: true }),
  minutes: z.number().int().min(1).max(1440),
});
export type FocusSessionUpsert = z.infer<typeof FocusSessionUpsertSchema>;

export const FocusTimerRequestSchema = z.discriminatedUnion('action', [
  /** The courses and topics to choose from. */
  z.object({ action: z.literal('subjects'), device: OptionalDevice }),
  /** New or edited stretches, and the ids of stretches deleted on the phone. */
  z.object({
    action: z.literal('sync'),
    upserts: z.array(FocusSessionUpsertSchema).max(200).default([]),
    deletes: z.array(z.uuid()).max(200).default([]),
    device: OptionalDevice,
  }),
  /**
   * Time measured in Tekrar since `since` (the task stopwatch and entries made
   * in Tekrar), for the timer to show beside its own. Never its own stretches
   * back. `since` older than HISTORY_MAX_DAYS is read as that many days back.
   */
  z.object({ action: z.literal('history'), since: z.iso.datetime({ offset: true }), device: OptionalDevice }),
  /** A pairing code typed into the timer; answered with the device's own token. No `x-timer-token`. */
  z.object({ action: z.literal('claim'), code: z.string().max(32), device: TimerDeviceSchema }),
]);
export type FocusTimerRequest = z.infer<typeof FocusTimerRequestSchema>;

export interface FocusTimerSubjectsResponse {
  courses: {
    id: string;
    name: string;
    code: string | null;
    color: string | null;
    topics: { id: string; title: string; week: number | null }[];
  }[];
  /**
   * Open work the time can be filed under: single tasks and the steps of group
   * tasks (a group is only a container — its steps carry the minutes). Due
   * from a few weeks back (still open = overdue) to a few weeks ahead.
   */
  tasks: {
    id: string;
    topicId: string;
    title: string;
    /** The group task a step belongs to, for context ("Kafes sistemler öğrenme › Feynman"). */
    parentTitle: string | null;
    type: string;
    dueDate: string;
    estimatedMinutes: number | null;
    /** Minutes already measured on it, from both clocks. */
    measuredMinutes: number;
  }[];
}

/**
 * Why a stretch was refused; the timer stops retrying it. `course_missing` is
 * no longer sent (a stretch whose course is gone is kept with no course, see
 * `courseDropped`); old timers still know it. `read_only`: the id belongs to
 * a stretch entered in Tekrar, which the timer may show but never change.
 */
export type FocusSessionRejection = 'course_missing' | 'invalid_time' | 'read_only';

export interface FocusTimerSyncResponse {
  /** Stored (or already stored): the timer marks these as sent. */
  accepted: string[];
  /** The topic was gone, so the time went to the course alone. */
  topicDropped: string[];
  /** The task was gone, so the time went to its topic (or course) instead. */
  taskDropped: string[];
  /** The course was gone (deleted in Tekrar), so the time was kept with no course. */
  courseDropped: string[];
  rejected: { clientId: string; reason: FocusSessionRejection }[];
  deleted: string[];
}

export interface FocusTimerClaimResponse {
  /** This device's pairing token, sent as `x-timer-token` from now on. */
  token: string;
  /** The account the device is now paired with, to show on the timer. */
  account: string | null;
}

/** The most `history` returns at once, newest first. */
export const HISTORY_MAX_ITEMS = 2000;
/** How far back `history` reaches, whatever `since` says. */
export const HISTORY_MAX_DAYS = 400;

/** One stretch measured in Tekrar, as the timer shows it (read-only there). */
export interface FocusTimerHistoryItem {
  /**
   * Stable id: a stopwatch session's id or a Tekrar entry's client id. The
   * timer keys its copy by it, so a resend updates instead of duplicating.
   */
  id: string;
  /** `stopwatch`: Tekrar's own task clock. `entry`: entered in Tekrar (log_study_time). */
  source: 'stopwatch' | 'entry';
  startedAt: string;
  endedAt: string;
  minutes: number;
  /** All null: no subject ("konu dışı"). A stopwatch stretch always has all three. */
  courseId: string | null;
  /** The course code when there is one, else its name — as the timer labels courses. */
  courseLabel: string | null;
  topicId: string | null;
  topicTitle: string | null;
  taskId: string | null;
  taskTitle: string | null;
}

export interface FocusTimerHistoryResponse {
  /** The start actually used (clamped to HISTORY_MAX_DAYS). */
  since: string;
  /** Newest first. */
  items: FocusTimerHistoryItem[];
  /**
   * More than HISTORY_MAX_ITEMS started since `since`: only the newest were
   * sent, so the timer must not delete copies it did not get this time.
   */
  truncated: boolean;
}
