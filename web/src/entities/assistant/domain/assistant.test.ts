import { describe, expect, it } from 'vitest';
import type { AssistantCard, AssistantInvalidation, ToolTraceEntry } from '@contracts/assistant.contract';
import {
  type AnswerWatch,
  answerTimeline,
  type AssistantMessage,
  type AssistantThread,
  cleanFolderName,
  DEFAULT_THREAD_TITLE,
  finishedSince,
  markStalled,
  provisionalTitle,
  STALLED_AFTER_MS,
  STALLED_ANSWER_ERROR,
  type TurnInFlight,
  withTurnsInFlight,
} from './assistant';

const answer = (updatedAt: string, status: AssistantMessage['status'] = 'running'): AssistantMessage => ({
  id: 'a1',
  threadId: 't1',
  parentId: 'q1',
  role: 'assistant',
  status,
  content: '',
  intent: 'chat',
  contextRefs: [],
  capabilities: null,
  trace: [
    {
      id: 's1-1',
      tool: 'model',
      status: 'running',
      label: 'Model düşünüyor (adım 1)',
      detail: null,
      tone: 'info',
      refs: [],
      startedAt: '2026-10-16T10:00:00.000Z',
      ms: 40_000,
      cards: [],
    },
  ],
  citations: [],
  cards: [],
  canvas: null,
  usage: null,
  error: null,
  createdAt: '2026-10-16T10:00:00.000Z',
  updatedAt,
});

describe('markStalled', () => {
  it('keeps an answer running while its row keeps moving, however long it thinks', () => {
    const watch: AnswerWatch = new Map();
    const start = 1_000_000;
    for (let tick = 0; tick <= 60; tick++) {
      const [message] = markStalled([answer(`2026-10-16T10:00:${String(tick % 60).padStart(2, '0')}.000Z`)], watch, start + tick * 5_000);
      expect(message?.status).toBe('running');
    }
  });

  it('calls a row that stopped moving abandoned, by the app’s own clock', () => {
    const watch: AnswerWatch = new Map();
    const row = answer('2026-10-16T10:00:05.000Z');
    expect(markStalled([row], watch, 0)[0]?.status).toBe('running');
    expect(markStalled([row], watch, STALLED_AFTER_MS - 1)[0]?.status).toBe('running');

    const [stalled] = markStalled([row], watch, STALLED_AFTER_MS);
    expect(stalled?.status).toBe('failed');
    expect(stalled?.error).toBe(STALLED_ANSWER_ERROR);
    expect(stalled?.trace[0]?.status).toBe('failed');
  });

  it('is not fooled by a device clock that is far off: only changes between reads count', () => {
    const watch: AnswerWatch = new Map();
    // The row was written "hours ago" by this device's wrong clock, but it is new to us.
    const [message] = markStalled([answer('2020-01-01T00:00:00.000Z')], watch, Date.parse('2026-10-16T12:00:00Z'));
    expect(message?.status).toBe('running');
  });

  it('leaves finished answers alone and forgets them', () => {
    const watch: AnswerWatch = new Map();
    markStalled([answer('2026-10-16T10:00:05.000Z')], watch, 0);
    const [done] = markStalled([answer('2026-10-16T10:00:05.000Z', 'complete')], watch, STALLED_AFTER_MS * 2);
    expect(done?.status).toBe('complete');
    expect(watch.size).toBe(0);
  });
});

describe('answerTimeline', () => {
  const step = (id: string, cards: string[] = []): ToolTraceEntry => ({
    id,
    tool: 'model',
    status: 'done',
    label: id,
    detail: null,
    tone: 'info',
    refs: [],
    startedAt: '2026-10-16T10:00:00.000Z',
    ms: 1_000,
    cards,
  });
  const card = (id: string): AssistantCard => ({ type: 'change_set', id, status: 'applied', label: id, lines: [], dailyLogId: null, proposal: null, error: null });
  const replies: AssistantCard = { type: 'quick_replies', id: 'replies-9', replies: [{ label: 'Devam', message: 'Devam' }] };
  const order = (items: ReturnType<typeof answerTimeline>) => items.map((item) => (item.kind === 'step' ? item.entry.id : item.card.id));

  it('puts every card right under the step that found it, oldest step first', () => {
    const trace = [step('s0-1'), step('s1-1'), step('s1-2', ['plan-1', 'telemetry-2']), step('s2-1'), step('s2-2', ['changes-3', 'replies-9'])];
    const cards = [card('plan-1'), card('telemetry-2'), card('changes-3'), replies];
    expect(order(answerTimeline(trace, cards))).toEqual(['s0-1', 's1-1', 's1-2', 'plan-1', 'telemetry-2', 's2-1', 's2-2', 'changes-3']);
  });

  it('shows cards no step claims after the last step, and never twice', () => {
    const trace = [step('s0-1'), step('s1-1', ['plan-1', 'plan-1', 'gone-7'])];
    const cards = [card('old-1'), card('plan-1'), card('old-2'), replies];
    expect(order(answerTimeline(trace, cards))).toEqual(['s0-1', 's1-1', 'plan-1', 'old-1', 'old-2']);
    expect(order(answerTimeline([], cards))).toEqual(['old-1', 'plan-1', 'old-2']);
  });
});

