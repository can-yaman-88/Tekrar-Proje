import {
  DAY_CAPACITY_SELECT,
  dateBudgets,
  type DayCapacityRow,
  toDayCapacityChanges,
} from '@domain/day-budgets';
import { BaseRepository } from '@shared/api/repository';

/**
 * A day's own study budget ("17–20 Aralık 60 dk"), kept in
 * public.day_capacity_changes (migration 20261214100000, bug report H6).
 * The newest standing row per day wins; rows of an undone report do not count.
 */
export class DayBudgetRepository extends BaseRepository {
  /** Days between `from` and `to` (inclusive) that have a budget of their own: date → minutes. */
  async list(from: string, to: string): Promise<Record<string, number>> {
    const rows = await this.execute(
      'day_capacity_changes.list',
      this.db
        .from('day_capacity_changes')
        .select(DAY_CAPACITY_SELECT)
        .eq('kind', 'budget')
        .gte('day', from)
        .lte('day', to)
        .order('created_at', { ascending: true }),
    );
    return dateBudgets(toDayCapacityChanges(rows as unknown as DayCapacityRow[]));
  }

  /** Gives `day` a budget of its own; null gives it back to its weekday's usual number. */
  async set(day: string, minutes: number | null): Promise<void> {
    await this.execute(
      'day_capacity_changes.set',
      this.db.from('day_capacity_changes').insert({ day, kind: 'budget', minutes }).select('day').single(),
    );
  }
}

export const dayBudgetRepository = new DayBudgetRepository();
