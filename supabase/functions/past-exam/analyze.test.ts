import { assert, assertEquals } from 'jsr:@std/assert@1';
import { analyzePrompt, cleanQuestions, paperFields, topicHandles } from './analyze.ts';

const TOPICS = [
  { id: 'b0000000-0000-4000-8000-000000000002', title: 'Kondansatörler', week_number: 4, position: 0 },
  { id: 'a0000000-0000-4000-8000-000000000001', title: 'Gauss yasası', week_number: 2, position: 0 },
  { id: 'c0000000-0000-4000-8000-000000000003', title: 'Tanıtım', week_number: null, position: 0 },
];

Deno.test('topicHandles: syllabus order, and back from a handle', () => {
  const handles = topicHandles(TOPICS);
  assertEquals(handles.lines, ['K1 | hafta 2 | Gauss yasası', 'K2 | hafta 4 | Kondansatörler', 'K3 | - | Tanıtım']);
  assertEquals(handles.idOf('K2'), 'b0000000-0000-4000-8000-000000000002');
  assertEquals(handles.idOf('[k1]'), 'a0000000-0000-4000-8000-000000000001');
  assertEquals(handles.idOf('K9'), null);
  assertEquals(handles.idOf(null), null);
});

Deno.test('analyzePrompt: the paper inside its tag, topics listed', () => {
  const prompt = analyzePrompt({ filename: 'vize.pdf', courseName: 'Fizik II', topicLines: ['K1 | hafta 2 | Gauss'], text: 'Soru 1. ...' });
  assert(prompt.includes('COURSE: Fizik II'));
  assert(prompt.includes('K1 | hafta 2 | Gauss'));
  assert(prompt.includes('<paper>\nSoru 1. ...\n</paper>'));
  assert(analyzePrompt({ filename: 'x', courseName: null, topicLines: [], text: 't' }).includes('every topicId is null'));
});

Deno.test('cleanQuestions: numbers tidied and kept apart, bad values dropped', () => {
  const idOf = topicHandles(TOPICS).idOf;
  const cleaned = cleanQuestions(
    [
      { number: '1.', body: ' Bir kürenin akısını bulun. ', points: 20, kind: 'calculation', topicId: 'K1', concepts: ['Gauss yüzeyi', 'Gauss yüzeyi', ' akı '], page: 1 },
      { number: '1)', body: 'Aynı numara', points: -5, kind: 'calculation', topicId: 'K7', concepts: [], page: 0 },
      { number: '', body: 'ab', points: null, kind: 'open', topicId: null, concepts: [], page: null },
      { number: '3 a', body: 'İspatlayın.', points: 1500, kind: 'proof', topicId: 'K2', concepts: ['a', 'b c', 'd e', 'f g', 'h i'], page: 2 },
    ],
    idOf,
  );
  assertEquals(
    cleaned.map((q) => [q.position, q.number, q.body, q.points, q.topic_id, q.page]),
    [
      [0, '1', 'Bir kürenin akısını bulun.', 20, 'a0000000-0000-4000-8000-000000000001', 1],
      [1, '1-2', 'Aynı numara', null, null, null],
      [2, '3a', 'İspatlayın.', null, 'b0000000-0000-4000-8000-000000000002', 2],
    ],
  );
  assertEquals(cleaned[0]!.concepts, ['Gauss yüzeyi', 'akı']);
  assertEquals(cleaned[2]!.concepts, ['b c', 'd e', 'f g', 'h i']);
});

Deno.test('paperFields: the student\'s own name stays; else the paper\'s; else the file\'s', () => {
  const draft = { label: '2023 Güz Vize 1', examKind: 'midterm' as const, year: 2023 };
  assertEquals(paperFields(null, draft, 'vize.pdf'), { label: '2023 Güz Vize 1', exam_kind: 'midterm', exam_year: 2023 });
  assertEquals(
    paperFields({ label: 'Benim adım', exam_kind: 'final', exam_year: null }, draft, 'vize.pdf'),
    { label: 'Benim adım', exam_kind: 'final', exam_year: 2023 },
  );
  assertEquals(paperFields(null, { label: null, examKind: null, year: 1800 }, 'vize.pdf'), { label: 'vize.pdf', exam_kind: null, exam_year: null });
  assertEquals(paperFields(null, { label: '[Sayfa 1]', examKind: null, year: null }, 'vize.pdf').label, 'vize.pdf');
});
