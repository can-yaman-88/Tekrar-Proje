import { assertEquals } from 'jsr:@std/assert@1';
import { type DayCapacityChange, dateBudgets, toDayCapacityChanges, waivedDays } from './day-budgets.ts';

const row = (day: string, kind: 'budget' | 'unwaive', minutes: number | null, createdAt: string, standing = true): DayCapacityChange => ({
  day,
  kind,
  minutes,
  createdAt,
  standing,
});

Deno.test('the newest standing budget for a day wins; null gives the day back (H6)', () => {
  const budgets = dateBudgets([
    row('2026-12-17', 'budget', 60, '2026-12-14T10:00:00Z'),
    row('2026-12-18', 'budget', 60, '2026-12-14T10:00:00Z'),
    row('2026-12-18', 'budget', 90, '2026-12-14T11:00:00Z'),
    row('2026-12-19', 'budget', 60, '2026-12-14T10:00:00Z'),
    row('2026-12-19', 'budget', null, '2026-12-14T12:00:00Z'),
    // An undone report's row does not count.
    row('2026-12-20', 'budget', 60, '2026-12-14T10:00:00Z'),
    row('2026-12-20', 'budget', 300, '2026-12-14T12:00:00Z', false),
    row('2026-12-21', 'budget', 0, '2026-12-14T10:00:00Z'),
  ]);
  assertEquals(budgets, { '2026-12-17': 60, '2026-12-18': 90, '2026-12-20': 60, '2026-12-21': 0 });
});

Deno.test('a waiver can be taken back, and a newer waiver lifts the limit again (H6)', () => {
  const waivers = [{ from: '2026-12-14', until: '2026-12-16', createdAt: '2026-12-13T09:00:00Z' }];
  const taken = [row('2026-12-15', 'unwaive', null, '2026-12-14T18:00:00Z'), row('2026-12-16', 'unwaive', null, '2026-12-14T18:00:00Z')];
  assertEquals([...waivedDays(waivers, taken)].sort(), ['2026-12-14']);
  assertEquals([...waivedDays(waivers, taken, '2026-12-15')], []);
  const again = [...waivers, { from: '2026-12-16', until: '2026-12-16', createdAt: '2026-12-14T19:00:00Z' }];
  assertEquals([...waivedDays(again, taken)].sort(), ['2026-12-14', '2026-12-16']);
});

Deno.test('rows read back from the table count only while their report stands', () => {
  const changes = toDayCapacityChanges([
    { day: '2026-12-17', kind: 'budget', minutes: 60, created_at: 'a', daily_log: null },
    { day: '2026-12-18', kind: 'budget', minutes: 60, created_at: 'a', daily_log: { status: 'succeeded', reverted_at: null } },
    { day: '2026-12-19', kind: 'budget', minutes: 60, created_at: 'a', daily_log: { status: 'succeeded', reverted_at: 'x' } },
    { day: '2026-12-20', kind: 'other', minutes: 60, created_at: 'a', daily_log: null },
  ]);
  assertEquals(changes.map((change) => [change.day, change.standing]), [['2026-12-17', true], ['2026-12-18', true], ['2026-12-19', false]]);
});
