import type { AssistantCard } from '@contracts/assistant.contract';
import { describe, expect, it } from 'vitest';
import {
  canvasTarget,
  collapseLog,
  conversationLog,
  DEFAULT_LOG_FILTER,
  durationText,
  filterLog,
  groupLog,
  logToCsv,
  logToMarkdown,
  movesOn,
  type OutsideLogRow,
  pendingApprovals,
  readableDetail,
  sortLog,
  summarizeLog,
  toolInfo,
} from './outside-log';
import { toLogRow } from '../data/outside-log.repository';

// Noon UTC, so the local day is the same in every time zone a test may run in.
const TODAY = '2026-12-14';
const at = (day: string, hour = 12, minute = 0) =>
  `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;

let nextId = 1;
const row = (fields: Partial<OutsideLogRow>): OutsideLogRow => ({
  id: nextId++,
  threadId: 't1',
  messageId: null,
  connectionId: 'c1',
  client: 'Claude',
  label: 'Durum okundu',
  status: 'done',
  invalidate: [],
  canvas: null,
  callId: null,
  tool: null,
  sessionId: null,
  detail: null,
  cardCount: 0,
  durationMs: null,
  readAt: null,
  pinnedAt: null,
  createdAt: at(TODAY),
  ...fields,
});

describe('collapseLog', () => {
  it('takes a call’s running and finished rows as one entry', () => {
    const entries = collapseLog([
      row({ callId: 'a', status: 'running', tool: 'preview_plan', label: 'Plan önizlemesi', createdAt: at(TODAY, 12, 0) }),
      row({
        callId: 'a',
        status: 'done',
        tool: 'preview_plan',
        label: 'Plan önizlemesi',
        cardCount: 1,
        durationMs: 1840,
        detail: 'Bu hafta 6 görev.',
        invalidate: ['threads', 'tasks'],
        createdAt: at(TODAY, 12, 1),
      }),
    ]);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry!.status).toBe('done');
    expect(entry!.action).toBe('Plan önerdi');
    expect(entry!.kind).toBe('plan');
    expect(entry!.cardCount).toBe(1);
    expect(entry!.durationMs).toBe(1840);
    expect(entry!.changed).toBe(true);
    expect(entry!.startedAt).toBe(at(TODAY, 12, 0));
    expect(entry!.endedAt).toBe(at(TODAY, 12, 1));
    expect(entry!.rowIds).toHaveLength(2);
  });

  it('keeps a call running until its finished row arrives', () => {
    const [entry] = collapseLog([row({ callId: 'b', status: 'running', tool: 'get_state' })]);
    expect(entry!.status).toBe('running');
    expect(entry!.endedAt).toBeNull();
  });

  it('lets a failure outrank success', () => {
    const [entry] = collapseLog([
      row({ callId: 'c', status: 'done' }),
      row({ callId: 'c', status: 'failed', detail: 'Yetki yok' }),
    ]);
    expect(entry!.status).toBe('failed');
    expect(entry!.detail).toBe('Yetki yok');
  });

  it('keeps older lines without a call id one by one, newest first', () => {
    const entries = collapseLog([
      row({ createdAt: at(TODAY, 9) }),
      row({ createdAt: at(TODAY, 11) }),
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.startedAt).toBe(at(TODAY, 11));
    expect(entries[0]!.action).toBeNull();
    expect(entries[0]!.kind).toBe('read');
  });

  it('calls a read a read, and counts it read only when every row is', () => {
    const [entry] = collapseLog([
      row({ callId: 'd', tool: 'get_state', status: 'running', readAt: at(TODAY) }),
      row({ callId: 'd', tool: 'get_state', invalidate: ['threads'] }),
    ]);
    expect(entry!.changed).toBe(false);
    expect(entry!.read).toBe(false);
  });
});

describe('toolInfo', () => {
  it('knows the server’s tools and reads an unknown one as a change', () => {
    expect(toolInfo('get_state')).toEqual({ title: 'Durumuna baktı', kind: 'read' });
    expect(toolInfo('brand_new_tool')).toEqual({ title: 'brand new tool', kind: 'change' });
    expect(toolInfo(null)).toBeNull();
  });
});

describe('filterLog', () => {
  const entries = collapseLog([
    row({ callId: 'today-read', tool: 'get_state', client: 'Claude', createdAt: at(TODAY, 10) }),
    row({ callId: 'today-fail', tool: 'change_tasks', client: 'ChatGPT', status: 'failed', createdAt: at(TODAY, 11) }),
    row({ callId: 'yesterday', tool: 'preview_plan', client: 'Claude', detail: 'İstatistik planı', createdAt: at('2026-12-13') }),
    row({ callId: 'old', tool: 'create_quiz', client: 'Claude', createdAt: at('2026-11-01') }),
    row({ callId: 'old-pinned', tool: 'create_note', client: 'Claude', pinnedAt: at(TODAY), createdAt: at('2026-10-01') }),
  ]);
  const keys = (filter: Partial<typeof DEFAULT_LOG_FILTER>) =>
    filterLog(entries, { ...DEFAULT_LOG_FILTER, ...filter }, TODAY).map((entry) => entry.callId);

  it('keeps a day range, and pinned lines whatever the range', () => {
    expect(keys({ range: 'today' })).toEqual(['today-fail', 'today-read', 'old-pinned']);
    expect(keys({ range: 'yesterday' })).toEqual(['yesterday', 'old-pinned']);
    expect(keys({ range: 'week' })).toEqual(['today-fail', 'today-read', 'yesterday', 'old-pinned']);
    expect(keys({ range: 'all' })).toHaveLength(5);
  });

  it('filters by status, AI, kind, changes and text (Turkish letters too)', () => {
    expect(keys({ range: 'all', status: 'failed' })).toEqual(['today-fail']);
    expect(keys({ range: 'all', client: 'ChatGPT' })).toEqual(['today-fail']);
    expect(keys({ range: 'all', kind: 'create' })).toEqual(['old', 'old-pinned']);
    expect(keys({ range: 'all', onlyChanges: true })).not.toContain('today-read');
    expect(keys({ range: 'all', search: 'istatistik' })).toEqual(['yesterday']);
  });
});

describe('sortLog and groupLog', () => {
  const entries = collapseLog([
    row({ callId: 'a', sessionId: 's1', durationMs: 500, createdAt: at(TODAY, 9) }),
    row({ callId: 'b', sessionId: 's1', durationMs: 4000, createdAt: at(TODAY, 10) }),
    row({ callId: 'c', sessionId: 's2', durationMs: 100, createdAt: at('2026-12-13', 15) }),
    row({ callId: 'p', sessionId: 's2', pinnedAt: at(TODAY), createdAt: at('2026-12-01') }),
  ]);

  it('puts pinned first, then the chosen order', () => {
    expect(sortLog(entries, 'newest').map((e) => e.callId)).toEqual(['p', 'b', 'a', 'c']);
    expect(sortLog(entries, 'oldest').map((e) => e.callId)).toEqual(['p', 'c', 'a', 'b']);
    expect(sortLog(entries, 'longest').map((e) => e.callId)).toEqual(['p', 'b', 'a', 'c']);
  });

  it('groups by conversation of the AI, with when and how many', () => {
    const groups = groupLog(sortLog(entries, 'newest'), 'conversation', TODAY);
    expect(groups.map((g) => g.key)).toEqual(['pinned', 'session:s1', 'session:s2']);
    expect(groups[1]!.entries).toHaveLength(2);
    expect(groups[1]!.subtitle).toMatch(/^Bugün · .+ · 2 işlem$/);
    expect(groups[2]!.subtitle).toMatch(/^Dün · /);
  });

  it('tells the chats of one AI apart in the one record they share, and says where each begins', () => {
    const shared = collapseLog([
      row({ callId: 'x1', threadId: 'record', sessionId: 'chat-1', messageId: 'm1', createdAt: at(TODAY, 9) }),
      row({ callId: 'x2', threadId: 'record', sessionId: 'chat-1', messageId: 'm2', createdAt: at(TODAY, 10) }),
      row({ callId: 'x3', threadId: 'record', sessionId: 'chat-2', messageId: null, createdAt: at(TODAY, 11) }),
    ]);
    const groups = groupLog(sortLog(shared, 'newest'), 'conversation', TODAY);
    expect(groups.map((g) => [g.threadId, g.sessionId, g.messageId, g.entries.length])).toEqual([
      ['record', 'chat-2', null, 1],
      ['record', 'chat-1', 'm1', 2],
    ]);
  });

  it('groups by day or not at all', () => {
    expect(groupLog(sortLog(entries, 'newest'), 'day', TODAY).map((g) => g.title)).toEqual(['Sabitlenenler', 'Bugün', 'Dün']);
    expect(groupLog(sortLog(entries, 'newest'), 'none', TODAY).map((g) => g.entries.length)).toEqual([1, 3]);
  });
});

describe('summaries and text', () => {
  it('counts changes, failures and unread lines', () => {
    const entries = collapseLog([
      row({ callId: 'a', tool: 'get_state', readAt: at(TODAY) }),
      row({ callId: 'b', tool: 'change_tasks', status: 'failed' }),
    ]);
    expect(summarizeLog(entries)).toEqual({ total: 2, changes: 1, failed: 1, unread: 1 });
  });

  it('says how long a call took', () => {
    expect(durationText(null)).toBeNull();
    expect(durationText(640)).toBe('640 ms');
    expect(durationText(1840)).toBe('1,8 sn');
    expect(durationText(125_000)).toBe('2 dk 5 sn');
    expect(durationText(120_000)).toBe('2 dk');
  });

  it('turns a Markdown summary into plain text', () => {
    expect(readableDetail('## Plan\n\n**6 görev** eklendi: [Kb3f91a2c] ve `T1`\n\n\n\nBitti')).toBe(
      'Plan\n\n6 görev eklendi: Kb3f91a2c ve T1\n\nBitti',
    );
    expect(readableDetail('   ')).toBeNull();
  });

  it('exports CSV that Excel reads, and Markdown by day', () => {
    const entries = collapseLog([
      row({ callId: 'a', tool: 'preview_plan', label: 'Plan, "bu hafta"', detail: 'Altı görev', createdAt: at('2026-12-13') }),
      row({ callId: 'b', tool: 'get_state', createdAt: at(TODAY) }),
    ]);
    const csv = logToCsv(entries);
    expect(csv.startsWith('﻿Zaman,')).toBe(true);
    expect(csv).toContain('"Plan, ""bu hafta"""');
    const md = logToMarkdown(entries, TODAY);
    expect(md.indexOf('## Dün')).toBeLessThan(md.indexOf('## Bugün'));
    expect(md).toContain('Plan önerdi (Tamamlandı)');
    expect(md).toContain('  - Altı görev');
  });
});

describe('pendingApprovals', () => {
  const plan = (id: string, status: 'preview' | 'applied', expiresAt: string | null) =>
    ({ type: 'plan_diff', id, status, title: `Plan ${id}`, expiresAt }) as unknown as AssistantCard;
  const changes = { type: 'change_set', id: 'cs', status: 'proposed', label: 'Üç görevi taşı' } as unknown as AssistantCard;
  const telemetry = { type: 'telemetry', id: 'tl' } as unknown as AssistantCard;

  it('lists only cards still waiting, newest first, and marks expired previews', () => {
    const now = Date.parse(at(TODAY, 12));
    const items = pendingApprovals(
      [
        {
          messageId: 'm1',
          threadId: 't1',
          threadTitle: 'Claude sohbeti',
          client: 'Claude',
          createdAt: at('2026-12-12'),
          cards: [plan('p1', 'preview', at('2026-12-13')), plan('p2', 'applied', null), telemetry],
        },
        {
          messageId: 'm2',
          threadId: 't2',
          threadTitle: 'ChatGPT sohbeti',
          client: 'ChatGPT',
          createdAt: at(TODAY, 8),
          cards: [changes, plan('p3', 'preview', at('2026-12-20'))],
        },
      ],
      now,
    );
    expect(items.map((item) => item.key)).toEqual(['m2:cs', 'm2:p3', 'm1:p1']);
    expect(items.map((item) => item.kind)).toEqual(['changes', 'plan', 'plan']);
    expect(items.map((item) => item.expired)).toEqual([false, false, true]);
    expect(items[0]!.title).toBe('Üç görevi taşı');
  });
});

describe('toLogRow', () => {
  it('reads a row of the new and of the old shape, and drops what does not read', () => {
    expect(toLogRow({ id: 1, label: 'x', created_at: at(TODAY), thread_id: null, card_count: 2 })).toMatchObject({
      id: 1,
      threadId: null,
      cardCount: 2,
      callId: null,
      status: 'done',
      client: 'Dış yapay zekâ',
    });
    expect(toLogRow({ id: 'x', label: 'x', created_at: at(TODAY) })).toBeNull();
  });
});

describe('conversationLog', () => {
  it('reads one conversation as its steps in order, and says whether it is still working', () => {
    const entries = collapseLog([
      row({ callId: 'c3', threadId: 't9', tool: 'get_state', createdAt: at(TODAY, 12, 0) }),
      row({ callId: 'c4', threadId: 't9', tool: 'preview_plan', status: 'running', createdAt: at(TODAY, 12, 5) }),
      row({ callId: 'c5', threadId: 'other', tool: 'get_state', createdAt: at(TODAY, 12, 1) }),
    ]);
    const conversation = conversationLog(entries, 't9');
    expect(conversation.entries.map((entry) => entry.tool)).toEqual(['get_state', 'preview_plan']);
    expect(conversation.running).toBe(true);
    expect(conversation.startedAt).toBe(at(TODAY, 12, 0));
    expect(conversation.client).toBe('Claude');
  });

  it('follows one chat of an AI whose chats share a thread; a link without a chat shows them all', () => {
    const entries = collapseLog([
      row({ callId: 'd1', threadId: 'record', sessionId: 'chat-1', messageId: 'm1', createdAt: at(TODAY, 9) }),
      row({ callId: 'd2', threadId: 'record', sessionId: 'chat-2', messageId: 'm2', createdAt: at(TODAY, 10) }),
    ]);
    const one = conversationLog(entries, 'record', 'chat-2');
    expect(one.entries.map((entry) => entry.callId)).toEqual(['d2']);
    expect(one.messageId).toBe('m2');
    expect(conversationLog(entries, 'record').entries).toHaveLength(2);
  });

  it('moves a following tab on when the AI starts another chat in the same thread', () => {
    const here = { threadId: 'record', sessionId: 'chat-1' };
    expect(movesOn(here, { threadId: 'record', sessionId: 'chat-1' })).toBe(false);
    expect(movesOn(here, { threadId: 'record', sessionId: 'chat-2' })).toBe(true);
    expect(movesOn(here, { threadId: 'handoff', sessionId: 'chat-1' })).toBe(true);
    // A hand-off's link names only its thread: it stays with whoever opens it.
    expect(movesOn({ threadId: 'handoff', sessionId: null }, { threadId: 'handoff', sessionId: 'chat-3' })).toBe(false);
  });

  it('is empty, not missing, for a conversation the log does not hold yet', () => {
    const conversation = conversationLog([], 'tx');
    expect(conversation.entries).toEqual([]);
    expect(conversation.running).toBe(false);
    expect(conversation.startedAt).toBeNull();
  });
});

describe('canvasTarget', () => {
  it('points a quiz to its quiz page and a material or report to its document page', () => {
    expect(canvasTarget({ canvas: 'quiz', messageId: 'm1' })?.kind).toBe('quiz');
    expect(canvasTarget({ canvas: 'material', messageId: 'm1' })?.kind).toBe('document');
    expect(canvasTarget({ canvas: 'research_report', messageId: 'm1' })?.label).toBe('Raporu aç');
  });

  it('has nowhere to point without an answer or for a Feynman check', () => {
    expect(canvasTarget({ canvas: 'quiz', messageId: null })).toBeNull();
    expect(canvasTarget({ canvas: 'feynman_review', messageId: 'm1' })).toBeNull();
    expect(canvasTarget({ canvas: null, messageId: 'm1' })).toBeNull();
  });
});
