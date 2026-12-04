import { assert, assertEquals } from 'jsr:@std/assert@1';
import { CheckinProposalSchema, EMPTY_CHECKIN_PROPOSAL } from '../../_shared/contracts/assistant.contract.ts';
import { CheckinExtractionSchema } from '../../_shared/contracts/daily-checkin.contract.ts';
import { describePlan } from '../../daily-checkin/describe.ts';
import { type CandidateTask, type CandidateTopic, planCheckinEffects } from '../../daily-checkin/planner.ts';
import {
  emptyExtraction,
  extractionFor,
  planChangesAnything,
  plannerAskFor,
  referencedIds,
  stabilizeNewTaskIds,
} from './checkin-engine.ts';

const TODAY = '2026-10-15';
const TOPIC = 'a0000000-0000-4000-8000-000000000001';
const TASK = '70000000-0000-4000-8000-000000000001';
const COURSE = 'c0000000-0000-4000-8000-000000000001';

const topic: CandidateTopic = {
  id: TOPIC,
  courseId: COURSE,
  title: 'Carnot Çevrimi',
  courseName: 'Termodinamik',
  weekNumber: 3,
  position: 1,
  srs: { easeFactor: 2.5, intervalDays: 0, repetitions: 0 },
  loopSteps: [],
};
const task: CandidateTask = {
  id: TASK,
  topicId: TOPIC,
  title: 'Carnot — 10 soruluk sınavı çöz',
  type: 'quiz',
  status: 'pending',
  dueDate: TODAY,
  targetCount: 10,
  completedCount: 0,
  estimatedMinutes: 30,
  instructions: null,
  source: 'ai_weekly_plan',
  parentTaskId: null,
  originExamId: null,
  isPriority: false,
};

Deno.test('boş bir check-in çıkarımı şemanın tamamını karşılar ve hiçbir şey yapmaz', () => {
  const empty = emptyExtraction('Asistan değişikliği');
  assert(CheckinExtractionSchema.safeParse(empty).success);
  assertEquals(empty.summary, 'Asistan değişikliği');
  assertEquals(empty.undoPreviousReport, false);
  assertEquals(empty.taskOutcomes, []);
  const plan = planCheckinEffects({ logDate: TODAY, extraction: empty, tasks: [task], topics: [topic] });
  assertEquals(planChangesAnything(plan), false, 'asistanın komutu hiçbir işi yapılmış saymaz');
});

Deno.test('asistanın işlemleri check-in planlayıcısından geçer: taşıma kayıt altına alınır', () => {
  const extraction = extractionFor(
    { ...EMPTY_CHECKIN_PROPOSAL, taskReschedules: [{ taskId: TASK, dueInDays: 2 }] },
    'Carnot sınavını cumartesiye al',
  );
  const plan = planCheckinEffects({ logDate: TODAY, extraction, tasks: [task], topics: [topic] });
  assert(planChangesAnything(plan));
  assert(plan.taskMoves.some((move) => move.task_id === TASK) || plan.newTasks.length > 0);
  assertEquals(plan.taskUpdates.filter((update) => update.new_status === 'completed'), []);
  const lines = describePlan({ plan, logDate: TODAY, tasks: [task], topics: [topic], courses: [], exams: [] });
  assert(lines.length > 0);
});

Deno.test('uydurulan bir görev planlayıcıda düşer, hiçbir şey değişmez', () => {
  const extraction = extractionFor(
    { ...EMPTY_CHECKIN_PROPOSAL, taskReschedules: [{ taskId: 'T99', dueInDays: 1 }] },
    'Olmayan görev',
  );
  const plan = planCheckinEffects({ logDate: TODAY, extraction, tasks: [task], topics: [topic] });
  assertEquals(planChangesAnything(plan), false);
  assert(plan.droppedReferences > 0);
});

Deno.test('işlemlerin andığı bütün id\'ler bulunur, tutamaçlar ve metinler değil', () => {
  const ids = referencedIds({
    ...EMPTY_CHECKIN_PROPOSAL,
    taskReschedules: [{ taskId: TASK, dueInDays: 1 }],
    courseHolds: [{ courseIds: [COURSE, 'D3'], mode: 'pause', fromDaysAhead: 0, untilDaysAhead: 6 }],
    taskBreakdowns: [{ taskId: 'T4', steps: ['70000000-0000-4000-8000-000000000009 adlı adım'] }],
  });
  assertEquals(ids.sort(), [COURSE, TASK].sort());
});

