// Emptying a day the student cannot work.
//
// "Pazar gününü boşalt, o gün hiçbir şey yapamam" is an instruction with a
// hard part and an easy part. The easy part is taking the work off Sunday.
// The hard part is that the work still has to go somewhere, and the honest
// answer is rarely "tomorrow": it is whichever days still have room.
//
// Two rules the greedy spread in `backlog.ts` does not have:
//
//   · A deadline is not negotiable. Homework due Sunday cannot be moved to
//     Monday to make Sunday easier — it is pulled FORWARD instead, into the
//     days before the deadline, and only lands after it when there is nowhere
//     earlier left at all.
//   · The day gets emptied either way. If nothing fits anywhere, the work
//     still leaves the closed day and goes to the emptiest day in the window.
//     Overfilling a day the student can work on is a compromise; leaving work
//     on a day they told us they cannot is not.
import type { IsoDate } from '../contracts/enums.contract.ts';
import type { DayBudget } from './workload.ts';

export interface ClearedTask {
  id: string;
  /** The day it is being taken off — also the deadline, when it has one. */
  dueDate: IsoDate;
  estimatedMinutes: number;
  /** Work with a real deadline (homework, a handed-in sheet). */
  hasDeadline: boolean;
  /** Pinned tasks are never moved by automatic day clearances. */
  pinned?: boolean;
}

export interface ClearancePlacement {
  taskId: string;
  date: IsoDate;
}

export interface ClearancePlan {
  placements: ClearancePlacement[];
  /** Minutes that had to be placed on a day that was already full. */
  overflowMinutes: number;
  /** Deadline work that could not be fitted before its own deadline. */
  lateTaskIds: string[];
}

/** A task with no estimate still takes time; this is the assumption. */
const DEFAULT_TASK_MINUTES = 30;

const minutesOf = (task: ClearedTask): number =>
  task.estimatedMinutes > 0 ? task.estimatedMinutes : DEFAULT_TASK_MINUTES;

export type ClearanceStrategy = 'first_fit' | 'balanced';

export function planDayClearance({
  days,
  tasks,
  strategy = 'first_fit',
}: {
  days: readonly DayBudget[];
  tasks: readonly ClearedTask[];
  /** `balanced` (courseHolds, R10) spreads tasks across the emptiest fitting days instead of filling day 1 first. */
  strategy?: ClearanceStrategy;
}): ClearancePlan {
  if (days.length === 0) return { placements: [], overflowMinutes: 0, lateTaskIds: [] };

  const free = new Map<IsoDate, number>(
    days.map((day) => [day.date, Math.max(0, day.capacityMinutes - day.committedMinutes)]),
  );

  const placements: ClearancePlacement[] = [];
  const lateTaskIds: string[] = [];
  let overflowMinutes = 0;

  const take = (date: IsoDate, minutes: number): void => {
    const room = free.get(date) ?? 0;
    if (minutes > room) overflowMinutes += minutes - room;
    free.set(date, room - minutes);
  };

  /** The day with the most room left; ties go to the earliest, as always. */
  const emptiestFrom = (pool: readonly DayBudget[]): DayBudget | undefined => {
    if (pool.length === 0) return undefined;
    return pool.reduce(
      (best, day) => ((free.get(day.date) ?? 0) > (free.get(best.date) ?? 0) ? day : best),
      pool[0]!,
    );
  };

  const emptiestDay = (): IsoDate => emptiestFrom(days)!.date;

  const pickFitting = (pool: readonly DayBudget[], minutes: number): DayBudget | undefined => {
    const fitting = pool.filter((day) => (free.get(day.date) ?? 0) >= minutes);
    if (fitting.length === 0) return undefined;
    return strategy === 'balanced' ? emptiestFrom(fitting) : fitting[0];
  };

  // Deadlines first, earliest deadline first: they have the fewest days to
  // choose from, so they choose before anything else takes the room.
  // Under `balanced`, larger tasks place before smaller ones within the same
  // deadline tier so they spread evenly without exceeding any day's capacity.
  // Pinned tasks are left untouched on their own day.
  const ordered = tasks
    .filter((task) => !task.pinned)
    .sort(
      (a, b) =>
        Number(b.hasDeadline) - Number(a.hasDeadline) ||
        (strategy === 'balanced' ? minutesOf(b) - minutesOf(a) : 0) ||
        a.dueDate.localeCompare(b.dueDate) ||
        a.id.localeCompare(b.id),
    );

  for (const task of ordered) {
    const minutes = minutesOf(task);
    const beforeDeadline = task.hasDeadline
      ? pickFitting(
          days.filter((day) => day.date < task.dueDate),
          minutes,
        )
      : undefined;
    const anyRoom = beforeDeadline ?? pickFitting(days, minutes);
    const date = anyRoom?.date ?? emptiestDay();

    if (task.hasDeadline && date > task.dueDate) lateTaskIds.push(task.id);
    take(date, minutes);
    placements.push({ taskId: task.id, date });
  }

  return { placements, overflowMinutes, lateTaskIds };
}
