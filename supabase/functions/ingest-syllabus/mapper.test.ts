import { assertEquals } from 'jsr:@std/assert@1';
import type { SyllabusExtraction } from '../_shared/contracts/syllabus.contract.ts';
import { mapSyllabus, mergeInto } from './mapper.ts';
import { cutWarning, MAX_CHARS } from './prompt.ts';

const TODAY = '2026-09-22';

const extraction = (over: Partial<SyllabusExtraction>): SyllabusExtraction => ({
  course: { name: 'Thermodynamics', code: 'ME 204', termStartDate: null },
  topics: [],
  exams: [],
  deadlines: [],
  ...over,
});

Deno.test('normalises topics: trims, de-duplicates, positions within a week', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({
      topics: [
        { title: '  First   law  ', weekNumber: 4, isStudyContent: true },
        { title: 'FIRST LAW', weekNumber: 4, isStudyContent: true },
        { title: 'Entropy', weekNumber: 4, isStudyContent: true },
        { title: 'Carnot cycle', weekNumber: 99, isStudyContent: true },
      ],
    }),
    TODAY,
  );
  assertEquals(payload?.topics, [
    { title: 'First law', week_number: 4, position: 0, in_study_cycle: true },
    { title: 'Entropy', week_number: 4, position: 1, in_study_cycle: true },
    { title: 'Carnot cycle', week_number: null, position: 0, in_study_cycle: true },
  ]);
  assertEquals(warnings.includes('1 tekrar eden konu atlandı.'), true);
});

Deno.test('drops exams with unusable or implausible dates', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({
      exams: [
        { kind: 'midterm', title: 'Midterm 1', date: '2026-11-04', weekNumber: null, weightPercent: 30, coversWeeks: [1, 2, 99] },
        { kind: 'final', title: 'Final', date: 'TBA', weekNumber: null, weightPercent: 40, coversWeeks: [] },
        { kind: 'quiz', title: 'Quiz 1', date: '2019-03-01', weekNumber: null, weightPercent: 5, coversWeeks: [] },
        { kind: 'quiz', title: 'Quiz 2', date: '2026-10-01', weekNumber: null, weightPercent: 500, coversWeeks: [] },
      ],
    }),
    TODAY,
  );
  assertEquals(payload?.exams.map((e) => e.title), ['Midterm 1', 'Quiz 2']);
  assertEquals(payload?.exams[0]?.topic_weeks, [1, 2]);
  assertEquals(payload?.exams[1]?.weight_percent, null); // 500% is not a weight
  assertEquals(warnings.length >= 2, true);
});

Deno.test('a missing course name fails the ingestion', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({ course: { name: '   ', code: null, termStartDate: null } }),
    TODAY,
  );
  assertEquals(payload, null);
  assertEquals(warnings, ['Ders adı okunamadı.']);
});

Deno.test('hafta numarasıyla verilen sınav o haftanın pazarına konur', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({
      // 1. hafta 28 Eylül 2026 pazartesi; 8. hafta 16 Kasım pazartesi, pazarı 22 Kasım.
      course: { name: 'Termodinamik', code: 'ME 204', termStartDate: '2026-09-28' },
      exams: [
        { kind: 'midterm', title: 'Vize 1', date: null, weekNumber: 8, weightPercent: 30, coversWeeks: [] },
      ],
    }),
    TODAY,
  );
  assertEquals(payload?.exams[0]?.exam_date, '2026-11-22');
  assertEquals(payload?.course.term_start_date, '2026-09-28');
  assertEquals(warnings.some((w) => w.includes('8. haftanın pazarına')), true);
});

Deno.test('dönem başlangıcı bilinmeden hafta numarası tarih üretmez', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({
      exams: [{ kind: 'final', title: 'Final', date: null, weekNumber: 14, weightPercent: 40, coversWeeks: [] }],
    }),
    TODAY,
  );
  assertEquals(payload?.exams, []);
  assertEquals(warnings.some((w) => w.includes('dönem başlangıcı bilinmiyor')), true);
});

Deno.test('laboratuvar satırları hiç içeri alınmaz ve uyarı üretmez', () => {
  const { payload, warnings } = mapSyllabus(
    extraction({
      exams: [
        { kind: 'lab', title: 'Laboratory Experiments', date: null, weekNumber: null, weightPercent: 10, coversWeeks: [] },
        { kind: 'other', title: 'Lab Reports', date: null, weekNumber: null, weightPercent: 5, coversWeeks: [] },
        { kind: 'midterm', title: 'Vize 1', date: '2026-11-04', weekNumber: null, weightPercent: 30, coversWeeks: [] },
      ],
    }),
    TODAY,
  );
  assertEquals(payload?.exams.map((e) => e.title), ['Vize 1']);
  assertEquals(warnings.some((w) => w.toLowerCase().includes('lab')), false);
});

Deno.test('hiç sınav tarihi çıkmazsa elle girme önerilir', () => {
  const { warnings } = mapSyllabus(
    extraction({
      exams: [{ kind: 'final', title: 'Final', date: null, weekNumber: null, weightPercent: 40, coversWeeks: [] }],
    }),
    TODAY,
  );
  assertEquals(warnings.some((w) => w.includes('elle ekleyebilirsin')), true);
});

