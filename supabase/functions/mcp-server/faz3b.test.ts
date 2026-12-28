// Unit tests for Faz 3b (SARTNAME §3.5, §3.7, §3.8, §4.1, §4.2, §4.3, §4.4, R15):
//   - 3.5 Pattern sheet naming & formulas vs steps (zero formulas/examples in steps),
//         pattern-level quiz scoring & 10-question patterns telemetry (x/y)
//   - 3.7 Past exam bank input schemas (tag_files, index_questions, list_past_questions)
//   - 3.8 Course rubric matching in prompt (about: "termo …" → ME 202 Termodinamik)
//   - 4.1 Topic briefing exact-3 preQuestions validation
//   - 4.2 Feynman review schema with preQuestionCheck, closedSinceLast, stillMissing, attachmentIds
//   - 4.3 Cards situation_action contract + manage_cards approve/edit schemas & overlapOf
//   - 4.4 Exam pack compiler (only "Doğrusu" corrections, missing sections) + two-pass TOC PDF
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { PDFDocument } from 'pdf-lib';
import {
  FeynmanReviewArtifactSchema,
  FeynmanReviewDraftSchema,
  type QuizArtifact,
  TelemetryViewSchema,
} from '../_shared/contracts/assistant.contract.ts';
import {
  CARD_TYPE_LABELS,
  CardTypeSchema,
  kindOfCardType,
} from '../_shared/contracts/cards.contract.ts';
import {
  aggregatePatternAccuracy,
  buildPatternSheetFileName,
  compileExamPackTopic,
  EXAM_PACK_INCLUDES,
  type PatternRecord,
  renderPatternSheetMarkdown,
  stripFormulasForSteps,
} from '../_shared/domain/patterns.ts';
import { scoreQuiz } from '../assistant-chat/artifacts.ts';
import { renderExamPackPdf } from '../assistant-chat/outside/pdf.ts';
import { matchingCourseRubrics } from '../assistant-chat/prompt.ts';
import type { StudentSnapshot } from '../assistant-chat/snapshot.ts';
import { toolByName } from './tools.ts';
import { overlapOf } from './tools-library.ts';
import { TopicBriefingInputSchema } from './tools-loop.ts';

// ---------------------------------------------------------------------------
// 3.5 Pattern sheets (formulas vs steps) & 10-question pattern telemetry
// ---------------------------------------------------------------------------
Deno.test('3.5 buildPatternSheetFileName produces exact MATH212_Ch6_Oruntu_Formullu / Adimlar names', () => {
  assertEquals(
    buildPatternSheetFileName({ courseCode: 'MATH 212', chapter: 'Ch6', variant: 'formulas' }),
    'MATH212_Ch6_Oruntu_Formullu',
  );
  assertEquals(
    buildPatternSheetFileName({ courseCode: 'MATH 212', chapter: 'Chapter 6', variant: 'steps' }),
    'MATH212_Ch6_Oruntu_Adimlar',
  );
  assertEquals(
    buildPatternSheetFileName({ courseCode: 'ME 202', chapter: 'Bölüm 5', variant: 'steps' }),
    'ME202_Ch5_Oruntu_Adimlar',
  );
});

Deno.test('3.5 renderPatternSheetMarkdown steps variant contains ZERO formulas and ZERO examples', () => {
  const patterns: PatternRecord[] = [
    {
      id: '11111111-0000-4000-8000-000000000001',
      handle: 'O11111111',
      topicId: '00000000-0000-4000-8000-0000000000f2',
      topicTitle: 'Laplace Dönüşümü',
      chapter: 'Ch6',
      title: 'Basamak fonksiyonlu denklem',
      steps: [
        'Denklemi birim basamak fonksiyonu $u_c(t)$ cinsinden yeniden yaz',
        'İki tarafın Laplace dönüşümünü al',
        'Ters dönüşümde kaydırma teoremini uygula',
      ],
      formulas: ['\\mathcal{L}\\{u_c(t)f(t-c)\\} = e^{-cs}F(s)', 'Y(s) = \\frac{1}{s^2 + 1}'],
      traps: ['Kaydırma yaparken $f(t)$ yerine $f(t-c)$ yazmayı unutma'],
      position: 0,
    },
  ];

  const withFormulas = renderPatternSheetMarkdown(patterns, 'formulas', {
    courseLabel: 'MATH 212',
    scopeLabel: 'Ch6',
  });
  assert(withFormulas.includes('**Formüller:**'), withFormulas);
  assert(withFormulas.includes('e^{-cs}F(s)'), withFormulas);
  assert(withFormulas.includes('O11111111'), withFormulas);

  const stepsOnly = renderPatternSheetMarkdown(patterns, 'steps', {
    courseLabel: 'MATH 212',
    scopeLabel: 'Ch6',
  });
  assert(!stepsOnly.includes('**Formüller:**'), `steps sheet must omit Formulas section:\n${stepsOnly}`);
  assert(!stepsOnly.includes('e^{-cs}'), `steps sheet must not leak formulas:\n${stepsOnly}`);
  assert(!stepsOnly.includes('$'), `steps sheet must strip inline $math$:\n${stepsOnly}`);
  assert(!stepsOnly.includes('\\mathcal'), `steps sheet must not contain LaTeX commands:\n${stepsOnly}`);
  assert(!stepsOnly.includes('Çözümlü örnek'), `steps sheet must not include worked examples:\n${stepsOnly}`);
  assert(stepsOnly.includes('İki tarafın Laplace dönüşümünü al'), stepsOnly);
  assertEquals(stripFormulasForSteps('Önce $x^2 + 1 = 0$ köklerini bul.'), 'Önce köklerini bul.');
});

