import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { ChangeSetCard, PlanDiffCard } from '../_shared/contracts/assistant.contract.ts';
import { buttonsOf, cardRef, parseCardRef, renderCard } from './render.ts';

const ANSWER = '8f14e45f-ceea-4e7a-9f6b-1c2d3e4f5a6b';

const plan = (status: PlanDiffCard['status']): PlanDiffCard =>
  ({
    type: 'plan_diff',
    id: 'plan-1',
    source: 'weekly_run',
    kind: 'week',
    title: 'Bu hafta',
    status,
    runId: null,
    examId: null,
    params: null,
    proposal: null,
    dailyLogId: null,
    mode: 'replace',
    from: '2026-11-02',
    to: '2026-11-08',
    expiresAt: '2026-11-03T12:00:00+00:00',
    added: [
      {
        key: 'a1', parentKey: null, title: 'Carnot | soruları', type: 'quiz', step: null, dueDate: '2026-11-04',
        courseLabel: 'Termo', topicId: null, topicTitle: 'Carnot', minutes: 40, reason: 'sınava 9 gün',
      },
    ],
    moved: [],
    removed: [],
    keptCount: 3,
    courseMinutes: [],
    notes: [],
    interpretation: null,
    error: null,
  }) as unknown as PlanDiffCard;

Deno.test('a preview offers apply, add on top and dismiss; an applied plan only undo', () => {
  assertEquals(buttonsOf(plan('preview')), ['apply', 'add_on_top', 'dismiss']);
  assertEquals(buttonsOf(plan('applied')), ['undo']);
  assertEquals(buttonsOf(plan('reverted')), []);
});

Deno.test('a change set applied without a report has nothing to undo', () => {
  const card = { type: 'change_set', id: 'card-2', status: 'applied', label: 'Hafta', lines: [], dailyLogId: null, proposal: null, error: null } as ChangeSetCard;
  assertEquals(buttonsOf(card), []);
});

Deno.test('a card reference goes there and back', () => {
  assertEquals(parseCardRef(cardRef(ANSWER, 'plan-1')), { messageId: ANSWER, cardId: 'plan-1' });
  assertEquals(parseCardRef('plan-1'), null);
});

Deno.test('a plan diff is told row by row, with how to press its buttons', () => {
  const text = renderCard(ANSWER, plan('preview'));
  assert(text.includes('| 2026-11-04 | Termo | Carnot | Carnot / soruları | 40 |'));
  assert(text.includes(`press_card_button card="${ANSWER}:plan-1"`));
  assert(text.includes('3 mevcut iş'));
});
