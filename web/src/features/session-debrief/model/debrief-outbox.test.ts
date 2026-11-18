import { beforeEach, describe, expect, it } from 'vitest';
import { keepAfterFailure, type OutboxEntry, outboxFor, useDebriefOutbox } from './debrief-outbox.store';

const entry = (id: string, userId: string): OutboxEntry => ({
  userId,
  queuedAt: '2026-10-22T19:00:00Z',
  input: {
    id,
    taskId: 'task-1',
    on: '2026-10-22',
    reason: 'unfinished',
    estimate: 30,
    actual: 20,
    cause: 'procedure',
    body: 'Verimde sıcaklıkları Kelvin yerine Celsius aldım',
    question: null,
    toBook: true,
    mistakeId: `m-${id}`,
  },
  display: { taskTitle: 'Carnot · 10 soru', topicId: 'topic-1', topicTitle: 'Carnot çevrimi', courseLabel: 'TERM201' },
});

describe('debrief outbox', () => {
  beforeEach(() => useDebriefOutbox.getState().clear());

  it('aynı not iki kez girmez; onaylanan çıkar', () => {
    const { add, remove } = useDebriefOutbox.getState();
    add(entry('a', 'u1'));
    add(entry('a', 'u1'));
    add(entry('b', 'u1'));
    expect(useDebriefOutbox.getState().entries.map((item) => item.input.id)).toEqual(['a', 'b']);
    remove('a');
    expect(useDebriefOutbox.getState().entries.map((item) => item.input.id)).toEqual(['b']);
  });

  it('yalnızca o hesabın notları yeniden gönderilir', () => {
    const { add } = useDebriefOutbox.getState();
    add(entry('a', 'u1'));
    add(entry('b', 'u2'));
    expect(outboxFor(useDebriefOutbox.getState().entries, 'u1').map((item) => item.input.id)).toEqual(['a']);
    expect(outboxFor(useDebriefOutbox.getState().entries, null)).toEqual([]);
  });

  it('bağlantı ya da sunucu hatasında not bekler; reddedilen not bırakılır', () => {
    expect(keepAfterFailure('network')).toBe(true);
    expect(keepAfterFailure('server')).toBe(true);
    expect(keepAfterFailure('unauthorized')).toBe(true);
    expect(keepAfterFailure('not_found')).toBe(false);
    expect(keepAfterFailure('validation')).toBe(false);
  });

  it('çıkışta temizlenir', () => {
    useDebriefOutbox.getState().add(entry('a', 'u1'));
    useDebriefOutbox.getState().clear();
    expect(useDebriefOutbox.getState().entries).toEqual([]);
  });
});
