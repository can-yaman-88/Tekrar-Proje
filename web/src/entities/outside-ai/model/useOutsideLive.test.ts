import { describe, expect, it } from 'vitest';
import { toLiveEvent } from './useOutsideLive';

describe('toLiveEvent', () => {
  it('reads a row as the server writes it, dropping families it does not know', () => {
    expect(
      toLiveEvent({
        id: 7,
        thread_id: 't1',
        message_id: 'm1',
        session_id: 's1',
        client: 'Claude',
        label: 'Plan önizlemesi',
        status: 'running',
        invalidate: ['tasks', 'nonsense'],
        canvas: 'quiz',
        tool: 'preview_plan',
        created_at: '2026-11-03T10:00:00Z',
      }),
    ).toEqual({
      id: 7,
      threadId: 't1',
      sessionId: 's1',
      messageId: 'm1',
      client: 'Claude',
      label: 'Plan önizlemesi',
      status: 'running',
      invalidate: ['tasks'],
      canvas: 'quiz',
      tool: 'preview_plan',
      createdAt: '2026-11-03T10:00:00Z',
    });
  });

  it('reads an older row without a tool', () => {
    expect(toLiveEvent({ id: 8, thread_id: 't1', label: 'Okudu', tool: '' })?.tool).toBeNull();
  });

  it('drops a row it cannot read', () => {
    expect(toLiveEvent({ id: 'x' })).toBeNull();
  });
});
