import { planningBudget, sideWorkReservations, type WeekdayCapacity } from '@domain/capacity';
import { WEEKDAYS } from '@entities/class-session';
import { addDays } from '@shared/lib/date';
import { useMemo } from 'react';
import { useWeekCapacity } from './useWeekCapacity';

/** How far ahead MAS deep work is taken off the study budget: the planners' horizon. */
const RESERVATION_DAYS = 30;

export interface CapacityBudget {
  /** ISO weekday → minutes a planner may fill that day, class hours already taken off. */
  budgetByWeekday: Record<number, number>;
  /** ISO weekday → the day's own budget before class hours (0 for a closed day). */
  minutesByWeekday: Record<number, number>;
  /**
   * MAS deep work (side projects that take study time) per day, from today
   * on: it comes off that day's budget wherever study work is placed.
   */
  reservedByDate: Record<string, number>;
  /** False until the history, the timetable and the profile have all arrived. */
  isReady: boolean;
}

/**
 * The per-day budget every planner uses — the very function the Edge
 * Functions run (`resolveCapacity`), on the same rows, so a homework's share
 * here and the weekly plan can never disagree about what a day can hold.
 */
export function useCapacityBudget(): CapacityBudget {
  const { week, isReady } = useWeekCapacity();

  const budgets = useMemo(() => {
    const { today, capacity, masTasks, classMinutes } = week;
    const days = WEEKDAYS.map((weekday) => [weekday, capacity.days[weekday - 1] as WeekdayCapacity] as const);
    return {
      budgetByWeekday: Object.fromEntries(
        days.map(([weekday, day]) => [weekday, planningBudget(day, classMinutes[weekday] ?? 0)]),
      ) as Record<number, number>,
      minutesByWeekday: Object.fromEntries(days.map(([weekday, day]) => [weekday, day.minutes])) as Record<number, number>,
      reservedByDate: sideWorkReservations(masTasks, today, addDays(today, RESERVATION_DAYS)),
    };
  }, [week]);

  return { ...budgets, isReady };
}
