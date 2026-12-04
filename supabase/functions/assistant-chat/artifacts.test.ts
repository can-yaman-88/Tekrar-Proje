import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  ArtifactChangesSchema,
  AssistantRequestSchema,
  type FeynmanReviewArtifact,
  type MaterialArtifact,
  type QuizArtifact,
  QuizArtifactSchema,
  type ResearchReportArtifact,
} from '../_shared/contracts/assistant.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import { applyArtifactChanges, isExamArtifact, quizCardRows, quizCardSources, quizMistakes, scoreQuiz } from './artifacts.ts';
import type { CandidateTask } from '../daily-checkin/planner.ts';
import { scoreTarget } from './tools/materials.ts';

const TOPIC_A = 'a0000000-0000-4000-8000-000000000001';
const TOPIC_B = 'a0000000-0000-4000-8000-000000000002';
const TASK = 'b0000000-0000-4000-8000-000000000001';
const SAVED = 'c0000000-0000-4000-8000-000000000001';

const material: MaterialArtifact = {
  kind: 'material',
  id: 'd0000000-0000-4000-8000-000000000001',
  materialKind: 'summary',
  title: 'Gauss yasası özeti',
  topicIds: [TOPIC_A],
  taskId: null,
  markdown: '# Gauss\n\nAkı = q/ε₀',
  savedAttachmentId: SAVED,
  language: 'tr',
};

const report: ResearchReportArtifact = {
  kind: 'research_report',
  id: 'd0000000-0000-4000-8000-000000000002',
  question: 'Gauss yasası nerede kullanılır?',
  markdown: 'Simetrik yüklerde [W1].',
  sources: [{ ref: 'W1', title: 'Kaynak', url: 'https://example.com', site: 'example.com', snippet: '' }],
  topicIds: [TOPIC_A],
  language: 'en',
};

Deno.test('belge sayfası: yalnızca gönderilen alanlar değişir, kayıtlı PDF bağı kalır', () => {
  const next = applyArtifactChanges(material, { title: 'Yeni ad', topicIds: [TOPIC_B, TOPIC_B, TOPIC_A], taskId: TASK });
  assertEquals(next, { ...material, title: 'Yeni ad', topicIds: [TOPIC_B, TOPIC_A], taskId: TASK });
  assertEquals(applyArtifactChanges(material, {}), material);
  assertEquals(applyArtifactChanges(material, { materialKind: 'worksheet', language: 'en', markdown: 'x' }), {
    ...material,
    materialKind: 'worksheet',
    language: 'en',
    markdown: 'x',
  });
});

Deno.test('araştırma raporu: başlık sorusudur; türü ve görevi yoktur', () => {
  const next = applyArtifactChanges(report, { title: 'Yeni soru', markdown: 'Yeni metin', materialKind: 'summary', taskId: TASK });
  assertEquals(next, { ...report, question: 'Yeni soru', markdown: 'Yeni metin' });
});

Deno.test('sınav ve Feynman kontrolü sayfada düzenlenmez', () => {
  const feynman: FeynmanReviewArtifact = {
    kind: 'feynman_review',
    id: 'd0000000-0000-4000-8000-000000000003',
    topicId: TOPIC_A,
    taskId: null,
    coverage: 50,
    covered: [],
    missing: [],
    misconceptions: [],
    suggestedMistakes: [],
    nextStep: '',
  };
  assertThrows(() => applyArtifactChanges(feynman, { title: 'x' }), HttpError);
});

Deno.test('istek şeması: boş başlık ve fazla konu reddedilir', () => {
  assertEquals(ArtifactChangesSchema.safeParse({ title: '   ' }).success, false);
  assertEquals(ArtifactChangesSchema.safeParse({ topicIds: Array.from({ length: 11 }, () => TOPIC_A) }).success, false);
  const update = AssistantRequestSchema.safeParse({ action: 'update_artifact', messageId: material.id, changes: { title: ' Ad ' } });
  assertEquals(update.success && update.data.action === 'update_artifact' ? update.data.changes.title : null, 'Ad');
  assertEquals(AssistantRequestSchema.safeParse({ action: 'preview_artifact', messageId: material.id }).success, true);
});

