import { assertEquals } from 'jsr:@std/assert@1';
import {
  bookDecision,
  chipsFor,
  coachStepOf,
  coachStepWork,
  countOverruns,
  debriefTrigger,
  hasCoachHistory,
  isOverrun,
  isWeakReview,
  stopHeadline,
  studyDayOf,
  templateQuestion,
} from './session-coach.ts';

Deno.test('isOverrun: a quarter over and at least ten minutes over', () => {
  assertEquals(isOverrun(40, 50), true); // exactly 1.25× and +10
  assertEquals(isOverrun(40, 49), false); // +9
  assertEquals(isOverrun(12, 22), true); // +10, and well past 1.25× (15)
  assertEquals(isOverrun(12, 21), false); // past 1.25× but only +9
  assertEquals(isOverrun(60, 74), false); // +14 but 74 < 75
  assertEquals(isOverrun(60, 75), true);
  assertEquals(isOverrun(null, 300), false);
  assertEquals(isOverrun(0, 300), false);
});

Deno.test('debriefTrigger: overrun only on the session that crossed the line', () => {
  // 30 dk estimate: 40 is the line (37.5 and +10).
  assertEquals(debriefTrigger({ estimate: 30, before: 0, session: 42, done: true }), 'overrun');
  assertEquals(debriefTrigger({ estimate: 30, before: 25, session: 20, done: true }), 'overrun');
  // Already over before this session: no second ask for the same overrun.
  assertEquals(debriefTrigger({ estimate: 30, before: 45, session: 20, done: true }), null);
  assertEquals(debriefTrigger({ estimate: 30, before: 0, session: 30, done: true }), null);
});

Deno.test('debriefTrigger: unfinished work asks after a real session, not a false start', () => {
  assertEquals(debriefTrigger({ estimate: 30, before: 0, session: 20, done: false }), 'unfinished');
  assertEquals(debriefTrigger({ estimate: 30, before: 0, session: 4, done: false }), null);
  assertEquals(debriefTrigger({ estimate: null, before: 0, session: 15, done: false }), 'unfinished');
  assertEquals(debriefTrigger({ estimate: 30, before: 0, session: 55, done: false }), 'both');
  assertEquals(debriefTrigger({ estimate: null, before: 0, session: 200, done: true }), null);
});

Deno.test('coachStepOf: the label the board shows, homework and reviews first', () => {
  assertEquals(coachStepOf('concept_note', 'ai_weekly_plan'), 'concepts');
  assertEquals(coachStepOf('learning', 'manual'), 'concepts');
  assertEquals(coachStepOf('feynman', 'ai_weekly_plan'), 'feynman');
  assertEquals(coachStepOf('derivation', 'manual'), 'feynman');
  assertEquals(coachStepOf('quiz', 'manual'), 'quiz');
  assertEquals(coachStepOf('advanced_problems', 'manual'), 'advanced');
  assertEquals(coachStepOf('problem_set', 'homework'), 'homework');
  assertEquals(coachStepOf('quiz', 'ai_attachment'), 'homework');
  assertEquals(coachStepOf('spaced_review', 'spaced_repetition'), 'review');
  assertEquals(coachStepOf('mock_exam', 'exam_cram'), 'mixed');
});

Deno.test('chipsFor: the model picks topic causes first; the session causes always close the row', () => {
  assertEquals(chipsFor('quiz'), ['procedure', 'concept', 'careless', 'unfamiliar', 'distraction', 'estimate']);
  assertEquals(chipsFor('quiz', ['careless', 'distraction', 'careless']), [
    'careless',
    'procedure',
    'concept',
    'unfamiliar',
    'distraction',
    'estimate',
  ]);
  const feynman = chipsFor('feynman', ['unfamiliar']);
  assertEquals(feynman.length <= 6, true);
  assertEquals(feynman[0], 'unfamiliar');
  assertEquals(feynman.slice(-2), ['distraction', 'estimate']);
});

