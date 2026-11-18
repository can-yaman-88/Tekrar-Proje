import type { IsoDate } from '@contracts/enums.contract';
import type { LmsCourse, LmsEventKind, LmsEventStatus, LmsFile, LmsLoginType, LmsSource } from '@contracts/lms.contract';
import { isAttendance } from '@domain/lms';
import { todayLocal } from '@shared/lib/date';

/** The connection, as far as the app may see it: never the key. */
export interface LmsLink {
  siteUrl: string;
  /** What the radar reads with: the Moodle app's key, or Moodle's calendar link. */
  source: LmsSource;
  siteName: string | null;
  loginType: LmsLoginType | null;
  fullname: string | null;
  courses: LmsCourse[];
  /** Null once the key or calendar link was taken out (or Moodle stopped taking it). */
  connectedAt: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** Lessons' attendance sessions reach the radar only when this is on (off by default). */
  showAttendance: boolean;
}

/** A Tekrar course and the Moodle course it is matched to. */
export interface LmsMatchableCourse {
  id: string;
  name: string;
  code: string | null;
  lmsCourseId: number | null;
}

/** One update the radar found: an assignment, an announcement or a course event. */
export interface LmsEvent {
  id: string;
  kind: LmsEventKind;
  title: string;
  body: string;
  url: string | null;
  courseId: string | null;
  courseName: string | null;
  dueAt: string | null;
  postedAt: string | null;
  status: LmsEventStatus;
  /** 2 and up: Moodle changed it after the radar first read it. */
  revision: number;
  summary: string;
  /** "👉 Öneri" lines; empty = for information only. */
  lines: string[];
  files: LmsFile[];
  dailyLogId: string | null;
  /** Its "/okul" check-in was taken back in Geçmiş: it can be applied again. */
  reverted: boolean;
  updatedAt: string;
}

export const LMS_KIND_LABEL: Record<LmsEventKind, string> = {
  assignment: 'Ödev',
  announcement: 'Duyuru',
  event: 'Takvim',
};

/** Waiting for the student: new, or applied and then taken back. */
export const inInbox = (event: LmsEvent): boolean => event.status === 'pending' || (event.status === 'applied' && event.reverted);

/** Shown in the inbox: waiting, and not an attendance session the student turned off. */
export const isShown = (event: LmsEvent, showAttendance: boolean): boolean => inInbox(event) && (showAttendance || !isAttendance(event));

/** It suggests a change the planner can make; otherwise it is for reading only. */
export const isActionable = (event: LmsEvent): boolean => event.lines.length > 0;

/** "Fizik II — Homework 3". */
export const eventLabel = (event: Pick<LmsEvent, 'courseName' | 'title'>): string =>
  event.courseName ? `${event.courseName} — ${event.title}` : event.title;

/**
 * The day an update is about, on this device's clock: a deadline's last day
 * (one at midnight belongs to the day before, as the radar reads it), an
 * event's date; null for news.
 */
export function eventDay(event: Pick<LmsEvent, 'kind' | 'dueAt'>): IsoDate | null {
  if (!event.dueAt) return null;
  const at = new Date(event.dueAt);
  if (Number.isNaN(at.getTime())) return null;
  if (event.kind === 'assignment' && at.getHours() === 0) at.setHours(-1);
  return todayLocal(at);
}

/**
 * "Yoksayılanlar": dismissed updates worth bringing back — their day not
 * past (news counts as today's), attendance sessions only when shown — the
 * nearest first.
 */
export function restorable(events: readonly LmsEvent[], today: IsoDate, showAttendance: boolean): LmsEvent[] {
  const dayOf = (event: LmsEvent): IsoDate => eventDay(event) ?? today;
  return events
    .filter((event) => event.status === 'dismissed' && dayOf(event) >= today && (showAttendance || !isAttendance(event)))
    .sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
