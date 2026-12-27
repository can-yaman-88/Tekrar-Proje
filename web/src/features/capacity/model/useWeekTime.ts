import { type Weekday, WEEKDAYS } from '@entities/class-session';
import { useProfile, useSetBlockedWeekdays, useSetCapacityOverrides } from '@entities/profile';
import { useState } from 'react';
import { MAX_OVERRIDE, useCapacityView } from './capacity.view';

export const WEEK_TIME_STEP = 30;

export type WeekTime = Readonly<Record<Weekday, number>>;

/** What a week of minutes means to the planner: a day with none is closed, the rest are the student's own number. */
export function weekTimeSettings(time: WeekTime): { overrides: Record<number, number>; blocked: number[] } {
  return {
    overrides: Object.fromEntries(WEEKDAYS.filter((day) => time[day] > 0).map((day) => [day, time[day]])),
    blocked: WEEKDAYS.filter((day) => time[day] === 0),
  };
}

/** "Haftada ne kadar vaktin var": the seven days as one answer, saved together. */
export function useWeekTime() {
  const view = useCapacityView();
  const profile = useProfile();
  const setBlocked = useSetBlockedWeekdays();
  const setOverrides = useSetCapacityOverrides();
  const [edits, setEdits] = useState<Partial<Record<Weekday, number>>>({});

  const time = Object.fromEntries(
    view.rows.map((row) => [row.weekday, edits[row.weekday] ?? (row.source === 'blocked' ? 0 : row.minutes)]),
  ) as Record<Weekday, number>;
  const set = (weekday: Weekday, minutes: number) =>
    setEdits((current) => ({ ...current, [weekday]: Math.min(MAX_OVERRIDE, Math.max(0, minutes)) }));

  return {
    isLoading: view.isLoading || profile.isPending,
    isSaving: setBlocked.isPending || setOverrides.isPending,
    time,
    total: WEEKDAYS.reduce((sum, day) => sum + time[day], 0),
    onLess: (weekday: Weekday) => set(weekday, Math.ceil(time[weekday] / WEEK_TIME_STEP) * WEEK_TIME_STEP - WEEK_TIME_STEP),
    onMore: (weekday: Weekday) => set(weekday, Math.floor(time[weekday] / WEEK_TIME_STEP) * WEEK_TIME_STEP + WEEK_TIME_STEP),
    onAll: (minutes: number) => setEdits(Object.fromEntries(WEEKDAYS.map((day) => [day, minutes]))),
    /** Writes the week; untouched, the app keeps learning it from what the student does. */
    save: async () => {
      if (Object.keys(edits).length === 0) return;
      const { overrides, blocked } = weekTimeSettings(time);
      await setBlocked.mutateAsync(blocked);
      await setOverrides.mutateAsync(overrides);
      setEdits({});
    },
  };
}

export type WeekTimeController = ReturnType<typeof useWeekTime>;