Deno.test('içeriksiz haftalar döngü dışı başlar: modelin kararı, bariz başlıklarla birlikte', () => {
  const { payload } = mapSyllabus(
    extraction({
      topics: [
        { title: 'Dersin tanıtımı', weekNumber: 1, isStudyContent: true },
        { title: 'Introduction to Thermodynamics', weekNumber: 1, isStudyContent: true },
        { title: 'Giriş: temel kavramlar', weekNumber: 2, isStudyContent: true },
        { title: 'Ara Sınav', weekNumber: 8, isStudyContent: true },
        { title: 'MIDTERM EXAM 1', weekNumber: 8, isStudyContent: true },
        { title: '29 Ekim Cumhuriyet Bayramı', weekNumber: 5, isStudyContent: true },
        { title: 'Proje sunumları', weekNumber: 14, isStudyContent: false },
        { title: 'Entropy', weekNumber: 4, isStudyContent: true },
      ],
    }),
    TODAY,
  );
  assertEquals(
    payload?.topics.map((t) => [t.title, t.in_study_cycle]),
    [
      ['Dersin tanıtımı', false],
      ['Introduction to Thermodynamics', true],
      ['Giriş: temel kavramlar', true],
      ['Ara Sınav', false],
      ['MIDTERM EXAM 1', false],
      ['29 Ekim Cumhuriyet Bayramı', false],
      ['Proje sunumları', false],
      ['Entropy', true],
    ],
  );
});

Deno.test('hand-ins wait for the student, undated ones too; labs are left out', () => {
  const { findings, payload } = mapSyllabus(
    extraction({
      course: { name: 'Statics', code: null, termStartDate: '2026-09-28' },
      deadlines: [
        { kind: 'homework', title: ' Homework 1 ', date: '2026-10-12', weekNumber: null, weightPercent: 5 },
        { kind: 'homework', title: 'HOMEWORK 1', date: '2026-10-12', weekNumber: null, weightPercent: 5 },
        { kind: 'project', title: 'Project proposal', date: null, weekNumber: 6, weightPercent: null },
        { kind: 'project', title: 'Final report', date: 'end of term', weekNumber: null, weightPercent: 900 },
        { kind: 'homework', title: 'Lab report 2', date: '2026-10-20', weekNumber: null, weightPercent: null },
        { kind: 'homework', title: 'Homework 9', date: '2019-10-20', weekNumber: null, weightPercent: null },
      ],
    }),
    TODAY,
  );
  assertEquals(findings.deadlines, [
    { kind: 'homework', title: 'Homework 1', date: '2026-10-12', estimated: false, weightPercent: 5 },
    { kind: 'project', title: 'Project proposal', date: '2026-11-08', estimated: true, weightPercent: null },
    { kind: 'project', title: 'Final report', date: null, estimated: false, weightPercent: null },
    { kind: 'homework', title: 'Homework 9', date: null, estimated: false, weightPercent: null },
  ]);
  assertEquals(payload?.exams, []);
});

Deno.test('with review the exams go to the student first, and none is written', () => {
  const exams: SyllabusExtraction['exams'] = [
    { kind: 'midterm', title: 'Midterm 1', date: '2026-11-04', weekNumber: null, weightPercent: 30, coversWeeks: [1, 2] },
    { kind: 'final', title: 'Final', date: null, weekNumber: null, weightPercent: 40, coversWeeks: [] },
  ];
  const reviewed = mapSyllabus(extraction({ exams }), TODAY, { review: true });
  assertEquals(reviewed.payload?.exams, []);
  assertEquals(reviewed.findings.exams.map((exam) => [exam.title, exam.date, exam.topicWeeks]), [['Midterm 1', '2026-11-04', [1, 2]], ['Final', null, []]]);
  assertEquals(reviewed.warnings.some((warning) => warning.includes('Final')), false);

  const direct = mapSyllabus(extraction({ exams }), TODAY);
  assertEquals(direct.payload?.exams.map((exam) => exam.title), ['Midterm 1']);
  assertEquals(direct.warnings.some((warning) => warning.includes('"Final" için tarih okunamadı')), true);
});

Deno.test('a document longer than what is read says so', () => {
  assertEquals(cutWarning('a'.repeat(MAX_CHARS)), null);
  assertEquals(cutWarning('a'.repeat(MAX_CHARS * 2))?.includes('yüzde 50'), true);
});

Deno.test('a course that is there keeps its name, and the new topics come after the ones it has', () => {
  const read = () =>
    mapSyllabus(
      extraction({
        course: { name: 'ME 201 Statics', code: 'ME201', termStartDate: null },
        topics: [
          { title: 'Vektörler', weekNumber: 1, isStudyContent: true },
          { title: 'Birimler', weekNumber: 1, isStudyContent: true },
          { title: 'Denge', weekNumber: 2, isStudyContent: true },
        ],
      }),
      '2026-09-23',
    ).payload!;
  const target = { name: 'Statik', code: 'ME 201', lastPositions: new Map<number | null, number>([[1, 2]]) };

  const picked = read();
  mergeInto(picked, target, true);
  assertEquals([picked.course.name, picked.course.code], ['Statik', 'ME 201']);
  assertEquals(picked.topics.map((topic) => [topic.week_number, topic.position]), [[1, 3], [1, 4], [2, 0]]);

  const matched = read();
  mergeInto(matched, target, false);
  assertEquals([matched.course.name, matched.course.code], ['Statik', 'ME201']);
});
