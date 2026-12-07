import type { ScheduleBlockKind } from '@contracts/assistant.contract';
import { SCHEDULE_BLOCK_KINDS } from '@contracts/assistant.contract';
import { parseScheduleKind, SCHEDULE_KIND_LABELS } from '@domain/schedule';
import type { CourseRef } from '@entities/course';

export { parseScheduleKind, SCHEDULE_BLOCK_KINDS, SCHEDULE_KIND_LABELS, type ScheduleBlockKind };

/** ISO-8601 weekday: 1 = Monday … 7 = Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

export const WEEKDAY_LABEL: Record<Weekday, string> = {
  1: 'Pazartesi',
  2: 'Salı',
  3: 'Çarşamba',
  4: 'Perşembe',
  5: 'Cuma',
  6: 'Cumartesi',
  7: 'Pazar',
};

export const WEEKDAY_SHORT: Record<Weekday, string> = {
  1: 'Pzt',
  2: 'Sal',
  3: 'Çar',
  4: 'Per',
  5: 'Cum',
  6: 'Cmt',
  7: 'Paz',
};

export interface ClassSession {
  id: string;
  /** Null for course-less fixed blocks (training, work, other). */
  courseId: string | null;
  /** Optional custom title; required when `courseId` is null. */
  title: string | null;
  kind: ScheduleBlockKind;
  weekday: Weekday;
  /** Legacy lab flag, kept in sync with `kind === 'lab'`. */
  isLab: boolean;
  /** `HH:MM` in the student's own timezone. */
  startTime: string;
  endTime: string;
  location: string | null;
  /** false: block stays listed but does not consume daily capacity or MAS free windows. */
  attend: boolean;
  validFrom: string | null;
  validUntil: string | null;
  course: CourseRef | null;
}

export interface NewClassSession {
  courseId: string | null;
  title?: string | null;
  kind?: ScheduleBlockKind;
  weekday: Weekday;
  isLab: boolean;
  startTime: string;
  endTime: string;
  location: string | null;
  attend?: boolean;
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface ClassSessionPatch {
  courseId?: string | null;
  title?: string | null;
  kind?: ScheduleBlockKind;
  weekday?: Weekday;
  startTime?: string;
  endTime?: string;
  location?: string | null;
  attend?: boolean;
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface ClassSessionException {
  id: string;
  sessionId: string;
  exceptionDate: string;
  cancelled: boolean;
  note: string | null;
}

/** `09:00:00` → `09:00`, and anything already short stays as it is. */
export const toShortTime = (time: string): string => time.slice(0, 5);

export const sessionMinutes = (session: Pick<ClassSession, 'startTime' | 'endTime'>): number => {
  const minutes = (time: string) => {
    const [hours, mins] = toShortTime(time).split(':');
    return Number(hours) * 60 + Number(mins);
  };
  return Math.max(0, minutes(session.endTime) - minutes(session.startTime));
};

export const sessionTitle = (session: Pick<ClassSession, 'course' | 'title' | 'kind'>): string => {
  const courseText = session.course ? (session.course.code ?? session.course.name) : null;
  const parts = [courseText, session.title?.trim() || null].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : SCHEDULE_KIND_LABELS[session.kind];
};

export const isWeekday = (value: number): value is Weekday => value >= 1 && value <= 7;
