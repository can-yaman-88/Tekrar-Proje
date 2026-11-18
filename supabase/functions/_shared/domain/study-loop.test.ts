import { assertEquals } from 'jsr:@std/assert@1';
import type { StudyStep } from '../contracts/enums.contract.ts';
import { isLoopFinished, loopFinishedOn, reviewCopy, stepsDoneBy } from './study-loop.ts';

Deno.test('bitmiş görev yaptığı işin adımı sayılır, türü eski olsa da', () => {
  assertEquals(stepsDoneBy('concept_note'), ['concept_note']);
  assertEquals(stepsDoneBy('concept_review'), ['concept_note']);
  assertEquals(stepsDoneBy('feynman'), ['feynman']);
  assertEquals(stepsDoneBy('derivation'), ['feynman']);
  assertEquals(stepsDoneBy('quiz'), ['quiz']);
  assertEquals(stepsDoneBy('problem_set'), ['quiz']);
  assertEquals(stepsDoneBy('advanced_problems'), ['advanced_problems']);
  assertEquals(stepsDoneBy('learning'), ['concept_note', 'feynman']);
});

Deno.test('tekrar görevi ve karışık set hiçbir döngü adımı sayılmaz', () => {
  assertEquals(stepsDoneBy('spaced_review'), []);
  assertEquals(stepsDoneBy('mock_exam'), []);
});

Deno.test('döngü Feynman ve sınavla biter; konsept sayfası şart değil', () => {
  assertEquals(isLoopFinished(['feynman', 'quiz']), true);
  assertEquals(isLoopFinished(['concept_note', 'feynman']), false);
  assertEquals(isLoopFinished([]), false);
});

Deno.test('döngünün bittiği gün, iki adımın ilk yapıldığı günlerin geç olanıdır', () => {
  const first = new Map<StudyStep, string>([
    ['concept_note', '2026-09-20'],
    ['feynman', '2026-09-21'],
    ['quiz', '2026-09-23'],
  ]);
  assertEquals(loopFinishedOn(first), '2026-09-23');
  assertEquals(loopFinishedOn(new Map<StudyStep, string>([['feynman', '2026-09-21']])), null);
});

Deno.test('tekrar görevinin başlığı tek tür: 5 soru', () => {
  assertEquals(reviewCopy('Entropi').title, 'Tekrar: Entropi — 5 soru');
});
