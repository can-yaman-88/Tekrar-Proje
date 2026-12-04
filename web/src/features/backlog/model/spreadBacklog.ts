import type { IsoDate } from '@contracts/enums.contract';
import { rescheduleBacklog, type BacklogPlan } from '@domain/backlog';
import type { DayBudget } from '@domain/workload';
import { isOpen, workMinutes, type Task } from '@entities/task';
import { addDays, isoWeekday } from '@shared/lib/date';

/** How many days ahead the pile may be spread over. */
export const SPREAD_DAYS = 7;

/**
 * Where each piece of old work goes: the oldest first, onto the earliest of
 * the next seven days that still has room for it once the work already due
 * that day is counted. What fits nowhere stays where it is and is reported.
 */
export function planSpread({
  today,
  chosen,
  scheduled,
  capacityByWeekday,
}: {
  today: IsoDate;
  chosen: readonly Task[];
  /** Everything due in the window, to know what each day already holds. */
  scheduled: readonly Task[];
  capacityByWeekday: Readonly<Record<number, number>>;
}): BacklogPlan {
  const chosenIds = new Set(chosen.map((task) => task.id));
  const days: DayBudget[] = Array.from({ length: SPREAD_DAYS }, (_, index) => {
    const date = addDays(today, index);
    return {
      date,
      capacityMinutes: capacityByWeekday[isoWeekday(date)] ?? 0,
      committedMinutes: workMinutes(
        scheduled.filter((task) => task.dueDate === date && isOpen(task) && !chosenIds.has(task.id)),
      ),
    };
  });

  return rescheduleBacklog({
    days,
    tasks: chosen.map((task) => ({
      id: task.id,
      dueDate: task.dueDate,
      estimatedMinutes: task.estimatedMinutes ?? 0,
      pinned: task.pinned,
    })),
  });
}

/** One write per day rather than per task. */
export function groupByDate(plan: BacklogPlan): Map<IsoDate, string[]> {
  const byDate = new Map<IsoDate, string[]>();
  for (const placement of plan.placements) {
    byDate.set(placement.date, [...(byDate.get(placement.date) ?? []), placement.taskId]);
  }
  return byDate;
}