Deno.test('3.5 patterns telemetry aggregates a 10-question quiz into exact x/y per pattern', () => {
  const p1 = {
    patternId: '11111111-0000-4000-8000-000000000001',
    patternHandle: 'O11111111',
    title: 'Basamak fonksiyonu',
    topicId: 'k1',
    topicTitle: 'Laplace',
  };
  const p2 = {
    patternId: '22222222-0000-4000-8000-000000000002',
    patternHandle: 'O22222222',
    title: 'Konvolüsyon',
    topicId: 'k1',
    topicTitle: 'Laplace',
  };
  const p3 = {
    patternId: '33333333-0000-4000-8000-000000000003',
    patternHandle: 'O33333333',
    title: 'Dirac delta',
    topicId: 'k1',
    topicTitle: 'Laplace',
  };

  // 10-question quiz: p1 has 4 questions (3 right), p2 has 4 questions (2 right), p3 has 2 questions (2 right)
  const quiz: QuizArtifact = {
    kind: 'quiz',
    id: 'quiz-10',
    mode: 'quiz',
    title: 'MATH 212 Ch6 Quiz',
    taskId: null,
    parts: [],
    sequence: [],
    language: 'tr',
    savedAttachmentId: null,
    result: null,
    questions: [
      ...[1, 2, 3, 4].map((i) => ({
        id: `q${i}`,
        topicId: 'k1',
        pattern: p1.patternHandle,
        patternId: p1.patternId,
        letter: null,
        prompt: `Soru ${i}`,
        choices: ['A', 'B', 'C', 'D'],
        answerIndex: 0,
        answer: 'A',
        explanation: '',
      })),
      ...[5, 6, 7, 8].map((i) => ({
        id: `q${i}`,
        topicId: 'k1',
        pattern: p2.patternHandle,
        patternId: p2.patternId,
        letter: null,
        prompt: `Soru ${i}`,
        choices: ['A', 'B', 'C', 'D'],
        answerIndex: 1,
        answer: 'B',
        explanation: '',
      })),
      ...[9, 10].map((i) => ({
        id: `q${i}`,
        topicId: 'k1',
        pattern: p3.patternHandle,
        patternId: p3.patternId,
        letter: null,
        prompt: `Soru ${i}`,
        choices: ['A', 'B', 'C', 'D'],
        answerIndex: 2,
        answer: 'C',
        explanation: '',
      })),
    ],
  };

  const answers = [
    { questionId: 'q1', choiceIndex: 0, selfCorrect: null }, // p1 ✓
    { questionId: 'q2', choiceIndex: 0, selfCorrect: null }, // p1 ✓
    { questionId: 'q3', choiceIndex: 0, selfCorrect: null }, // p1 ✓
    { questionId: 'q4', choiceIndex: 1, selfCorrect: null }, // p1 ✗
    { questionId: 'q5', choiceIndex: 1, selfCorrect: null }, // p2 ✓
    { questionId: 'q6', choiceIndex: 1, selfCorrect: null }, // p2 ✓
    { questionId: 'q7', choiceIndex: 0, selfCorrect: null }, // p2 ✗
    { questionId: 'q8', choiceIndex: 2, selfCorrect: null }, // p2 ✗
    { questionId: 'q9', choiceIndex: 2, selfCorrect: null }, // p3 ✓
    { questionId: 'q10', choiceIndex: 2, selfCorrect: null }, // p3 ✓
  ];

  const scored = scoreQuiz(quiz, answers);
  assertEquals(scored.correct, 7);
  assertEquals(scored.total, 10);
  assertEquals(scored.byPattern, [
    { pattern: 'O11111111', patternId: p1.patternId, correct: 3, total: 4 },
    { pattern: 'O22222222', patternId: p2.patternId, correct: 2, total: 4 },
    { pattern: 'O33333333', patternId: p3.patternId, correct: 2, total: 2 },
  ]);

  const samples = quiz.questions.map((q) => {
    const ans = scored.answers.find((a) => a.questionId === q.id)!;
    return { patternId: q.patternId, patternHandle: q.pattern, correct: ans.correct };
  });
  const stats = aggregatePatternAccuracy([p1, p2, p3], samples);
  assertEquals(
    stats.map((s) => `${s.pattern}:${s.correct}/${s.total}(%${s.percent})`),
    ['O11111111:3/4(%75)', 'O22222222:2/4(%50)', 'O33333333:2/2(%100)'],
  );
  assert(TelemetryViewSchema.safeParse('patterns').success);
  assert(TelemetryViewSchema.safeParse('feynman').success);
});

