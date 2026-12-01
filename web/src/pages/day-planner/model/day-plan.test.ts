import type { MasTask } from '@entities/mas';
import { describe, expect, it } from 'vitest';
import { dayFromSearch, dayView, weekStrip } from './day-plan';

const task = (id: string, overrides: Partial<MasTask> = {}): MasTask => ({
  id,
  projectId: null,
  title: id,
  note: null,
  scheduledDate: '2026-11-20',
  dueDate: null,
  estimatedMinutes: 30,
  consumesCapacity: false,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  createdAt: `2026-11-19T10:00:0${id.length}Z`,
  ...overrides,
});

describe('Günüm', () => {
  const tasks = [
    task('a', { startTime: '09:00' }),
    task('bb', { priority: 3 }),
    task('ccc', { startTime: '06:00', estimatedMinutes: 60 }),
    task('late', { scheduledDate: '2026-11-18' }),
    task('inbox', { scheduledDate: null }),
    task('pool', { scheduledDate: null, projectId: 'p1' }),
    task('done', { status: 'done', completedAt: '2026-11-20T08:00:00Z' }),
  ];

  it('shows the day by time, then priority, and finds the late work and the inbox', () => {
    const view = dayView(tasks, '2026-11-20', '2026-11-20');
    expect(view.tasks.map((one) => one.id)).toEqual(['ccc', 'a', 'bb', 'done']);
    expect(view.timed.map((one) => one.id)).toEqual(['ccc', 'a']);
    expect(view.overdue.map((one) => one.id)).toEqual(['late']);
    expect(view.inbox.map((one) => one.id)).toEqual(['inbox']);
    // The timeline opens earlier for a task at six.
    expect(view.hours).toEqual({ from: 6, to: 23 });
    expect(view.load).toMatchObject({ count: 4, done: 1 });
  });

  it('shows late work on today only', () => {
    expect(dayView(tasks, '2026-11-21', '2026-11-20').overdue).toEqual([]);
  });

  it('lays out the week around the day', () => {
    const strip = weekStrip(tasks, '2026-11-20', '2026-11-20', new Set(['2026-11-18']));
    expect(strip.map((one) => one.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
    expect(strip[4]).toMatchObject({ isToday: true, isSelected: true, load: { count: 4 } });
    expect(strip[2]!.closed).toBe(true);
  });

  it('reads the day from the address, or falls back to today', () => {
    expect(dayFromSearch('2026-12-01', '2026-11-20')).toBe('2026-12-01');
    expect(dayFromSearch('yarın', '2026-11-20')).toBe('2026-11-20');
    expect(dayFromSearch(null, '2026-11-20')).toBe('2026-11-20');
  });
});
