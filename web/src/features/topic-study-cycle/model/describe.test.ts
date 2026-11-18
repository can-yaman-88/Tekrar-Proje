import { describe, expect, it } from 'vitest';
import { describeStudyCycleChange } from './describe';

describe('describeStudyCycleChange', () => {
  it('döngüye alınan ve çıkarılan konuları açıklar', () => {
    expect(describeStudyCycleChange({ topics: 1, tasksRemoved: 0, tasksKept: 0 }, true)).toBe(
      'Konu yeniden çalışma döngüsünde; haftalık plan ve tekrarlar onu da hesaba katar.',
    );
    expect(describeStudyCycleChange({ topics: 2, tasksRemoved: 3, tasksKept: 1 }, false)).toBe(
      '2 konu döngü dışı bırakıldı. 3 plan görevi kaldırıldı. 1 görev duruyor: kendin eklediğin ya da başladığın işler silinmez.',
    );
  });
});