Deno.test('otomatik PDF: yalnızca sınavlar (deneme, mini sınav, karışık set, tuval sınavı)', () => {
  assertEquals(isExamArtifact(material), false, 'özet sınav değil');
  assertEquals(isExamArtifact({ ...material, materialKind: 'mock_exam' }), true);
  assertEquals(isExamArtifact({ ...material, materialKind: 'quiz' }), true);
  assertEquals(isExamArtifact({ ...material, materialKind: 'mixed_set' }), true);
  assertEquals(isExamArtifact({ ...material, materialKind: 'worksheet' }), false);
  assertEquals(isExamArtifact(report), false);
  assertEquals(isExamArtifact(quiz), true);
});

const quiz: QuizArtifact = {
  kind: 'quiz',
  id: 'd0000000-0000-4000-8000-000000000003',
  mode: 'quiz',
  title: 'İntegral teşhis sınavı',
  taskId: TASK,
  parts: [],
  sequence: [],
  questions: [
    {
      id: 'q1',
      topicId: TOPIC_A,
      letter: null,
      prompt: '$\\int x e^x\\,dx$ için u ne seçilir?',
      choices: ['$u = e^x$', '$u = x$', '$u = xe^x$'],
      answerIndex: 1,
      answer: '$u = x$',
      explanation: 'LIATE: cebirsel çarpan üstel olandan önce gelir.',
    },
    { id: 'q2', topicId: TOPIC_A, letter: null, prompt: 'Doğru bildiğim soru', choices: ['a', 'b'], answerIndex: 0, answer: 'a', explanation: '' },
    { id: 'q3', topicId: TOPIC_B, letter: null, prompt: 'Sınırları türet', choices: [], answerIndex: null, answer: 'g(a) ve g(b)', explanation: '' },
    { id: 'q4', topicId: TOPIC_B, letter: null, prompt: 'Boş bıraktığım', choices: ['x', 'y'], answerIndex: 1, answer: 'y', explanation: '' },
  ],
  language: 'tr',
  savedAttachmentId: null,
  result: null,
};

Deno.test('sınav kaydı eski biçimde de okunur: kaydedilmiş PDF bağı yoksa null', () => {
  const { savedAttachmentId: _saved, ...old } = quiz;
  assertEquals(QuizArtifactSchema.parse(old).savedAttachmentId, null);
});

Deno.test('yanlışlar hata defterine somut madde olur: soru + verilen cevap, doğrusu ve nedeni', () => {
  const result = scoreQuiz(quiz, [
    { questionId: 'q1', choiceIndex: 0, selfCorrect: null },
    { questionId: 'q2', choiceIndex: 0, selfCorrect: null },
    { questionId: 'q3', choiceIndex: null, selfCorrect: false },
    { questionId: 'q4', choiceIndex: null, selfCorrect: null },
  ]);
  const rows = quizMistakes(quiz, result);
  assertEquals(rows.length, 3, 'doğru cevaplanan soru yazılmaz');
  assertEquals(rows[0]?.body, '$\\int x e^x\\,dx$ için u ne seçilir? — cevabım A) $u = e^x$');
  assertEquals(rows[0]?.correction, 'B) $u = x$ — LIATE: cebirsel çarpan üstel olandan önce gelir.');
  assertEquals(rows[0]?.concept, 'İntegral teşhis sınavı');
  assertEquals(rows[0]?.task_id, TASK);
  assertEquals(rows[1]?.body, 'Sınırları türet — yanlış çözdüm');
  assertEquals(rows[1]?.correction, 'g(a) ve g(b)');
  assertEquals(rows[1]?.topic_id, TOPIC_B);
  assertEquals(rows[2]?.body, 'Boş bıraktığım — boş bıraktım');
});

