import { LOOKBACK_WEEKS, planningBudget, type CapacitySource, type WeekdayCapacity } from '@domain/capacity';
import { WEEKDAY_LABEL, WEEKDAY_SHORT, WEEKDAYS, type Weekday } from '@entities/class-session';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { useMemo } from 'react';
import { useWeekCapacity } from './useWeekCapacity';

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
  const { week, overrides, isPending } = useWeekCapacity();

  const view = useMemo<CapacityView>(() => {
    const { capacity } = week;
    const rows: CapacityRow[] = WEEKDAYS.map((weekday) => {
      const day = capacity.days[weekday - 1] as WeekdayCapacity;
      const classMinutes = week.classMinutes[weekday] ?? 0;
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
        override: overrides?.[weekday] ?? null,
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
  }, [overrides, week]);

  return { ...view, isLoading: isPending };
}
