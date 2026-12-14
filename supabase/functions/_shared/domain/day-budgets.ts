// A day's own study budget, and capacity waivers taken back (bug report H6).
//
// Rows live in public.day_capacity_changes; the newest standing row for a day
// and kind wins. A row a report wrote stops counting once that report is
// undone. Every reader (the check-in and weekly planners, get_state, the
// telemetry and the week board) goes through these two functions so they
// agree on what a day holds.
import type { IsoDate } from '../contracts/enums.contract.ts';
import { addDays } from './dates.ts';

export type DayCapacityKind = 'budget' | 'unwaive';

export interface DayCapacityChange {
  day: IsoDate;
  kind: DayCapacityKind;
  /** budget: minutes that day (0–600); null = back to the weekday's usual number. */
  minutes: number | null;
  createdAt: string;
  /** False when the report that wrote it was undone or did not succeed. */
  standing: boolean;
}

export const DAY_BUDGET_MAX = 600;

/** A minute count the table accepts, or null when it is not one. */
export function cleanDayBudget(minutes: unknown): number | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return null;
  return Math.min(DAY_BUDGET_MAX, Math.max(0, Math.round(minutes)));
}

function newestByDay(changes: readonly DayCapacityChange[], kind: DayCapacityKind): Map<IsoDate, DayCapacityChange> {
  const newest = new Map<IsoDate, DayCapacityChange>();
  for (const change of changes) {
    if (!change.standing || change.kind !== kind) continue;
    const seen = newest.get(change.day);
    if (!seen || change.createdAt > seen.createdAt) newest.set(change.day, change);
  }
  return newest;
}

/**
 * The days with a budget of their own: date → minutes. A day whose newest
 * row clears the budget (minutes null) is left out, so its weekday's usual
 * number applies again.
 */
export function dateBudgets(changes: readonly DayCapacityChange[]): Record<IsoDate, number> {
  const result: Record<IsoDate, number> = {};
  for (const [day, change] of newestByDay(changes, 'budget')) {
    const minutes = cleanDayBudget(change.minutes);
    if (change.minutes !== null && minutes !== null) result[day] = minutes;
  }
  return result;
}

/** A stretch a standing report let go over capacity, with when that report was written. */
export interface CapacityWaiverRange {
  from: IsoDate;
  until: IsoDate;
  createdAt: string;
}

/**
 * The days still let go over capacity: every day a standing waiver covers,
 * unless a newer 'unwaive' row took it back. A waiver written after the
 * unwaive lifts the limit again.
 */
export function waivedDays(
  waivers: readonly CapacityWaiverRange[],
  changes: readonly DayCapacityChange[],
  from?: IsoDate,
): Set<IsoDate> {
  const unwaived = newestByDay(changes, 'unwaive');
  const days = new Set<IsoDate>();
  for (const waiver of waivers) {
    for (let day = waiver.from; day <= waiver.until; day = addDays(day, 1)) {
      if (from !== undefined && day < from) continue;
      const taken = unwaived.get(day);
      if (taken && taken.createdAt > waiver.createdAt) continue;
      days.add(day);
    }
  }
  return days;
}

/** A row as PostgREST returns it with its report embedded. */
export interface DayCapacityRow {
  day: string;
  kind: string;
  minutes: number | null;
  created_at: string;
  daily_log: { status: string; reverted_at: string | null } | null;
}

/** The select that goes with DayCapacityRow. */
export const DAY_CAPACITY_SELECT = 'day, kind, minutes, created_at, daily_log:daily_logs(status, reverted_at)';

export function toDayCapacityChanges(rows: readonly DayCapacityRow[]): DayCapacityChange[] {
  return rows.flatMap((row) =>
    row.kind === 'budget' || row.kind === 'unwaive'
      ? [
          {
            day: row.day,
            kind: row.kind,
            minutes: row.minutes,
            createdAt: row.created_at,
            standing: row.daily_log === null || (row.daily_log.status === 'succeeded' && row.daily_log.reverted_at === null),
          },
        ]
      : [],
  );
}