// ---------------------------------------------------------------------------
// 3.7 Past question bank schemas
// ---------------------------------------------------------------------------
Deno.test('3.7 tag_files, index_questions and list_past_questions validate arguments cleanly', () => {
  const tagDef = toolByName('tag_files')!;
  assert(
    tagDef.input.safeParse({
      files: [{ file: 'E12345678', role: 'past_exam', course: 'D12345678', term: '2024-Fall', examKind: 'midterm' }],
    }).success,
  );
  assertEquals(tagDef.input.safeParse({ files: [] }).success, false);

  const idxDef = toolByName('index_questions')!;
  assert(
    idxDef.input.safeParse({
      file: 'E12345678',
      term: '2024-Fall',
      examKind: 'midterm',
      questions: [
        {
          number: '1',
          topic: 'K12345678',
          pattern: 'O12345678',
          points: 25,
          kind: 'calculation',
          summary: 'Sürekli akış türbininde entalpi ve iş hesabı.',
        },
      ],
    }).success,
  );
  // Invalid past_exam_questions.kind rejected by schema before hitting Postgres CHECK
  assertEquals(
    idxDef.input.safeParse({
      file: 'E12345678',
      questions: [{ number: '1', topic: 'K12345678', kind: 'essay', summary: 'Geçersiz tür' }],
    }).success,
    false,
  );

  const listDef = toolByName('list_past_questions')!;
  assert(listDef.input.safeParse({ topic: 'K12345678', pattern: 'O12345678' }).success);
});

// ---------------------------------------------------------------------------
// 3.8 Course rubric matching in get_state(about)
// ---------------------------------------------------------------------------
Deno.test('3.8 matchingCourseRubrics surfaces ME 202 rubric when about mentions "termo" or "ME 202"', () => {
  const snapshot = {
    context: {
      courses: [
        { id: 'c-thermo', name: 'Termodinamik' },
        { id: 'c-math', name: 'Diferansiyel Denklemler' },
      ],
      topics: [],
      tasks: [],
      exams: [],
    },
    courseCodes: new Map([
      ['c-thermo', 'ME 202'],
      ['c-math', 'MATH 212'],
    ]),
    courseRubrics: new Map([
      ['c-thermo', { markdown: 'Her çözümde birim ve şema zorunlu.', updatedAt: '2026-12-07T00:00:00Z' }],
      ['c-math', { markdown: 'Başlangıç koşullarını açıkça yerine koy.', updatedAt: '2026-12-07T00:00:00Z' }],
    ]),
    pointed: [],
  } as unknown as StudentSnapshot;

  assertEquals(matchingCourseRubrics({ snapshot, question: 'termo vize hazırlığı' }), ['c-thermo']);
  assertEquals(matchingCourseRubrics({ snapshot, question: 'ME202 soru çözümü' }), ['c-thermo']);
  assertEquals(matchingCourseRubrics({ snapshot, question: 'MATH 212 Ch6' }), ['c-math']);
  assertEquals(matchingCourseRubrics({ snapshot, question: 'Genel haftalık plan' }), []);
});

