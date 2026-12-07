import { WEEKDAY_LABEL, WEEKDAYS, isWeekday, sessionMinutes, type ClassSession, type Weekday } from '@entities/class-session';
import { formatMinutes } from '@shared/lib/date';
import { useMemo } from 'react';

export interface ScheduleDay {
  weekday: Weekday;
  label: string;
  sessions: ClassSession[];
  totalLabel: string | null;
}

/** The timetable grouped day by day, with per-day attending totals. */
export function useScheduleDays(sessions: readonly ClassSession[] | undefined) {
  return useMemo<ScheduleDay[]>(
    () =>
      WEEKDAYS.map((weekday) => {
        const daySessions = (sessions ?? []).filter((session) => session.weekday === weekday);
        const total = daySessions
          .filter((session) => session.attend)
          .reduce((sum, session) => sum + sessionMinutes(session), 0);
        return {
          weekday,
          label: WEEKDAY_LABEL[weekday],
          sessions: daySessions,
          totalLabel: total > 0 ? formatMinutes(total) : null,
        };
      }),
    [sessions],
  );
}

export { isWeekday };
