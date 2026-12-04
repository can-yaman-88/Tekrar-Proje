import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { formatExamBriefLine } from '../assistant-chat/tools/materials.ts';
import type { CandidateExam } from '../daily-checkin/planner.ts';
import { resolveDateChoice } from './dates.ts';
import { McpToolError } from './errors.ts';
import {
  findDuplicateExam,
  normalizeExamKey,
  planExamPrepShift,
} from './tools-exams-topics.ts';
import { toolByName } from './tools.ts';

const TODAY = '2026-12-04';

Deno.test('daily_note K11: tarih/daysAhead çakışması AMBIGUOUS_DATE, geçersiz tarih INVALID_PARAMS, gelecek tarih geçerli', () => {
  assertEquals(resolveDateChoice({ date: '2026-12-10' }, TODAY), '2026-12-10');
  assertEquals(resolveDateChoice({ daysAhead: 6 }, TODAY), '2026-12-10');

  const ambig = assertThrows(
    () => resolveDateChoice({ date: '2026-12-10', daysAhead: 6 }, TODAY),
    McpToolError,
  );
  assertEquals(ambig.code, 'AMBIGUOUS_DATE');

  const badDate = assertThrows(
    () => resolveDateChoice({ date: '2026-02-30' }, TODAY),
    McpToolError,
  );
  assertEquals(badDate.code, 'INVALID_PARAMS');
});

Deno.test('manage_exams DUPLICATE_EXAM: (course, date, lower(trim(title))) eşleşmesini yakalar', () => {
  const existing = [
    { id: 'e1', courseId: 'c1', examDate: '2026-11-28', title: 'Midterm 2' },
    { id: 'e2', courseId: 'c2', examDate: '2026-11-28', title: 'Vize 2' },
  ];

  assertEquals(normalizeExamKey('c1', '2026-11-28', '  MIDTERM 2 '), normalizeExamKey('c1', '2026-11-28', 'Midterm 2'));
  assertEquals(
    findDuplicateExam(existing, { courseId: 'c1', examDate: '2026-11-28', title: ' midterm 2 ' })?.id,
    'e1',
  );
  assertEquals(
    findDuplicateExam(existing, { courseId: 'c2', examDate: '2026-11-28', title: 'VİZE 2' })?.id,
    'e2',
  );
  // Updating the same exam row does not collide with itself.
  assertEquals(
    findDuplicateExam(existing, { courseId: 'c1', examDate: '2026-11-28', title: 'Midterm 2', excludeExamId: 'e1' }),
    null,
  );
  // Different date or course is not a duplicate.
  assertEquals(
    findDuplicateExam(existing, { courseId: 'c1', examDate: '2026-11-29', title: 'Midterm 2' }),
    null,
  );
  assertEquals(
    findDuplicateExam(existing, { courseId: 'c2', examDate: '2026-11-28', title: 'Midterm 2' }),
    null,
  );
});

Deno.test('manage_exams shiftPrepWork: varsayılan false uyarır; true sabit olmayanları öne taşır', () => {
  const tasks = [
    {
      id: 't-sprint',
      topicId: 'k1',
      title: 'Vize sprint seti',
      type: 'mock_exam' as const,
      status: 'pending' as const,
      dueDate: '2026-12-09',
      source: 'exam_cram' as const,
      originExamId: 'ex-1',
      pinned: false,
    },
    {
      id: 't-pin',
      topicId: 'k1',
      title: 'Sabit tekrar',
      type: 'spaced_review' as const,
      status: 'pending' as const,
      dueDate: '2026-12-08',
      source: 'spaced_repetition' as const,
      originExamId: null,
      pinned: true,
    },
    {
      id: 't-eve-new',
      topicId: 'k-new',
      title: 'Yeni konu öğrenme',
      type: 'concept_note' as const,
      status: 'pending' as const,
      dueDate: '2026-12-07',
      source: 'ai_weekly_plan' as const,
      originExamId: null,
      pinned: false,
    },
  ];

  // shiftPrepWork: false -> warns without moving
  const warnOnly = planExamPrepShift({
    examId: 'ex-1',
    examTitle: 'MATH 212 Midterm 2',
    examTopicIds: ['k1'],
    newDate: '2026-12-08',
    today: TODAY,
    tasks,
    shiftPrepWork: false,
    noNewTopicBeforeExam: true,
    courseTopicIds: new Set(['k1', 'k-new']),
    untouchedTopicIds: new Set(['k-new']),
  });
  assertEquals(warnOnly.reschedules, []);
  assertEquals(warnOnly.warnings.some((w) => w.includes('Vize sprint seti')), true);
  assertEquals(warnOnly.warnings.some((w) => w.includes('Sabit tekrar')), true);
  assertEquals(warnOnly.warnings.some((w) => w.includes('noNewTopicBeforeExam')), true);

  // shiftPrepWork: true -> moves unpinned before newDate, warns & leaves pinned untouched
  const shifted = planExamPrepShift({
    examId: 'ex-1',
    examTitle: 'MATH 212 Midterm 2',
    examTopicIds: ['k1'],
    newDate: '2026-12-08',
    today: TODAY,
    tasks,
    shiftPrepWork: true,
  });
  assertEquals(shifted.reschedules.length, 1);
  assertEquals(shifted.reschedules[0]?.taskId, 't-sprint');
  assert((shifted.reschedules[0]?.dueInDays ?? 99) < 4, 'moved strictly before 2026-12-08');
  assert((shifted.reschedules[0]?.dueInDays ?? -1) >= 0, 'not moved before today');
  assertEquals(shifted.warnings.some((w) => w.includes('Sabit tekrar') && w.includes('sabitlenmiş')), true);
});

Deno.test('formatExamBriefLine: açık kitap, izinli kaynak ve puan tablosu toplamını yazar', () => {
  const exam: CandidateExam = {
    id: 'ex-1',
    courseId: 'c1',
    title: 'ME 202 Quiz 2',
    examDate: '2026-12-12',
    durationMinutes: 90,
    location: 'AB.3',
    format: { openBook: true, allowedMaterials: 'Termodinamik tabloları', calculator: true },
    pointTable: [
      { label: 'Q1', points: 35 },
      { label: 'Q2', points: 65 },
    ],
  };
  const brief = formatExamBriefLine(exam);
  assert(brief !== null);
  assert(brief.includes('açık kitap'));
  assert(brief.includes('90 dk'));
  assert(brief.includes('AB.3'));
  assert(brief.includes('Termodinamik tabloları'));
  assert(brief.includes('100 puan'));

  const bare: CandidateExam = { id: 'ex-2', courseId: 'c1', title: 'Sade Sınav', examDate: '2026-12-15' };
  assertEquals(formatExamBriefLine(bare), null);
});

Deno.test('daily_note K3 hybrid guard: get salt okunur, yazan eylemler yazma izni ister', () => {
  const def = toolByName('daily_note');
  assert(def !== undefined);
  assertEquals(def.writes, true);
  assertEquals(def.readOnlyArgs?.({ action: 'get', date: '2026-12-10', checkPlan: true }), true);
  assertEquals(def.readOnlyArgs?.({ action: 'create', date: '2026-12-10', checkPlan: true }), false);
  assertEquals(def.readOnlyArgs?.({ action: 'set_section', date: '2026-12-10', section: 'Plan', sectionMarkdown: 'x', checkPlan: true }), false);
});