// ---------------------------------------------------------------------------
// 4.1 Topic briefing exact 3 pre-questions
// ---------------------------------------------------------------------------
Deno.test('4.1 set_topic_briefing requires exactly 3 preQuestions (2 and 4 rejected)', () => {
  assertEquals(
    TopicBriefingInputSchema.safeParse({
      topic: 'K12345678',
      markdown: '## Kapsam\nEntropi temel prensipleri.',
      preQuestions: ['Soru 1?', 'Soru 2?'],
    }).success,
    false,
  );
  assertEquals(
    TopicBriefingInputSchema.safeParse({
      topic: 'K12345678',
      markdown: '## Kapsam\nEntropi temel prensipleri.',
      preQuestions: ['Soru 1?', 'Soru 2?', 'Soru 3?', 'Soru 4?'],
    }).success,
    false,
  );
  assertEquals(
    TopicBriefingInputSchema.safeParse({
      topic: 'K12345678',
      markdown: '## Kapsam\nEntropi temel prensipleri.',
      preQuestions: ['Tersinir süreç nedir?', 'Clausius eşitsizliği ne söyler?', 'İzentropik süreç ne zaman gerçekleşir?'],
    }).success,
    true,
  );
});

// ---------------------------------------------------------------------------
// 4.2 Feynman review history fields (preQuestionCheck, closedSinceLast, stillMissing)
// ---------------------------------------------------------------------------
Deno.test('4.2 Feynman review schemas accept optional preQuestionCheck, closedSinceLast, stillMissing & attachmentIds', () => {
  const draft = FeynmanReviewDraftSchema.safeParse({
    coverage: 82,
    covered: ['Carnot çevrimi adımları doğru.'],
    missing: [{ point: 'Tersinmezlik hesabı', why: 'Sınavda entropi üretimi soruluyor.', major: true }],
    misconceptions: [],
    suggestedMistakes: [],
    nextStep: 'Entropi üretimi üzerine 2 soru çöz.',
    preQuestionCheck: [
      { question: 'Tersinir süreç nedir?', studentAnswer: 'Sürtünmesiz süreç', verdict: 'partial', note: 'Yarı-statik şartı da gerekli.' },
    ],
    closedSinceLast: ['Kelvin dönüşümü kuralı'],
    stillMissing: ['Tersinmezlik hesabı'],
  });
  assert(draft.success, draft.success ? '' : draft.error.message);

  // K10 backward compatibility: omitting all three optional arrays still parses cleanly
  const minimal = FeynmanReviewArtifactSchema.safeParse({
    kind: 'feynman_review',
    id: '00000000-0000-4000-8000-0000000000f1',
    topicId: '00000000-0000-4000-8000-0000000000f2',
    taskId: null,
    coverage: 70,
    covered: ['Temel tanım'],
    missing: [],
    misconceptions: [],
    suggestedMistakes: [],
    nextStep: 'Devam et.',
    attachmentIds: ['00000000-0000-4000-8000-000000000001'],
  });
  assert(minimal.success, minimal.success ? '' : minimal.error.message);
});

// ---------------------------------------------------------------------------
// 4.3 Cards: situation_action type & manage_cards approve/edit
// ---------------------------------------------------------------------------
Deno.test('4.3 situation_action cardType & manage_cards approve/edit schemas work cleanly', () => {
  assert(CardTypeSchema.safeParse('situation_action').success);
  assertEquals(kindOfCardType('situation_action'), 'basic');
  assertEquals(CARD_TYPE_LABELS.situation_action, 'Durum → Eylem');

  const manageDef = toolByName('manage_cards')!;
  assert(
    manageDef.input.safeParse({
      approve: ['C12345678'],
      edit: [
        {
          card: 'C12345678',
          front: 'Durum: Sabit hacimli kapalı sistemde ısı geçişi soruluyor.',
          back: 'Ne yapılır / nasıl yapılır: W = 0 al, Q = ΔU = m c_v ΔT yaz. · Olası hata: c_p kullanmak.',
          cardType: 'situation_action',
        },
      ],
    }).success,
  );
  assertEquals(overlapOf(['c1', 'c2'], ['c2', 'c3']), ['c2']);
});

