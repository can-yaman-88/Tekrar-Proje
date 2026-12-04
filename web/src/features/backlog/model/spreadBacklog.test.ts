import type { Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import { groupByDate, planSpread } from './spreadBacklog';

const task = (id: string, dueDate: string, estimatedMinutes: number | null, status: Task['status'] = 'pending'): Task =>
  ({
    id,
    dueDate,
    estimatedMinutes,
    status,
    type: 'quiz',
    source: 'manual',
    parentTaskId: null,
  }) as Task;

// 2026-10-15 is a Thursday (ISO 4).
const today = '2026-10-15';
const capacity = { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 0 };

describe('biriken işleri dağıtma', () => {
  it('en eski işi en erken boş güne koyar, o günün mevcut işini düşerek', () => {
    const plan = planSpread({
      today,
      chosen: [task('b', '2026-10-08', 40), task('a', '2026-10-05', 30)],
      scheduled: [task('today-work', today, 45)],
      capacityByWeekday: capacity,
    });
    // Today has 15 minutes left: neither fits. Friday takes the oldest (a, 30),
    // and b (40) no longer fits beside it, so it goes to Saturday.
    expect(plan.placements).toEqual([
      { taskId: 'a', date: '2026-10-16' },
      { taskId: 'b', date: '2026-10-17' },
    ]);
    expect(plan.unplacedMinutes).toBe(0);
  });

  it('hiçbir güne sığmayanı zorla yerleştirmez, dakikasını söyler', () => {
    const plan = planSpread({
      today,
      chosen: [task('huge', '2026-10-01', 300)],
      scheduled: [],
      capacityByWeekday: capacity,
    });
    expect(plan.placements).toEqual([]);
    expect(plan.unplacedMinutes).toBe(300);
  });

  it('seçilen işin kendi eski gününü yük saymaz ve yazmaları günlere toplar', () => {
    const chosen = [task('x', '2026-10-10', 20), task('y', '2026-10-11', 20)];
    const plan = planSpread({ today, chosen, scheduled: chosen, capacityByWeekday: capacity });
    expect(groupByDate(plan)).toEqual(new Map([[today, ['x', 'y']]]));
  });

  it('sabitlenmiş (pinned) işleri dağıtmaz', () => {
    const pinnedTask = { ...task('pin', '2026-10-10', 20), pinned: true };
    const normalTask = { ...task('ok', '2026-10-11', 20), pinned: false };
    const plan = planSpread({ today, chosen: [pinnedTask, normalTask], scheduled: [], capacityByWeekday: capacity });
    expect(plan.placements.map((p) => p.taskId)).toEqual(['ok']);
  });
});
