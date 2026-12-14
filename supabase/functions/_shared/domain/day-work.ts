// Which day a task's minutes count on, decided once.
//
// The board, get_state's DAYS, the check-in planner and the telemetry each
// used to add up "planned minutes" their own way: one counted finished work on
// its due date, one left it out, one counted it twice over. A task finished
// early on Sunday then still filled Wednesday, and three screens gave three
// numbers for the same day (bug report H3, Dec 14 2026). Everything that asks
// "how full is this day?" now asks this file.
//
// The rule:
// - open work (pending, in progress) counts on its due date;
// - finished work counts on the local day it was finished (completed_at in the
//   student's time zone), never on a later day it was once planned for;
// - work moved or dropped (rescheduled, skipped) counts nowhere;
// - a container (a learning task or a mixed set) counts nowhere — its steps
//   carry the minutes.
import type { IsoDate } from '../contracts/enums.contract.ts';

/** What a task row tells about where its minutes go. */
export interface DayWorkTask {
  id: string;
  dueDate: IsoDate;
  status: string;
  /** tasks.completed_at; null when the task is not finished (or an old row never got one). */
  completedAt?: string | null;
  estimatedMinutes: number | null;
  parentTaskId: string | null;
}

const OPEN = new Set(['pending', 'in_progress']);
const FINISHED = new Set(['completed', 'failed']);

/** Tasks that have steps under them: their steps carry the minutes. */
export function containerTaskIds(tasks: readonly Pick<DayWorkTask, 'parentTaskId'>[]): Set<string> {
  return new Set(tasks.flatMap((task) => (task.parentTaskId === null ? [] : [task.parentTaskId])));
}

/**
 * The day a task's work belongs to, or null when it counts on no day.
 * `dayOf` turns a timestamp into the student's local day.
 */
export function workDayOf(task: DayWorkTask, dayOf: (timestamp: string) => IsoDate): IsoDate | null {
  if (OPEN.has(task.status)) return task.dueDate;
  if (FINISHED.has(task.status)) return task.completedAt ? dayOf(task.completedAt) : task.dueDate;
  return null;
}

export interface DayWork {
  /** Open and finished minutes together: what the day holds against its budget. */
  planned: number;
  /** Of which finished. */
  done: number;
}

/**
 * Minutes each day holds, by the rule above. `fallbackMinutes` stands in for a
 * task without an estimate (the telemetry assumes a typical task; the planners
 * count nothing they cannot see).
 */
export function workByDay(
  tasks: readonly DayWorkTask[],
  dayOf: (timestamp: string) => IsoDate,
  fallbackMinutes = 0,
): Map<IsoDate, DayWork> {
  const containers = containerTaskIds(tasks);
  const byDay = new Map<IsoDate, DayWork>();
  for (const task of tasks) {
    if (containers.has(task.id)) continue;
    const day = workDayOf(task, dayOf);
    if (day === null) continue;
    const minutes = task.estimatedMinutes ?? fallbackMinutes;
    const entry = byDay.get(day) ?? { planned: 0, done: 0 };
    entry.planned += minutes;
    if (!OPEN.has(task.status)) entry.done += minutes;
    byDay.set(day, entry);
  }
  return byDay;
}

/** Just the planned minutes of each day. */
export function plannedMinutesByDay(
  tasks: readonly DayWorkTask[],
  dayOf: (timestamp: string) => IsoDate,
  fallbackMinutes = 0,
): Map<IsoDate, number> {
  return new Map([...workByDay(tasks, dayOf, fallbackMinutes)].map(([day, work]) => [day, work.planned]));
}
