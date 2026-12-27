import type { Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import { canPostpone, idsToMove } from './usePostponeTask';

const TODAY = '2027-01-20';
const task = (id: string, over: Partial<Task> = {}) =>
  ({ id, type: 'concept_note', source: 'manual', status: 'pending', dueDate: TODAY, parentTaskId: null, pinned: false, ...over }) as Task;

describe('yarına bırak', () => {
  it('ödevi, sınav öncesi karışık seti, sabitlenen ve biten görevi taşımaz', () => {
    expect(canPostpone(task('a'))).toBe(true);
    expect(canPostpone(task('a', { source: 'homework' }))).toBe(false);
    expect(canPostpone(task('a', { type: 'mock_exam' }))).toBe(false);
    expect(canPostpone(task('a', { pinned: true }))).toBe(false);
    expect(canPostpone(task('a', { status: 'completed' }))).toBe(false);
  });

  it('günü gelmiş açık adımlar görevle birlikte gider, ileridekiler yerinde kalır', () => {
    const board = [
      task('p'),
      task('acik', { parentTaskId: 'p' }),
      task('biten', { parentTaskId: 'p', status: 'completed' }),
      task('ileri', { parentTaskId: 'p', dueDate: '2027-01-22' }),
      task('baska', { parentTaskId: 'x' }),
    ];
    expect(idsToMove(board[0]!, board, TODAY)).toEqual(['p', 'acik']);
  });
});