describe('finishedSince', () => {
  const usage = (invalidate: AssistantInvalidation[] | undefined) => ({
    provider: 'openrouter' as const,
    model: 'm',
    steps: 3,
    promptChars: 1000,
    promptLimit: 60000,
    outputTokens: null,
    durationMs: 90_000,
    tokensPerSecond: null,
    handles: { D: 0, K: 0, T: 0, S: 0, H: 0, F: 0 },
    workers: 3,
    ...(invalidate ? { invalidate } : {}),
  });

  it('a watched answer that finished after its request hands back what it changed', () => {
    const watch: AnswerWatch = new Map([['a1', { updatedAt: 'x', seenAt: 0 }]]);
    const done = { ...answer('2026-10-16T10:03:00.000Z', 'complete'), usage: usage(['tasks', 'weekly-plan', 'tasks']) };
    expect(finishedSince([done], watch)).toEqual(['tasks', 'weekly-plan']);
  });

  it('nothing for answers this tab never watched, still running, or written before the server said it', () => {
    const watch: AnswerWatch = new Map();
    expect(finishedSince([{ ...answer('t', 'complete'), usage: usage(['tasks']) }], watch)).toEqual([]);
    watch.set('a1', { updatedAt: 'x', seenAt: 0 });
    expect(finishedSince([{ ...answer('t', 'running'), usage: usage(['tasks']) }], watch)).toEqual([]);
    expect(finishedSince([{ ...answer('t', 'complete'), usage: usage(undefined) }], watch)).toEqual([]);
  });
});

describe('cleanFolderName', () => {
  it('trims, folds spaces, caps at 60 and refuses an empty name', () => {
    expect(cleanFolderName('  Termo   vize ')).toBe('Termo vize');
    expect(cleanFolderName('   ')).toBeNull();
    expect(cleanFolderName('a'.repeat(80))).toHaveLength(60);
    expect(cleanFolderName(`${'a'.repeat(59)} b`)).toBe('a'.repeat(59));
  });
});

describe('withTurnsInFlight', () => {
  const thread = (id: string, lastMessageAt: string, fields: Partial<AssistantThread> = {}): AssistantThread => ({
    id,
    title: `Sohbet ${id}`,
    activeLeafId: null,
    capabilities: { write: false, web: false, files: false, mcp: false },
    llmModel: null,
    llmEffort: null,
    folder: null,
    taskId: null,
    outsideClient: null,
    archivedAt: null,
    lastMessageAt,
    createdAt: lastMessageAt,
    ...fields,
  });
  const turn = (threadId: string, startedAt: string, fields: Partial<TurnInFlight> = {}): TurnInFlight => ({
    threadId,
    kind: 'send',
    text: 'Carnot verimini nasıl hesaplarım?',
    parentId: null,
    newThread: false,
    taskId: null,
    startedAt,
    ...fields,
  });
  const listed = [thread('a', '2026-10-19T10:00:00.123456+00:00'), thread('b', '2026-10-19T09:00:00+00:00')];

  it('leaves the list alone when nothing is on its way', () => {
    expect(withTurnsInFlight(listed, new Map())).toEqual(listed);
  });

  it('shows a thread being opened before the server row is read, titled by its question and on top', () => {
    const opening = turn('n', '2026-10-19T11:00:00.000Z', { newThread: true, taskId: 'task-1' });
    const shown = withTurnsInFlight(listed, new Map([['n', opening]]));
    expect(shown.map((row) => row.id)).toEqual(['n', 'a', 'b']);
    expect(shown[0]).toMatchObject({ title: 'Carnot verimini nasıl hesaplarım?', taskId: 'task-1', archivedAt: null, folder: null });
  });

  it('keeps the server row once it is read, with the question standing in for "Yeni sohbet"', () => {
    const opening = turn('b', '2026-10-19T11:00:00.000Z', { newThread: true });
    const rows = [listed[0] as AssistantThread, thread('b', '2026-10-19T11:00:01+00:00', { title: DEFAULT_THREAD_TITLE })];
    const shown = withTurnsInFlight(rows, new Map([['b', opening]]));
    expect(shown.map((row) => row.id)).toEqual(['b', 'a']);
    expect(shown[0]?.title).toBe('Carnot verimini nasıl hesaplarım?');
  });

  it('keeps a title the server already gave', () => {
    const opening = turn('b', '2026-10-19T11:00:00.000Z', { newThread: true });
    const rows = [thread('b', '2026-10-19T11:00:01+00:00', { title: 'Carnot verimi' })];
    expect(withTurnsInFlight(rows, new Map([['b', opening]]))[0]?.title).toBe('Carnot verimi');
  });

  it('moves a thread with a question on its way to the top, comparing times across formats', () => {
    const asked = turn('b', '2026-10-19T10:00:00.200Z');
    const shown = withTurnsInFlight(listed, new Map([['b', asked]]));
    expect(shown.map((row) => row.id)).toEqual(['b', 'a']);
    expect(shown[0]?.lastMessageAt).toBe('2026-10-19T10:00:00.200Z');
  });
});

describe('provisionalTitle', () => {
  it('is the question on one line, cut at 60 characters', () => {
    expect(provisionalTitle('  Carnot\n\nverimi  ')).toBe('Carnot verimi');
    const long = provisionalTitle('a'.repeat(100));
    expect(long).toHaveLength(60);
    expect(long.endsWith('…')).toBe(true);
  });

  it('falls back to "Yeni sohbet" for an empty question', () => {
    expect(provisionalTitle('   ')).toBe(DEFAULT_THREAD_TITLE);
  });
});
