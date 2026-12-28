import { LOOKBACK_WEEKS, planningBudget, resolveCapacity, sideWorkReservations, type WeekdayCapacity } from '@domain/capacity';
import { sessionMinutes, useClassSchedule, WEEKDAYS } from '@entities/class-session';
import { useMasTasks } from '@entities/mas';
import { useModuleOpen, useProfile } from '@entities/profile';
import { useCompletedSince } from '@entities/task';
import { useLooseStudySince, useSessionsSince } from '@entities/task-session';
import { addDays, localDateOf, useToday } from '@shared/lib/date';
import { useMemo } from 'react';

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
  const today = useToday();
  const windowStart = useMemo(() => addDays(today, -LOOKBACK_WEEKS * 7), [today]);
  const finished = useCompletedSince(windowStart);
  const sessions = useSessionsSince(windowStart);
  const loose = useLooseStudySince(windowStart);
  const schedule = useClassSchedule();
  const profile = useProfile();
  const mas = useMasTasks();
  // Projeler turned off: old project tasks take nothing off the study days (mas-load.ts on the server).
  const masOpen = useModuleOpen('mas');

  const { budgetByWeekday, minutesByWeekday, reservedByDate } = useMemo(() => {
    const masTasks = masOpen ? (mas.data ?? []) : [];
    const capacity = resolveCapacity({
      today,
      // Finished MAS deep work was productive time too (read-only).
      sideWork: masTasks.flatMap((task) =>
        task.status === 'done' && task.consumesCapacity && task.completedAt
          ? [{ finishedOn: localDateOf(task.completedAt), minutes: task.estimatedMinutes }]
          : [],
      ),
      finished: (finished.data ?? []).map((task) => ({
        taskId: task.id,
        parentTaskId: task.parentTaskId,
        finishedOn: localDateOf(task.completedAt),
        estimatedMinutes: task.estimatedMinutes,
      })),
      timed: (sessions.data ?? []).flatMap((session) =>
        session.minutes === null
          ? []
          : [{ taskId: session.taskId, startedOn: localDateOf(session.startedAt), minutes: session.minutes }],
      ),
      looseStudy: (loose.data ?? []).map((session) => ({
        startedOn: localDateOf(session.startedAt),
        minutes: session.minutes,
      })),
      blockedWeekdays: profile.data?.blockedWeekdays ?? [],
      overrides: profile.data?.capacityOverrides ?? {},
    });

    // Labs included: they still fill the day.
    const classByWeekday = new Map<number, number>();
    for (const session of schedule.data ?? []) {
      classByWeekday.set(session.weekday, (classByWeekday.get(session.weekday) ?? 0) + sessionMinutes(session));
    }

    const days = WEEKDAYS.map((weekday) => [weekday, capacity.days[weekday - 1] as WeekdayCapacity] as const);
    return {
      budgetByWeekday: Object.fromEntries(
        days.map(([weekday, day]) => [weekday, planningBudget(day, classByWeekday.get(weekday) ?? 0)]),
      ) as Record<number, number>,
      minutesByWeekday: Object.fromEntries(days.map(([weekday, day]) => [weekday, day.minutes])) as Record<number, number>,
      reservedByDate: sideWorkReservations(masTasks, today, addDays(today, RESERVATION_DAYS)),
    };
  }, [finished.data, loose.data, mas.data, masOpen, profile.data, schedule.data, sessions.data, today]);

  return {
    budgetByWeekday,
    minutesByWeekday,
    reservedByDate,
    isReady:
      finished.data !== undefined &&
      sessions.data !== undefined &&
      loose.data !== undefined &&
      schedule.data !== undefined &&
      profile.data !== undefined,
  };
}
