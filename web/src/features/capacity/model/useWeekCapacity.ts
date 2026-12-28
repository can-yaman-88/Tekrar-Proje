import { LOOKBACK_WEEKS, resolveCapacity } from '@domain/capacity';
import { scheduleBusyMinutesByWeekday } from '@domain/schedule';
import { useClassSchedule } from '@entities/class-session';
import { useMasTasks } from '@entities/mas';
import { useModuleOpen, useProfile } from '@entities/profile';
import { useCompletedSince } from '@entities/task';
import { useLooseStudySince, useSessionsSince } from '@entities/task-session';
import { addDays, localDateOf, useToday } from '@shared/lib/date';
import { useMemo } from 'react';

/**
 * What a week holds, worked out once for every screen: the very function the
 * Edge Functions run (`resolveCapacity`), on the same rows, and the hours the
 * timetable takes off each weekday in the seven days from today (only blocks
 * the student attends, on the dates they are valid).
 */
export function useWeekCapacity() {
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

  const week = useMemo(() => {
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
    return { today, capacity, masTasks, classMinutes: scheduleBusyMinutesByWeekday(schedule.data ?? [], [], today) };
  }, [finished.data, loose.data, mas.data, masOpen, profile.data, schedule.data, sessions.data, today]);

  const sources = [finished, sessions, loose, schedule, profile];
  return {
    week,
    overrides: profile.data?.capacityOverrides,
    /** The history, the timetable and the profile have all arrived. */
    isReady: sources.every((source) => source.data !== undefined),
    isPending: sources.some((source) => source.isPending),
  };
}
