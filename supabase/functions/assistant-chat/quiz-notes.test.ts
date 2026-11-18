import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import type { QuizArtifact } from '../_shared/contracts/assistant.contract.ts';
import { quizNotesText, quizStatus } from './quiz-notes.ts';

const TOPIC = 'a0000000-0000-4000-8000-000000000001';
const quiz = (result: QuizArtifact['result']): QuizArtifact => ({
  kind: 'quiz',
  id: 'b0000000-0000-4000-8000-000000000001',
  mode: 'quiz',
  title: 'Mini sınav',
  taskId: null,
  parts: [],
  sequence: [],
  language: 'tr',
  savedAttachmentId: null,
  questions: [
    { id: 'q1', topicId: TOPIC, letter: null, prompt: 'Açık uçlu: neden?', choices: [], answerIndex: null, answer: 'Çünkü.', explanation: '' },
    { id: 'q2', topicId: TOPIC, letter: null, prompt: 'Hangisi?', choices: ['x', 'y'], answerIndex: 1, answer: 'y', explanation: 'Açıklama.' },
  ],
  result,
});

Deno.test('bitmemiş sınav: cevaplar bilinmez, cevap anahtarı sorulmadıkça söylenmez denir', () => {
  const row = { messageId: 'm', quiz: quiz(null), notes: [{ questionId: 'q1', body: 'Burada takıldım' }] };
  const text = quizNotesText(row, () => 'K1');
  assertEquals(quizStatus(row), 'henüz bitirilmedi');
  assert(text.includes('Cevaplamadığı bir sorunun cevabını o istemedikçe söyleme'));
  assert(text.includes('Soru 1 (K1)\nAçık uçlu: neden?'));
  assertFalse(text.includes('işaretledi'), 'bitmemiş sınavda öğrencinin cevabı uydurulmaz');
  assert(text.includes('Soru 2 (K1): Hangisi?'), 'notsuz soru tek satır');
});

Deno.test('açık uçlu soruda öğrencinin kendi değerlendirmesi, boş bırakılan soru söylenir', () => {
  const row = {
    messageId: 'm',
    quiz: quiz({
      correct: 0,
      total: 2,
      byTopic: [],
      finishedAt: '2026-10-14T11:00:00Z',
      answers: [{ questionId: 'q1', choiceIndex: null, selfCorrect: false, correct: false }],
      recorded: 'none',
      dailyLogId: null,
    }),
    notes: [],
  };
  const text = quizNotesText(row, () => 'K1');
  assert(text.includes('hiçbir soruya not yazmamış'));
  assert(text.includes('Soru 1 (K1) — öğrenci kendi değerlendirmesi: yanlış'));
  assert(text.includes('Soru 2 (K1) — öğrenci boş bıraktı'));
  assert(text.includes('Doğru cevap: B) y'));
});
