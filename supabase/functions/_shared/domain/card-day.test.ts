import { assertEquals } from 'jsr:@std/assert@1';
import { cardSeconds, type FinishedTask, provesRecall, restedTopicIds, reviewMinutes, reviewSeconds } from './card-day.ts';

Deno.test('a method or a twin takes 35 s, every other card 20 s', () => {
  assertEquals(cardSeconds('first_step'), 35);
  assertEquals(cardSeconds('quiz_variant'), 35);
  assertEquals(cardSeconds('cloze_boundary'), 20);
  assertEquals(cardSeconds('sanity_check'), 20);
  assertEquals(cardSeconds('trap_correction'), 20);
  assertEquals(cardSeconds(null), 20);
  assertEquals(reviewSeconds(['first_step', 'quiz_variant', 'trap_correction', null]), 110);
});

Deno.test('minutes: rounded up, at least one, none for no cards', () => {
  assertEquals(reviewMinutes([]), 0);
  assertEquals(reviewMinutes([null]), 1);
  // 3 × 20 = 60 s: exactly one minute.
  assertEquals(reviewMinutes([null, null, null]), 1);
  // 2 × 35 + 3 × 20 = 130 s → 3 minutes.
  assertEquals(reviewMinutes(['first_step', 'quiz_variant', null, 'sanity_check', 'cloze_boundary']), 3);
});

const task = (over: Partial<FinishedTask>): FinishedTask => ({
  topicId: 'k1',
  type: 'quiz',
  completedCount: 10,
  correctCount: 9,
  confidence: null,
  ...over,
});

Deno.test('a Feynman page or a quiz finished with high success proves the day\'s recall', () => {
  assertEquals(provesRecall(task({})), true);
  assertEquals(provesRecall(task({ correctCount: 8 })), false);
  assertEquals(provesRecall(task({ correctCount: 8, confidence: 4 })), true);
  assertEquals(provesRecall(task({ type: 'feynman', completedCount: null, correctCount: null, confidence: 4 })), true);
  assertEquals(provesRecall(task({ type: 'feynman', completedCount: null, correctCount: null, confidence: 3 })), false);
  // What stands in for the steps counts like them: a problem set for the quiz, a derivation for Feynman.
  assertEquals(provesRecall(task({ type: 'problem_set' })), true);
  assertEquals(provesRecall(task({ type: 'derivation', correctCount: null, confidence: 5 })), true);
  // A concept page, a review or a mixed set proves nothing about the loop's recall.
  assertEquals(provesRecall(task({ type: 'concept_note', confidence: 5 })), false);
  assertEquals(provesRecall(task({ type: 'spaced_review' })), false);
  // No problems solved: the share is unknown.
  assertEquals(provesRecall(task({ completedCount: 0, correctCount: 0 })), false);
});

Deno.test('restedTopicIds: each topic once', () => {
  const rested = restedTopicIds([
    task({ topicId: 'a' }),
    task({ topicId: 'a', type: 'feynman', confidence: 5 }),
    task({ topicId: 'b', correctCount: 5 }),
    task({ topicId: 'c', type: 'feynman', confidence: 4, completedCount: null, correctCount: null }),
  ]);
  assertEquals([...rested].sort(), ['a', 'c']);
});