const OTHER = 'a0000000-0000-4000-8000-000000000002';

Deno.test('addWork planlayıcının kendi işlemlerine çevrilir: döngü adımı, ek soru, karışık set', () => {
  const ask = plannerAskFor(
    {
      ...EMPTY_CHECKIN_PROPOSAL,
      addWork: [
        { kind: 'review', topicIds: [TOPIC, OTHER, TOPIC], dueInDays: 0, problemCount: null },
        { kind: 'problems', topicIds: [TOPIC], dueInDays: 1, problemCount: 20 },
        { kind: 'mixed_set', topicIds: [TOPIC, OTHER], dueInDays: 0, problemCount: null },
      ],
      examPlans: [{ examId: 'e1', keepExisting: true }, { examId: 'e2', keepExisting: false }],
    },
    'Bugüne kimya ekle',
    [topic],
  );
  assertEquals(ask.extraction.studySteps.map((s) => [s.topicId, s.step, s.dueInDays]), [
    [TOPIC, 'review', 0],
    [OTHER, 'review', 0],
  ]);
  assertEquals(ask.extraction.plannedWork.map((w) => [w.topicId, w.title, w.problemCount, w.isHomework, w.dueInDays]), [
    [TOPIC, 'Carnot Çevrimi: 20 ek soru', 20, false, 1],
  ]);
  assertEquals(ask.mixedSetRequests, [{ topicIds: [TOPIC, OTHER], problemCount: null, dueInDays: 0 }]);
  assertEquals(ask.extraction.examPlans, [{ examId: 'e1' }, { examId: 'e2' }]);
  assertEquals(ask.addOnlySprintExamIds, ['e1']);
  assert(CheckinExtractionSchema.safeParse(ask.extraction).success);
});

Deno.test('addWork ek soruları planlayıcıdan geçer: öğrencinin kendi işi olarak istenen güne', () => {
  const ask = plannerAskFor(
    { ...EMPTY_CHECKIN_PROPOSAL, addWork: [{ kind: 'problems', topicIds: [TOPIC], dueInDays: 0, problemCount: null }] },
    'Ek soru',
    [topic],
  );
  const plan = planCheckinEffects({ logDate: TODAY, extraction: ask.extraction, tasks: [task], topics: [topic] });
  assertEquals(plan.newTasks.map((t) => [t.title, t.type, t.source, t.due_date, t.target_count]), [
    ['Carnot Çevrimi: 10 ek soru', 'problem_set', 'manual', TODAY, 10],
  ]);
});

Deno.test('addWork öncesinden kalan bir öneri kartı hâlâ okunur', () => {
  const stored = { ...EMPTY_CHECKIN_PROPOSAL, examPlans: [{ examId: 'e1' }] } as Record<string, unknown>;
  delete stored.addWork;
  const parsed = CheckinProposalSchema.parse(stored);
  assertEquals(parsed.addWork, []);
  assertEquals(parsed.examPlans, [{ examId: 'e1', keepExisting: false }]);
});

Deno.test('a new task never takes the id of a row the context did not load (a skipped twin from earlier today)', async () => {
  const ask = plannerAskFor(
    { ...EMPTY_CHECKIN_PROPOSAL, addWork: [{ kind: 'problems', topicIds: [TOPIC], dueInDays: 0, problemCount: null }] },
    'Ek soru',
    [topic],
  );
  const planOf = () => planCheckinEffects({ logDate: TODAY, extraction: ask.extraction, tasks: [task], topics: [topic] });

  // Same request, same day: the same id (dry_run === apply).
  const first = planOf();
  const second = planOf();
  await stabilizeNewTaskIds(first, [topic], [task], 'u1', TODAY);
  await stabilizeNewTaskIds(second, [topic], [task], 'u1', TODAY);
  const stableId = first.newTasks[0]!.id;
  assertEquals(second.newTasks[0]!.id, stableId);

  // The table already holds that id (the earlier twin was skipped, so the context left it out): another id.
  const third = planOf();
  const asked: string[][] = [];
  await stabilizeNewTaskIds(third, [topic], [task], 'u1', TODAY, async (ids) => {
    asked.push(ids);
    return new Set(ids.filter((id) => id === stableId));
  });
  assert(third.newTasks[0]!.id !== stableId);
  assertEquals(asked.length, 2, 'asked once, salted, asked again');
  assertEquals(third.newTasks[0]!.id.length, 36);
});
