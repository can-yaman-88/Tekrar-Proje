// Fixed weekly schedule blocks (5.1: classes, labs, training, work, other),
// per-date exceptions, and the student's active day window (default 08:00–22:00,
// overnight end such as 02:30 supported). Shared by Edge Functions and Web.
import type { IsoDate } from '../contracts/enums.contract.ts';
import type { ScheduleBlockKind } from '../contracts/assistant.contract.ts';
import { addDays, isoWeekday } from './dates.ts';

export const DEFAULT_DAY_WINDOW_START = '08:00';
export const DEFAULT_DAY_WINDOW_END = '22:00';

export const SCHEDULE_KIND_LABELS: Record<ScheduleBlockKind, string> = {
  lecture: 'Ders',
  recitation: 'Uygulama',
  lab: 'Lab',
  training: 'Antrenman',
  work: 'İş',
  other: 'Diğer',
};

export interface DayWindow {
  start: string;
  end: string;
}

export interface ScheduleBlock {
  id: string;
  courseId: string | null;
  title: string | null;
  kind: ScheduleBlockKind;
  weekday: number;
  startTime: string;
  endTime: string;
  location: string | null;
  isLab: boolean;
  attend: boolean;
  validFrom: IsoDate | null;
  validUntil: IsoDate | null;
}

export interface ScheduleException {
  sessionId: string;
  exceptionDate: IsoDate;
  cancelled: boolean;
  note?: string | null;
}

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Normalises "09:00:00" → "09:00". */
export function shortTime(time: string): string {
  return time.slice(0, 5);
}

/** Validates and normalises a day window; falls back to 08:00–22:00. */
export function normaliseDayWindow(
  start?: string | null,
  end?: string | null,
): DayWindow {
  const s = start ? shortTime(start.trim()) : DEFAULT_DAY_WINDOW_START;
  const e = end ? shortTime(end.trim()) : DEFAULT_DAY_WINDOW_END;
  return {
    start: HHMM_RE.test(s) ? s : DEFAULT_DAY_WINDOW_START,
    end: HHMM_RE.test(e) ? e : DEFAULT_DAY_WINDOW_END,
  };
}

/** Parses a schedule block kind safely, preserving legacy is_lab rows. */
export function parseScheduleKind(kind: string | null | undefined, isLab = false): ScheduleBlockKind {
  if (
    kind === 'lecture' ||
    kind === 'recitation' ||
    kind === 'lab' ||
    kind === 'training' ||
    kind === 'work' ||
    kind === 'other'
  ) {
    return kind;
  }
  return isLab ? 'lab' : 'lecture';
}

/** Duration in minutes between startTime and endTime (non-negative). */
export function scheduleBlockMinutes(block: Pick<ScheduleBlock, 'startTime' | 'endTime'>): number {
  const toMin = (value: string): number => {
    const [h, m] = shortTime(value).split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  return Math.max(0, toMin(block.endTime) - toMin(block.startTime));
}

/** Whether a block's weekday and validFrom/validUntil span include `date`. */
export function isScheduleBlockValidOn(
  block: Pick<ScheduleBlock, 'weekday' | 'validFrom' | 'validUntil'>,
  date: IsoDate,
): boolean {
  if (block.weekday !== isoWeekday(date)) return false;
  if (block.validFrom !== null && date < block.validFrom) return false;
  if (block.validUntil !== null && date > block.validUntil) return false;
  return true;
}

/** Whether a block is explicitly cancelled by an exception on `date`. */
export function isScheduleBlockCancelledOn(
  blockId: string,
  exceptions: readonly ScheduleException[],
  date: IsoDate,
): boolean {
  return exceptions.some(
    (ex) => ex.sessionId === blockId && ex.exceptionDate === date && ex.cancelled,
  );
}

/**
 * Whether a block occupies the student's calendar/capacity on `date`:
 * attend must be true, valid on that date, and not cancelled by an exception.
 */
export function isScheduleBlockActiveOn(
  block: Pick<ScheduleBlock, 'id' | 'weekday' | 'validFrom' | 'validUntil' | 'attend'>,
  exceptions: readonly ScheduleException[],
  date: IsoDate,
): boolean {
  if (!block.attend) return false;
  if (!isScheduleBlockValidOn(block, date)) return false;
  return !isScheduleBlockCancelledOn(block.id, exceptions, date);
}

/** All attending, non-cancelled schedule blocks on `date`, ordered by startTime. */
export function activeScheduleBlocksOn<
  T extends Pick<ScheduleBlock, 'id' | 'weekday' | 'startTime' | 'endTime' | 'validFrom' | 'validUntil' | 'attend'>,
>(blocks: readonly T[], exceptions: readonly ScheduleException[], date: IsoDate): T[] {
  return blocks
    .filter((block) => isScheduleBlockActiveOn(block, exceptions, date))
    .sort((a, b) => shortTime(a.startTime).localeCompare(shortTime(b.startTime)));
}

/** Total busy minutes from attending schedule blocks on a single calendar date. */
export function scheduleBusyMinutesOnDate(
  blocks: readonly Pick<ScheduleBlock, 'id' | 'weekday' | 'startTime' | 'endTime' | 'validFrom' | 'validUntil' | 'attend'>[],
  exceptions: readonly ScheduleException[],
  date: IsoDate,
): number {
  return activeScheduleBlocksOn(blocks, exceptions, date).reduce(
    (sum, block) => sum + scheduleBlockMinutes(block),
    0,
  );
}

/** Busy minutes per ISO weekday (1..7) across the 7-day week starting `weekStart`. */
export function scheduleBusyMinutesByWeekday(
  blocks: readonly Pick<ScheduleBlock, 'id' | 'weekday' | 'startTime' | 'endTime' | 'validFrom' | 'validUntil' | 'attend'>[],
  exceptions: readonly ScheduleException[],
  weekStart: IsoDate,
): Record<number, number> {
  const out: Record<number, number> = {};
  for (let i = 0; i < 7; i++) {
    const date = addDays(weekStart, i);
    const weekday = isoWeekday(date);
    const minutes = scheduleBusyMinutesOnDate(blocks, exceptions, date);
    if (minutes > 0) out[weekday] = minutes;
  }
  return out;
}

/**
 * Whether a schedule block marks a course's teaching day (used by planners to
 * place study steps): only course-linked lecture or recitation blocks count;
 * labs, training, work, other, and course-less blocks never steer teaching days.
 */
export function isTeachingSession(
  block: Pick<ScheduleBlock, 'courseId' | 'kind' | 'isLab'>,
): boolean {
  if (block.courseId === null) return false;
  if (block.isLab || block.kind === 'lab') return false;
  return block.kind === 'lecture' || block.kind === 'recitation';
}

/** Whether a block overlaps the calendar range [from, to] (ignoring exceptions). */
export function isScheduleBlockInRange(
  block: Pick<ScheduleBlock, 'validFrom' | 'validUntil'>,
  from: IsoDate,
  to: IsoDate,
): boolean {
  if (block.validFrom !== null && block.validFrom > to) return false;
  if (block.validUntil !== null && block.validUntil < from) return false;
  return true;
}
