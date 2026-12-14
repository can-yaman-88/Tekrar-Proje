import { assertEquals } from 'jsr:@std/assert@1';
import type { StudyStep } from '../contracts/enums.contract.ts';
import {
  effectiveLoopSteps,
  isLoopFinished,
  loopFinishedOn,
  loopStepState,
  loopStepsOf,
  reviewCopy,
  settledLoopSteps,
  skippedLoopSteps,
  stepsDoneBy,
} from './study-loop.ts';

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

// H2: a problem set is the topic's quiz only when it stands alone.
Deno.test('karışık setin parçası, ödev ve ek iş hiçbir döngü adımı sayılmaz', () => {
  assertEquals(loopStepsOf({ type: 'problem_set', source: 'manual', parentTaskId: null }), ['quiz']);
  assertEquals(loopStepsOf({ type: 'problem_set', source: 'exam_cram', parentTaskId: 'mixed-set-id' }), []);
  assertEquals(loopStepsOf({ type: 'problem_set', source: 'manual', parentTaskId: 'mixed-set-id' }), []);
  assertEquals(loopStepsOf({ type: 'problem_set', source: 'homework' }), []);
  assertEquals(loopStepsOf({ type: 'quiz', source: 'homework' }), []);
  assertEquals(loopStepsOf({ type: 'quiz', isExtra: true }), []);
  // A Feynman half under its learning container is still the Feynman step.
  assertEquals(loopStepsOf({ type: 'feynman', parentTaskId: 'learning-id' }), ['feynman']);
});

// H1: skipped is not done.
Deno.test('atlanan adım yapılmış sayılmaz; korunan (yapılıp silinen) sayılır', () => {
  assertEquals([...effectiveLoopSteps(['concept_note', 'feynman'], [])].sort(), ['concept_note', 'feynman']);
  assertEquals([...effectiveLoopSteps(['feynman'], ['quiz'])].sort(), ['feynman', 'quiz']);
  // The second argument is preserved only; there is no third: a skip never adds.
  assertEquals(isLoopFinished(effectiveLoopSteps(['concept_note', 'feynman'], null)), false);
});

Deno.test('konsept ve Feynman yapılıp sınav atlanınca döngü bitmez, sınav "atlandı" olur', () => {
  const state = loopStepState(['concept_note', 'feynman'], [], ['quiz']);
  assertEquals(state.done.sort(), ['concept_note', 'feynman']);
  assertEquals(state.skipped, ['quiz']);
  assertEquals(isLoopFinished(state.done), false);
  // Planners read "settled" only to decide what to schedule next.
  assertEquals(settledLoopSteps(state).sort(), ['concept_note', 'feynman', 'quiz']);
});

Deno.test('sonradan yapılan adım atlanmış listesinden düşer', () => {
  assertEquals(skippedLoopSteps(['quiz', 'feynman'], ['quiz']), ['feynman']);
  assertEquals(loopStepState(['feynman', 'quiz'], [], ['quiz']).skipped, []);
  assertEquals(skippedLoopSteps(['quiz', 'not-a-step'], []), ['quiz']);
});
