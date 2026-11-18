import { describeStudyCycleChange } from '../describe';

describe('describeStudyCycleChange', () => {
  it('says what was removed and what stayed when topics go out', () => {
    expect(describeStudyCycleChange({ topics: 2, tasksRemoved: 3, tasksKept: 1 }, false)).toBe(
      '2 konu döngü dışı bırakıldı. 3 plan görevi kaldırıldı. ' +
        '1 görev duruyor: kendin eklediğin ya da başladığın işler silinmez.',
    );
  });

  it('stays short when nothing was on the board', () => {
    expect(describeStudyCycleChange({ topics: 1, tasksRemoved: 0, tasksKept: 0 }, false)).toBe(
      'Konu döngü dışı bırakıldı.',
    );
  });

  it('tells the planner will count a topic brought back', () => {
    expect(describeStudyCycleChange({ topics: 1, tasksRemoved: 0, tasksKept: 0 }, true)).toBe(
      'Konu yeniden çalışma döngüsünde; haftalık plan ve tekrarlar onu da hesaba katar.',
    );
  });
});
