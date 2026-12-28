// A part the student turned off gets no work from a button either: a card
// proposed before the part was closed, or a stale tab, can still press one.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import type { AssistantCard } from '../_shared/contracts/assistant.contract.ts';
import { ModuleClosedError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { writeMistakeCards } from '../card-writer/mistakes.ts';
import { normalizeToolError } from '../mcp-server/errors.ts';
import { addQuizCards, addQuizMistakes } from './artifacts.ts';
import { cardAction, type CardActionDeps } from './cards.ts';
import { applyLogTimeItems, previewLogTimeItems } from './tools/checkin-engine.ts';

const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const TODAY = '2026-12-28';

/** A client whose profile hides `hidden`; every write is noted, every read comes back empty. */
function client(hidden: string[]) {
  const writes: string[] = [];
  const rpcs: string[] = [];
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const step of ['select', 'eq', 'in', 'is', 'not', 'like', 'gte', 'lt', 'order', 'limit', 'maybeSingle', 'single']) builder[step] = () => builder;
    for (const op of ['insert', 'update', 'upsert', 'delete']) {
      builder[op] = () => {
        writes.push(`${op} ${table}`);
        return builder;
      };
    }
    const data = table === 'profiles' ? { hidden_modules: hidden, study_style: 'standard', cards_from_mistakes: false, timezone: 'Europe/Istanbul' } : [];
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null, count: 0 }).then(resolve);
    return builder;
  };
  const rpc = (name: string) => {
    rpcs.push(name);
    return Promise.resolve({ data: { id: ID }, error: null });
  };
  return { client: { from, rpc } as unknown as TypedClient, writes, rpcs };
}

const draftsCard = {
  type: 'card_drafts', id: 'c1', title: 'Kartlar', topicId: null, topicTitle: null, cardIds: [ID], preview: [], status: 'draft',
} as unknown as AssistantCard;
const mistakesCard = {
  type: 'mistake_proposals', id: 'c1', title: 'Hatalar', status: 'proposed', error: null, appliedIds: [],
  items: [{ id: 'm1', kind: 'add', topicId: ID, body: 'Momentin işaretini ters aldım', correction: null, tags: [], taskId: null, mistakeId: null, attemptId: null, happenedOn: null }],
} as unknown as AssistantCard;

function press(card: AssistantCard, op: 'apply' | 'dismiss', hidden: string[]) {
  const db = client(hidden);
  const saved: AssistantCard[][] = [];
  const deps = {
    service: db.client,
    user: db.client,
    userId: USER,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    conversation: {
      loadMessage: () => Promise.resolve({ id: ID, role: 'assistant' }),
      cardsOf: () => Promise.resolve(new Map([[ID, [card]]])),
      saveCards: (_id: string, cards: AssistantCard[]) => {
        saved.push(cards);
        return Promise.resolve();
      },
    },
  } as unknown as CardActionDeps;
  return { db, saved, result: () => cardAction(deps, { messageId: ID, cardId: 'c1', op, today: TODAY }) };
}

Deno.test('P4.1: a proposal from before a part was closed can no longer be applied, only let go', async () => {
  for (const [card, module, table] of [[draftsCard, 'cards', 'cards'], [mistakesCard, 'notebook', 'topic_mistakes']] as const) {
    const closed = press(card, 'apply', [module]);
    const error = await assertRejects(closed.result, ModuleClosedError);
    assert(error.message.includes('bölümü kapalı'));
    assertEquals(closed.db.writes.filter((write) => write.endsWith(` ${table}`)), []);

    const open = press(card, 'apply', []);
    await open.result();
    assertEquals(open.db.writes.filter((write) => write.endsWith(` ${table}`)).length, 1);

    const dismissed = await press(card, 'dismiss', [module]).result();
    assertEquals('status' in dismissed.cards[0]! && ['discarded', 'dismissed'].includes(String(dismissed.cards[0].status)), true);
  }
});

Deno.test('P4.4: quiz mistakes, quiz cards and "Karta çevir" write nothing for a closed part', async () => {
  const notebook = client(['notebook']);
  await assertRejects(() => addQuizMistakes({ service: notebook.client, user: notebook.client, userId: USER }, ID), ModuleClosedError);
  const cards = client(['cards']);
  const llm = () => {
    throw new Error('no model may be asked');
  };
  await assertRejects(() => addQuizCards({ service: cards.client, user: cards.client, userId: USER, llm }, ID), ModuleClosedError);
  await assertRejects(() => writeMistakeCards({ service: cards.client, user: cards.client, userId: USER, llm }, [ID]), ModuleClosedError);
  assertEquals([...notebook.writes, ...cards.writes], []);
});

Deno.test('the outside AI is told the part is closed, not that its call was wrong', () => {
  const error = normalizeToolError(new ModuleClosedError('cards'));
  assertEquals([error.code, error.retryable, error.details], ['MODULE_CLOSED', false, { module: 'cards' }]);
});

Deno.test('P4.3: results are recorded without their minutes while Çalışma süreleri is off', async () => {
  const items = [{ taskId: ID, minutes: 40, day: TODAY }];
  const tasks = [{ id: ID, title: 'Türev soruları' }];
  const closed = client(['study_time']);
  const deps = { service: closed.client, user: closed.client, userId: USER, model: 'x' };
  for (const outcome of [await previewLogTimeItems(deps, TODAY, items, tasks), await applyLogTimeItems(deps, ID, TODAY, items, tasks)]) {
    assertEquals([outcome.loggedTaskIds, outcome.skippedTaskIds], [[], [ID]]);
    assert(outcome.warnings[0]?.includes('“Çalışma süreleri” bölümü kapalı'));
  }
  assertEquals(closed.rpcs, []);

  const open = client([]);
  assertEquals((await applyLogTimeItems({ ...deps, service: open.client, user: open.client }, ID, TODAY, items, tasks)).loggedTaskIds, [ID]);
  assertEquals(open.rpcs, ['log_study_time']);
});
