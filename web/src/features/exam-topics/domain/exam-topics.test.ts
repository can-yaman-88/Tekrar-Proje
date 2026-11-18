import { describe, expect, it } from 'vitest';
import { groupByWeek, toggleAll, weeksLabel, type ExamTopicOption } from './exam-topics';

const topic = (id: string, weekNumber: number | null, inStudyCycle = true): ExamTopicOption => ({
  id,
  title: `Konu ${id}`,
  weekNumber,
  inStudyCycle,
});

describe('groupByWeek', () => {
  it('konuları haftalarına toplar, haftasızları sona koyar', () => {
    const groups = groupByWeek([topic('a', null), topic('b', 1), topic('c', 2), topic('d', 1)]);
    expect(groups.map((group) => [group.label, group.topics.map((t) => t.id)])).toEqual([
      ['1. hafta', ['b', 'd']],
      ['2. hafta', ['c']],
      ['Haftası belirsiz', ['a']],
    ]);
  });
});

describe('toggleAll', () => {
  it('eksik varsa hepsini seçer, hepsi seçiliyse hepsini bırakır', () => {
    const some = toggleAll(new Set(['a']), ['a', 'b']);
    expect([...some].sort()).toEqual(['a', 'b']);
    expect([...toggleAll(some, ['a', 'b'])]).toEqual([]);
  });

  it('başka haftanın seçimine dokunmaz', () => {
    expect([...toggleAll(new Set(['x']), ['a'])].sort()).toEqual(['a', 'x']);
  });
});

describe('weeksLabel', () => {
  it('ardışık haftaları aralık olarak yazar', () => {
    expect(weeksLabel([1, 2, 3, 5, 5, null])).toBe('1–3, 5. hafta');
    expect(weeksLabel([4])).toBe('4. hafta');
    expect(weeksLabel([null])).toBeNull();
  });
});
