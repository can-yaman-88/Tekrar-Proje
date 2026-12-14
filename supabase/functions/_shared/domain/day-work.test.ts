import { assertEquals } from 'jsr:@std/assert@1';
import { plannedMinutesByDay, workByDay, workDayOf, type DayWorkTask } from './day-work.ts';

const istanbul = (timestamp: string): string => new Date(new Date(timestamp).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
let n = 0;
const task = (over: Partial<DayWorkTask> = {}): DayWorkTask => ({
  id: `t${++n}`,
  dueDate: '2026-12-16',
  status: 'pending',
  completedAt: null,
  estimatedMinutes: 30,
  parentTaskId: null,
  ...over,
});

Deno.test('erken biten iş bittiği yerel günde sayılır, son tarihinde değil (H3)', () => {
  const early = task({ status: 'completed', completedAt: '2026-12-13T18:30:00Z', estimatedMinutes: 45 });
  const open = task({ estimatedMinutes: 60 });
  const planned = plannedMinutesByDay([early, open], istanbul);
  assertEquals(planned.get('2026-12-13'), 45);
  // 16 Ara'nın yükü yalnız açık iş.
  assertEquals(planned.get('2026-12-16'), 60);
});

Deno.test('gece yarısına yakın bitiş öğrencinin saat diliminde sayılır', () => {
  // 23:30 İstanbul = 20:30 UTC, aynı gün; 00:30 İstanbul = 21:30 UTC önceki gün.
  assertEquals(workDayOf(task({ status: 'completed', completedAt: '2026-12-13T20:30:00Z' }), istanbul), '2026-12-13');
  assertEquals(workDayOf(task({ status: 'completed', completedAt: '2026-12-13T21:30:00Z' }), istanbul), '2026-12-14');
});

Deno.test('ertelenen ve atlanan iş hiçbir günde sayılmaz; tarihsiz bitmiş iş son tarihinde sayılır', () => {
  assertEquals(workDayOf(task({ status: 'rescheduled' }), istanbul), null);
  assertEquals(workDayOf(task({ status: 'skipped' }), istanbul), null);
  assertEquals(workDayOf(task({ status: 'completed', completedAt: null }), istanbul), '2026-12-16');
  assertEquals(workDayOf(task({ status: 'failed', completedAt: '2026-12-14T09:00:00Z' }), istanbul), '2026-12-14');
});

Deno.test('kap görev saymaz, adımları sayar; bitmiş ve açık ayrı tutulur', () => {
  const parent = task({ estimatedMinutes: 90 });
  const done = task({ parentTaskId: parent.id, status: 'completed', completedAt: '2026-12-16T08:00:00Z', estimatedMinutes: 25 });
  const open = task({ parentTaskId: parent.id, estimatedMinutes: null });
  assertEquals(workByDay([parent, done, open], istanbul).get('2026-12-16'), { planned: 25, done: 25 });
  assertEquals(workByDay([parent, done, open], istanbul, 30).get('2026-12-16'), { planned: 55, done: 25 });
});
