import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import type { EngineeringCardsDraft } from '../_shared/contracts/cards.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import { type RepairCardRow, repairedCards, repairSource } from './repair.ts';

const card = (over: Partial<RepairCardRow>): RepairCardRow => ({
  id: 'c1',
  kind: 'basic',
  cardType: null,
  front: 'Bir cisim 2 s serbest düşüyor.\nA) 10 m/s\nB) 20 m/s',
  back: 'B) 20 m/s',
  extra: null,
  clozeIndex: null,
  studentNote: null,
  lapses: 3,
  topicTitle: 'Serbest düşme',
  courseLabel: 'FİZ101',
  ...over,
});

type Draft = EngineeringCardsDraft['cards'][number];
const draft = (over: Partial<Draft>): Draft => ({
  ref: 'C1',
  eligible: true,
  cardType: 'quiz_variant',
  front: 'Bir cisim 3 s serbest düşüyor ($g = 10$). Hızı ne olur?',
  back: '$v = gt = 30$ m/s. **Sonuç:** 30 m/s',
  extra: null,
  ...over,
});

Deno.test('repairSource: one cloze of a note with its blank as c1; an old mistake card\'s sentence as the note', () => {
  const cloze = repairSource(card({ kind: 'cloze', front: '{{c1::a}} ve {{c2::b}}', clozeIndex: 2 }));
  assertEquals(cloze.front, 'a ve {{c1::b}}');
  assertEquals(repairSource(card({ kind: 'mistake', front: 'İntegralde zorlandım' })).studentNote, 'İntegralde zorlandım');
  assertEquals(repairSource(card({})).place, 'FİZ101 › Serbest düşme');
});

Deno.test('repairedCards: one for a rewrite, two for a split, options never kept', () => {
  const one = repairedCards([draft({ front: 'Bir cisim 3 s düşüyor. Hızı?\nA) 10\nB) 30' })], card({}), 'rewrite');
  assertEquals(one.length, 1);
  assertEquals(one[0]?.front, 'Bir cisim 3 s düşüyor. Hızı?');
  const two = repairedCards(
    [draft({}), draft({ cardType: 'sanity_check', front: '$t \\to \\infty$ iken serbest düşen cismin hızı ne olur (hava direnci varken)?', back: 'Limit hıza yaklaşır; birim m/s ✓' })],
    card({}),
    'split',
  );
  assertEquals(two.map((item) => item.cardType), ['quiz_variant', 'sanity_check']);
  assertThrows(() => repairedCards([draft({})], card({}), 'split'), HttpError);
  // A topic's name is no answer.
  assertThrows(() => repairedCards([draft({ back: 'Serbest düşme' })], card({}), 'rewrite'), HttpError);
});
