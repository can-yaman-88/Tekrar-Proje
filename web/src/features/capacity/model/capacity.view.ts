import {
  LOOKBACK_WEEKS,
  planningBudget,
  resolveCapacity,
  type CapacitySource,
  type WeekdayCapacity,
} from '@domain/capacity';
import { isScheduleBlockInRange } from '@domain/schedule';
import { sessionMinutes, useClassSchedule, WEEKDAY_LABEL, WEEKDAY_SHORT, WEEKDAYS, type Weekday } from '@entities/class-session';
import { useProfile } from '@entities/profile';
import { useMasTasks } from '@entities/mas';
import { useCompletedSince } from '@entities/task';
import { useLooseStudySince, useSessionsSince } from '@entities/task-session';
import { addDays, formatMinutes, formatShortDate, localDateOf, useToday } from '@shared/lib/date';
import { useMemo } from 'react';

export type CapacityMode = 'auto' | 'manual' | 'closed';

export interface CapacityRow {
  weekday: Weekday;
  label: string;
  shortLabel: string;
  minutes: number;
  budget: number;
  classMinutes: number;
  source: CapacitySource;
  sourceLabel: string;
  detail: string;
  override: number | null;
}

const SOURCE_LABEL: Record<CapacitySource, string> = {
  blocked: 'Kapalı',
  override: 'Senin sayın',
  learned: 'Öğrenildi',
  general: 'Genel tempon',
  default: 'Varsayılan 150 dk',
};

export const OVERRIDE_STEP = 15;
export const MIN_OVERRIDE = 15;
export const MAX_OVERRIDE = 600;

export function describeCapacityDay(day: WeekdayCapacity, weeks: number): string {
  switch (day.source) {
    case 'blocked':
      return 'Bu güne hiç iş konmaz; kapattığın günde duran işler başka günlere taşınır.';
    case 'override':
      return day.observedMinutes === null
        ? 'Planlar senin girdiğin sayıyı kullanır.'
        : `Planlar senin sayını kullanır; geçmişin ~${formatMinutes(day.observedMinutes)} diyor.`;
    case 'learned':
      if (day.activeDays === 0) return `Son ${day.observations} haftada bu gün hiç çalışmadın — kapatmak ister misin?`;
      return `Son ${day.observations} haftada ${day.activeDays} kez çalıştın · ağırlıklı ort. ${formatMinutes(day.observedMinutes ?? 0)}.`;
    case 'general':
      return `Bu gün için henüz yeterli ölçüm yok; genel temponla hesaplanıyor (son ${weeks} hafta).`;
    case 'default':
      return 'Henüz geçmiş yok; görev bitirdikçe ya da süre tuttukça senin ritmine göre şekillenecek.';
  }
}

export interface CapacityView {
  rows: CapacityRow[];
  budgetByWeekday: Record<number, number>;
  hasHistory: boolean;
  historyLine: string;
  weeklyBudgetLabel: string;
  measuredDays: number;
  weeks: number;
}

/** The budget every planner uses, per weekday, with provenance — the very function the Edge Functions run. */
export function useCapacityView(): CapacityView & { isLoading: boolean } {
  const today = useToday();
  const windowStart = useMemo(() => addDays(today, -LOOKBACK_WEEKS * 7), [today]);
  const finished = useCompletedSince(windowStart);
  const sessions = useSessionsSince(windowStart);
  const loose = useLooseStudySince(windowStart);
  const schedule = useClassSchedule();
  const profile = useProfile();
  const mas = useMasTasks();

  const view = useMemo<CapacityView>(() => {
    const capacity = resolveCapacity({
      today,
      // Finished MAS deep work counts as productive time, as in the planners.
      sideWork: (mas.data ?? []).flatMap((task) =>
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

    const weekEnd = addDays(today, 6);
    const classByWeekday = new Map<number, number>();
    for (const session of schedule.data ?? []) {
      if (!session.attend) continue;
      if (!isScheduleBlockInRange({ validFrom: session.validFrom, validUntil: session.validUntil }, today, weekEnd)) {
        continue;
      }
      classByWeekday.set(session.weekday, (classByWeekday.get(session.weekday) ?? 0) + sessionMinutes(session));
    }

    const rows: CapacityRow[] = WEEKDAYS.map((weekday) => {
      const day = capacity.days[weekday - 1] as WeekdayCapacity;
      const classMinutes = classByWeekday.get(weekday) ?? 0;
      const overrides = profile.data?.capacityOverrides ?? {};
      return {
        weekday,
        label: WEEKDAY_LABEL[weekday],
        shortLabel: WEEKDAY_SHORT[weekday],
        minutes: day.minutes,
        budget: planningBudget(day, classMinutes),
        classMinutes,
        source: day.source,
        sourceLabel: SOURCE_LABEL[day.source],
        detail: describeCapacityDay(day, LOOKBACK_WEEKS),
        override: overrides[weekday] ?? null,
      };
    });

    const weeklyBudget = rows.reduce((sum, row) => sum + row.budget, 0);
    const historyLine =
      capacity.historyStart === null
        ? 'Henüz bitirilmiş iş ya da tutulmuş süre yok; şimdilik varsayılan bütçe kullanılıyor.'
        : `İlk kaydın ${formatShortDate(capacity.historyStart)}; o günden beri ${capacity.activeDays} gün çalıştın` +
          (capacity.averageMinutes === null ? '.' : `, günlük ortalaman ${formatMinutes(capacity.averageMinutes)}.`);

    return {
      rows,
      budgetByWeekday: Object.fromEntries(rows.map((row) => [row.weekday, row.budget])) as Record<number, number>,
      hasHistory: capacity.learnedWeekdays.length > 0,
      historyLine,
      weeklyBudgetLabel: formatMinutes(weeklyBudget),
      measuredDays: capacity.measuredDays,
      weeks: LOOKBACK_WEEKS,
    };
  }, [finished.data, loose.data, mas.data, profile.data, schedule.data, sessions.data, today]);

  return {
    ...view,
    isLoading: finished.isPending || sessions.isPending || loose.isPending || schedule.isPending || profile.isPending,
  };
}