Deno.test('uzun soru ve açıklama defterin sınırlarına kelimeden kesilir', () => {
  const long: QuizArtifact = {
    ...quiz,
    questions: [{ ...quiz.questions[0]!, prompt: 'uzun '.repeat(200), explanation: 'neden '.repeat(300) }],
  };
  const result = scoreQuiz(long, [{ questionId: 'q1', choiceIndex: 2, selfCorrect: null }]);
  const [row] = quizMistakes(long, result);
  assertEquals((row?.body.length ?? 0) <= 300, true);
  assertEquals((row?.correction?.length ?? 0) <= 600, true);
  assertEquals(row?.body.includes('… — cevabım C)'), true);
});

Deno.test('yanlışlar ikiz kart olur: kaynakta şıklar ve öğrencinin seçtiği çeldirici, kartta şık yok', () => {
  const result = scoreQuiz(quiz, [
    { questionId: 'q1', choiceIndex: 0, selfCorrect: null },
    { questionId: 'q2', choiceIndex: 0, selfCorrect: null },
    { questionId: 'q3', choiceIndex: null, selfCorrect: false },
    { questionId: 'q4', choiceIndex: null, selfCorrect: null },
  ]);
  const MESSAGE = 'e0000000-0000-4000-8000-000000000001';
  // q2 was right; q4 is a card already: not written again.
  const sources = quizCardSources(quiz, result, (topicId) => (topicId === TOPIC_A ? 'MAT › İntegral' : 'MAT › Sınırlar'), new Set(['q4']));
  assertEquals(sources.map((item) => [item.questionId, item.source.ref]), [
    ['q1', 'Q1'],
    ['q3', 'Q2'],
  ]);
  assertEquals(sources[0]?.source.studentAnswer, 'A) $u = e^x$');
  assertEquals(sources[0]?.source.rightAnswer.startsWith('B) $u = x$'), true);
  assertEquals(sources[1]?.source.studentAnswer, 'kendi çözümünü yanlış buldu');
  assertEquals(sources[1]?.source.place, 'MAT › Sınırlar');

  const rows = quizCardRows(
    MESSAGE,
    'u1',
    sources,
    [
      {
        ref: 'Q1',
        eligible: true,
        cardType: 'quiz_variant',
        front: '$\\int x^2 e^{3x}\\,dx$ için $u$ ne seçilir?\nA) $e^{3x}$\nB) $x^2$',
        back: 'LIATE: cebirsel önce. **Sonuç:** $u = x^2$',
        extra: '$e^{3x}$ türevi kolay diye u seçilmez.',
      },
      { ref: 'Q2', eligible: true, cardType: 'quiz_variant', front: 'Aşağıdakilerden hangisi doğrudur?', back: 'C', extra: null },
    ],
    () => ['İntegral'],
  );
  assertEquals(rows.length, 1, 'şıklara dayanan soru kart olmaz');
  assertEquals(rows[0]?.front, '$\\int x^2 e^{3x}\\,dx$ için $u$ ne seçilir?');
  assertEquals(rows[0]?.card_type, 'quiz_variant');
  assertEquals(rows[0]?.source_key, `quiz:${MESSAGE}:q1`);
});

Deno.test('scoreTarget accepts all scorable task types and mixed sets (R14)', () => {
  const mk = (id: string, type: CandidateTask['type'], parentTaskId: string | null = null): CandidateTask => ({
    id,
    topicId: TOPIC_A,
    title: id,
    type,
    status: 'pending',
    dueDate: '2026-12-04',
    targetCount: 10,
    completedCount: 0,
    estimatedMinutes: 30,
    instructions: null,
    source: 'manual',
    parentTaskId,
    originExamId: null,
    isPriority: false,
    pinned: false,
  });

  for (const type of ['quiz', 'spaced_review', 'problem_set', 'advanced_problems', 'mock_exam'] as const) {
    const t = mk(`t-${type}`, type);
    assertEquals(scoreTarget(t, [t]), 'quiz_task', type);
  }
  for (const type of ['concept_note', 'feynman', 'learning'] as const) {
    const t = mk(`t-${type}`, type);
    assertEquals(scoreTarget(t, [t]), null, type);
  }
  const parent = mk('grp', 'mock_exam');
  const child = mk('step-1', 'quiz', 'grp');
  assertEquals(scoreTarget(parent, [parent, child]), 'mixed_set');
});