// ---------------------------------------------------------------------------
// 4.4 Open-book exam pack compiler & two-pass TOC PDF
// ---------------------------------------------------------------------------
Deno.test('4.4 compileExamPackTopic includes ONLY Doğrusu mistake corrections and lists missing sections', () => {
  const topic1 = compileExamPackTopic(
    {
      topicId: 'k1',
      topicHandle: 'K11111111',
      title: 'Kontrol Hacimleri',
      chapter: 'Ch5',
      weekNumber: 5,
      briefing: {
        markdown: 'Kütle ve enerji dengesi esasları.',
        preQuestions: ['Soru 1?', 'Soru 2?', 'Soru 3?'],
      },
      conceptNotes: [{ title: 'Ch5 Konsept', body: 'Sürekli akışta $\\dot{m}_{\\text{in}} = \\dot{m}_{\\text{out}}$.' }],
      feynmanNotes: [],
      patterns: [
        {
          id: 'p1',
          handle: 'O11111111',
          topicId: 'k1',
          topicTitle: 'Kontrol Hacimleri',
          title: 'Türbin enerji dengesi',
          steps: ['Giriş-çıkış durumlarını tablodan oku', 'İşi entalpi farkından bul'],
          formulas: ['\\dot{W} = \\dot{m}(h_1 - h_2)'],
          traps: ['Birim kJ/kg ile kW karışmasın'],
          position: 0,
        },
      ],
      formulaSheets: [],
      mistakeCorrections: ['Sistemden çıkan ısı her zaman negatif işaretlidir.'],
    },
    EXAM_PACK_INCLUDES,
  );

  assertEquals(topic1.included, ['briefings', 'concept_notes', 'pattern_sheets', 'mistake_corrections']);
  assertEquals(topic1.missing, ['feynman_notes', 'formula_sheets']);
  assert(topic1.markdown.includes('## Hata Defteri — Doğrusu'));
  assert(topic1.markdown.includes('Sistemden çıkan ısı her zaman negatif işaretlidir.'));
});

Deno.test('4.4 renderExamPackPdf produces two-pass PDF with real page-numbered TOC and each topic on a new page', async () => {
  const sections = [
    {
      title: 'Kontrol Hacimleri (Ch5)',
      subtitle: 'Ch5 · Hafta 5',
      markdown: [
        '## Konu Brifingi',
        'Sürekli akışta kütle ve enerji dengesi: $\\dot{Q} - \\dot{W} = \\dot{m}(h_2 - h_1)$.',
        '',
        ...Array.from({ length: 28 }, (_, i) => `- Enerji dengesi maddesi ${i + 1}: entalpi ve hız terimlerini kontrol et.`),
      ].join('\n'),
    },
    {
      title: 'İkinci Yasa ve Entropi (Ch6)',
      subtitle: 'Ch6 · Hafta 6',
      markdown: '## Hata Defteri — Doğrusu\n\n- Carnot veriminde sıcaklıklar mutlaka Kelvin cinsinden yazılır.',
    },
    {
      title: 'Carnot ve Rankine Çevrimleri (Ch7)',
      subtitle: 'Ch7 · Hafta 7',
      markdown: '## Soru Örüntüleri\n\n1. Çevrim noktalarını $T$-$s$ diyagramında işaretle.\n2. Net işi ve ısıl verimi hesapla.',
    },
  ];

  const standard = await renderExamPackPdf({
    title: 'ME 202 — Quiz 2 · Sınav Paketi',
    subtitle: 'Rondelet · Açık kitap sınav paketi',
    language: 'tr',
    layout: 'standard',
    sections,
  });

  assertEquals(new TextDecoder().decode(standard.bytes.slice(0, 5)), '%PDF-');
  const loaded = await PDFDocument.load(standard.bytes);
  assertEquals(loaded.getPageCount(), standard.pages);
  assertEquals(standard.toc.length, 3);
  // Page 1 is cover + TOC; Topic 1 starts on page 2; Topic 2 starts AFTER Topic 1 (which spans >= 1 page)
  assertEquals(standard.toc[0]!.page, 2);
  assert(standard.toc[1]!.page > standard.toc[0]!.page, JSON.stringify(standard.toc));
  assert(standard.toc[2]!.page > standard.toc[1]!.page, JSON.stringify(standard.toc));
  assert(standard.pages >= standard.toc[2]!.page, JSON.stringify(standard));

  // Print layout (monochrome ink-saving) also builds cleanly with identical pagination
  const print = await renderExamPackPdf({
    title: 'ME 202 — Quiz 2 · Sınav Paketi (Baskı)',
    subtitle: 'Rondelet · Açık kitap sınav paketi (baskı)',
    language: 'tr',
    layout: 'print',
    sections,
  });
  assertEquals(new TextDecoder().decode(print.bytes.slice(0, 5)), '%PDF-');
  const loadedPrint = await PDFDocument.load(print.bytes);
  assertEquals(loadedPrint.getPageCount(), print.pages);
  assertEquals(print.toc.length, 3);
  assertEquals(print.toc[0]!.page, 2);
});