Deno.test('templateQuestion: one question, the step\'s own suspects, no diagnosis', () => {
  const quiz = templateQuestion('quiz', 'overrun');
  assertEquals(quiz.startsWith('Seni yavaşlatan şey işlem/formül adımı mıydı'), true);
  assertEquals(quiz.includes('?'), true);
  assertEquals(quiz.endsWith('bir cümleyle not düş:'), true);
  assertEquals(templateQuestion('feynman', 'unfinished').startsWith('Bıraktığın yerde seni durduran şey'), true);
  assertEquals(templateQuestion('homework', 'both').includes('Hem süreyi aştın'), true);
});

Deno.test('a review is told as what the study style asks: questions, or writing from memory', () => {
  for (const style of ['standard', 'feynman'] as const) {
    assertEquals(coachStepWork('review', style), 'a spaced review: a few questions to see what came back');
    assertEquals(templateQuestion('review', 'overrun', style), templateQuestion('review', 'overrun'));
  }
  assertEquals(coachStepWork('review', 'simple').includes('writing down from memory'), true);
  assertEquals(templateQuestion('review', 'overrun', 'simple').includes('soru'), false);
  // The other steps keep their question.
  assertEquals(templateQuestion('quiz', 'overrun', 'simple'), templateQuestion('quiz', 'overrun'));
});

Deno.test('stopHeadline: the estimate only when there is one', () => {
  assertEquals(stopHeadline(30, 52), 'Tahmin 30 dk, gerçek 52 dk.');
  assertEquals(stopHeadline(null, 18), 'Bu oturum 18 dk sürdü.');
});

Deno.test('bookDecision: concrete topic mistakes go into the book, the rest stay notes', () => {
  assertEquals(bookDecision('procedure', 'Carnot veriminde sıcaklıkları Kelvin yerine Celsius aldım'), 'book');
  assertEquals(bookDecision(null, 'Gauss yüzeyinde açıyı kosinüs yerine sinüs aldım'), 'book');
  assertEquals(bookDecision('procedure', '  '), 'no_sentence');
  assertEquals(bookDecision(null, null), 'no_sentence');
  assertEquals(bookDecision('distraction', 'Telefon yüzünden üç kez bölündüm, her seferinde baştan okudum'), 'session_cause');
  assertEquals(bookDecision('estimate', 'Soru sayısı tahminimden çok fazlaydı'), 'session_cause');
  assertEquals(bookDecision('concept', 'integralde zorlandım'), 'vague');
});

Deno.test('studyDayOf: before 04:00 the session belongs to the evening before', () => {
  assertEquals(studyDayOf('2026-10-22', 1), '2026-10-21');
  assertEquals(studyDayOf('2026-10-22', 3), '2026-10-21');
  assertEquals(studyDayOf('2026-10-22', 4), '2026-10-22');
  assertEquals(studyDayOf('2026-11-01', 0), '2026-10-31');
});

Deno.test('isWeakReview and hasCoachHistory: something to learn from', () => {
  assertEquals(isWeakReview({ quality: 2, confidence: null, correct: null, attempted: null }), true);
  assertEquals(isWeakReview({ quality: 4, confidence: 2, correct: null, attempted: null }), true);
  assertEquals(isWeakReview({ quality: 4, confidence: 4, correct: 5, attempted: 10 }), true);
  assertEquals(isWeakReview({ quality: 4, confidence: 4, correct: 6, attempted: 10 }), false);
  assertEquals(isWeakReview({ quality: 5, confidence: null, correct: null, attempted: 0 }), false);
  assertEquals(countOverruns([{ estimate: 30, minutes: 45 }, { estimate: 30, minutes: 35 }, { estimate: null, minutes: 90 }]), 1);
  assertEquals(hasCoachHistory({ openMistakes: 0, weakReviews: 0, overruns: 0, notes: 0 }), false);
  assertEquals(hasCoachHistory({ openMistakes: 0, weakReviews: 0, overruns: 1, notes: 0 }), true);
  assertEquals(hasCoachHistory({ openMistakes: 0, weakReviews: 0, overruns: 0, notes: 2 }), true);
});
