import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { CheckinExtraction } from '../_shared/contracts/daily-checkin.contract.ts';
import { type CandidateTask, type CandidateTopic, planCheckinEffects } from './planner.ts';

const TODAY = '2026-10-05';
const srs = { easeFactor: 2.5, intervalDays: 6, repetitions: 2 };
/** These topics have been through their loop: what a report says about them is a review. */
const LOOP_DONE = ['feynman', 'quiz'] as const;

const topics: CandidateTopic[] = [
  { id: 'top-truss', courseId: 'c-statics', title: 'Trusses', courseName: 'Statics', weekNumber: 1, position: 0, srs, loopSteps: LOOP_DONE },
  { id: 'top-carnot', courseId: 'c-thermo', title: 'Carnot cycle', courseName: 'Thermodynamics', weekNumber: 2, position: 0, srs, loopSteps: LOOP_DONE },
  { id: 'top-gauss', courseId: 'c-phys', title: "Gauss's law", courseName: 'Physics 2', weekNumber: 2, position: 0, srs, loopSteps: LOOP_DONE },
];

const task = (id: string, topicId: string, over: Partial<CandidateTask> = {}): CandidateTask => ({
  id,
  topicId,
  title: `Task ${id}`,
  type: 'problem_set',
  status: 'pending',
  dueDate: TODAY,
  targetCount: 30,
  completedCount: 0,
  estimatedMinutes: 90,
  instructions: null,
  source: 'ai_weekly_plan',
  parentTaskId: null,
  originExamId: null,
  isPriority: false,
  ...over,
});

const tasks = [task('t-truss', 'top-truss'), task('t-carnot', 'top-carnot', { targetCount: 10 })];

type Outcome = CheckinExtraction['taskOutcomes'][number];
const outcome = (over: Partial<Outcome> & Pick<Outcome, 'taskId' | 'outcome'>): Outcome => ({
  problemsSolved: null,
  correctCount: null,
  weakDetail: null,
  weakResolved: false, weakConcrete: false,
  confidence: null,
  weakConcept: null,
  daysAgo: null,
  correctsEarlierReport: false,
  ...over,
});

const extraction = (over: Partial<CheckinExtraction>): CheckinExtraction => ({
  summary: 'ok',
  taskOutcomes: [],
  bulkOutcomes: [],
  topicStruggles: [],
  unmatchedMentions: [],
  attachmentTasks: [],
  advancedMaterialTopics: [],
  taskRemovals: [],
  plannedWork: [],
  studySteps: [],
  taskBreakdowns: [],
  dayClearances: [],
  reopenedWeekdays: [],
  capacityWaivers: [],
  capacityWaiverRemovals: [],
  dayBudgets: [],
  dayLoads: [],
  courseHolds: [],
  dayTargets: [],
  taskReschedules: [],
  taskEdits: [],
  taskGroups: [],
  taskNotes: [],
  timeLogs: [],
  examChanges: [],
  mistakeResolutions: [],
  extraWork: [],
  examResults: [],
  attachmentPlacements: [],
  priorities: [],
  examPlans: [],
  reminders: [],
  undoPreviousReport: false,
  taskUngroups: [],
  daySwaps: [],
  syllabusOrders: [],
  weekTidies: [],
  backlogActions: [],
  examScopes: [],
  infoRequests: [],
  ...over,
});

Deno.test('completed + failed: statuses, SM-2 and a remedial retry task', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        { taskId: 't-truss', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: null, confidence: 4, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
        { taskId: 't-carnot', outcome: 'failed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 3, confidence: 2, weakConcept: 'Carnot efficiency' , daysAgo: null, correctsEarlierReport: false },
      ],
    }),
  });

  assertEquals(plan.taskUpdates.map((u) => [u.task_id, u.new_status, u.problems_solved]), [
    ['t-truss', 'completed', 30],
    ['t-carnot', 'failed', 3],
  ]);
  const truss = plan.topicReviews.find((r) => r.topic_id === 'top-truss');
  assertEquals(truss?.repetitions, 3);
  assertEquals(truss?.interval_days, 15); // I(n) = I(n-1) × EF(previous) = 6 × 2.5
  const carnot = plan.topicReviews.find((r) => r.topic_id === 'top-carnot');
  assertEquals([carnot?.repetitions, carnot?.interval_days, carnot?.next_review_on], [0, 1, '2026-10-06']);

  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.rescheduled_from_task_id, 't-carnot');
  assertEquals(plan.newTasks[0]?.target_count, 7);
  assertEquals(plan.newTasks[0]?.due_date, '2026-10-06');
});

Deno.test('döngüdeki konunun adımı rapor edilince takvim oynamaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-feynman', 'top-truss', { type: 'feynman', targetCount: null })],
    topics: topics.map((topic) => (topic.id === 'top-truss' ? { ...topic, loopSteps: [] } : topic)),
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-feynman', outcome: 'completed', confidence: 4 })],
    }),
  });
  assertEquals(plan.taskUpdates.map((u) => [u.task_id, u.new_status]), [['t-feynman', 'completed']]);
  assertEquals(plan.topicReviews.some((r) => r.topic_id === 'top-truss'), false);
});

Deno.test('döngüyü bitiren sınav takvimi altı gün sonrasından başlatır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-quiz', 'top-truss', { type: 'quiz', targetCount: 10 })],
    // Feynman sayfası daha önce bitmiş; bu rapordaki sınav döngüyü bitiriyor.
    topics: topics.map((topic) =>
      topic.id === 'top-truss'
        ? { ...topic, loopSteps: ['feynman'], srs: { easeFactor: 2.5, intervalDays: 0, repetitions: 0 } }
        : topic,
    ),
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-quiz', outcome: 'completed', problemsSolved: 10, correctCount: 8 })],
    }),
  });
  const truss = plan.topicReviews.find((r) => r.topic_id === 'top-truss');
  assertEquals([truss?.repetitions, truss?.interval_days, truss?.next_review_on], [2, 6, '2026-10-11']);
});

Deno.test('konuyu bitiren adım ve ilk tekrar günü öğrencinin düzenine göre', () => {
  const report = (type: 'concept_note' | 'quiz', loopSteps: CandidateTopic['loopSteps'], studyStyle: 'standard' | 'simple') =>
    planCheckinEffects({
      logDate: TODAY,
      tasks: [task('t1', 'top-truss', { type, targetCount: null })],
      topics: topics.map((topic) =>
        topic.id === 'top-truss' ? { ...topic, loopSteps, srs: { easeFactor: 2.5, intervalDays: 0, repetitions: 0 } } : topic,
      ),
      extraction: extraction({ taskOutcomes: [outcome({ taskId: 't1', outcome: 'completed', confidence: 4 })] }),
      studyStyle,
    }).topicReviews.find((review) => review.topic_id === 'top-truss');
  // Studied, questions still ahead: the topic is half way.
  assertEquals(report('concept_note', [], 'standard'), undefined);
  const standard = report('quiz', ['concept_note'], 'standard');
  assertEquals([standard?.repetitions, standard?.interval_days, standard?.next_review_on], [1, 3, '2026-10-08']);
  const simple = report('concept_note', [], 'simple');
  assertEquals([simple?.repetitions, simple?.interval_days, simple?.next_review_on], [1, 2, '2026-10-07']);
});

Deno.test('hallucinated ids are dropped, duplicates ignored', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        { taskId: 'made-up', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: null, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
        { taskId: 't-truss', outcome: 'partial', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 10, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
        { taskId: 't-truss', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: null, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
      ],
      topicStruggles: [{ topicId: 'nope', concept: 'x', detail: null, resolved: false, concrete: false, confidence: 1, daysAgo: null }],
    }),
  });
  assertEquals(plan.droppedReferences, 2);
  assertEquals(plan.taskUpdates.map((u) => u.new_status), ['in_progress']);
  assertEquals(plan.topicReviews, []);
});

Deno.test('partial that covers the remainder is promoted to completed', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t', 'top-truss', { completedCount: 25 })],
    topics,
    extraction: extraction({
      taskOutcomes: [{ taskId: 't', outcome: 'partial', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 5, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false }],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'completed');
});

Deno.test('not_attempted: overdue is rescheduled, future task untouched', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('due', 'top-truss'), task('future', 'top-gauss', { dueDate: '2026-10-07' })],
    topics,
    extraction: extraction({
      taskOutcomes: [
        { taskId: 'due', outcome: 'not_attempted', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: null, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
        { taskId: 'future', outcome: 'not_attempted', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: null, confidence: null, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
      ],
    }),
  });
  assertEquals(plan.taskUpdates.map((u) => [u.task_id, u.new_status]), [['due', 'rescheduled']]);
  assertEquals(plan.newTasks.map((t) => t.rescheduled_from_task_id), ['due']);
});

Deno.test('topic struggles create one drill per topic and spread load across days', () => {
  const many = Array.from({ length: 5 }, (_, i) => task(`f${i}`, i % 2 ? 'top-truss' : 'top-gauss'));
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: many,
    topics,
    extraction: extraction({
      taskOutcomes: many.map((t) => outcome({ taskId: t.id, outcome: 'not_attempted' })),
      topicStruggles: [
        { topicId: 'top-carnot', concept: 'Carnot cycle', detail: null, resolved: false, concrete: false, confidence: null, daysAgo: null },
        { topicId: 'top-carnot', concept: 'again', detail: null, resolved: false, concrete: false, confidence: null, daysAgo: null },
      ],
    }),
  });
  assertEquals(plan.newTasks.length, 6);
  assertEquals(plan.newTasks.map((t) => t.due_date), [
    '2026-10-06', '2026-10-06', '2026-10-06', '2026-10-07', '2026-10-07', '2026-10-07',
  ]);
  assertEquals(plan.newTasks.filter((t) => t.type === 'spaced_review').length, 1);
});

Deno.test('out-of-range model values are clamped, not rejected', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        { taskId: 't-truss', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 999_999, confidence: 9, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
        { taskId: 't-carnot', outcome: 'failed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: -5, confidence: 0, weakConcept: null , daysAgo: null, correctsEarlierReport: false },
      ],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.problems_solved, 9_999);
  assertEquals(plan.taskUpdates[0]?.confidence_level, 5);
  assertEquals(plan.taskUpdates[1]?.problems_solved, 0);
  assertEquals(plan.taskUpdates[1]?.confidence_level, 1);
});

Deno.test('partial work with low confidence is treated as failed and gets a retry', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        { taskId: 't-carnot', outcome: 'partial', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 3, confidence: 1, weakConcept: 'verim türetmesi' , daysAgo: null, correctsEarlierReport: false },
      ],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'failed');
  assertEquals(plan.newTasks[0]?.target_count, 7);
  assertEquals(plan.topicReviews[0]?.interval_days, 1);
});

Deno.test('partial work with decent confidence stays in progress', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [{ taskId: 't-carnot', outcome: 'partial', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 3, confidence: 4, weakConcept: null , daysAgo: null, correctsEarlierReport: false }],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'in_progress');
  assertEquals(plan.newTasks, []);
});

Deno.test('correction re-opens a completed task and sets the total', () => {
  const done = task('t-done', 'top-truss', { status: 'completed', completedCount: 30, targetCount: 30 });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [done],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-done', outcome: 'partial', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 20, correctsEarlierReport: true }),
      ],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'in_progress');
  assertEquals(plan.taskUpdates[0]?.completed_count, 20); // absolute, not +20
  assertEquals(plan.taskUpdates[0]?.problems_solved, null);
  assertEquals(plan.newTasks, []); // a correction creates no follow-up work
});

Deno.test('correction that still meets the target keeps the task completed', () => {
  const done = task('t-done', 'top-truss', { status: 'completed', completedCount: 30, targetCount: 20 });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [done],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-done', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, problemsSolved: 25, correctsEarlierReport: true, confidence: 4 }),
      ],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'completed');
  assertEquals(plan.taskUpdates[0]?.completed_count, 25);
});

Deno.test('correction to "did not do it" resets the task to pending', () => {
  const done = task('t-done', 'top-carnot', { status: 'completed', completedCount: 10, targetCount: 10 });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [done],
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-done', outcome: 'not_attempted', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, correctsEarlierReport: true })],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.new_status, 'pending');
  assertEquals(plan.taskUpdates[0]?.completed_count, 10);
});

Deno.test('a homework attachment becomes a task on its topic', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({
      attachmentTasks: [
        {
          topicId: 'top-truss',
          title: 'Ödev 3: 1-8 arası soruları çöz',
          type: 'problem_set',
          problemCount: 8,
          dueDate: '2026-10-12',
          instructions: 'Önce serbest cisim diyagramını çiz.',
          fileIds: [],
        },
        {
          topicId: 'top-gauss',
          title: 'Lab ön hazırlığı',
          type: 'concept_review',
          problemCount: null,
          dueDate: null,
          instructions: null,
          fileIds: [],
        },
        { topicId: 'yok', title: 'hayali', type: 'problem_set', problemCount: 3, dueDate: null, instructions: null, fileIds: [] },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 2);
  const homework = plan.newTasks[0];
  assertEquals(homework?.source, 'ai_attachment');
  assertEquals(homework?.due_date, '2026-10-12'); // the deadline stated in the file
  assertEquals(homework?.target_count, 8);
  // No deadline in the file → scheduled by the app.
  assertEquals(plan.newTasks[1]?.due_date, '2026-10-06');
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('an implausible attachment deadline is replaced by the app schedule', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({
      attachmentTasks: [
        {
          topicId: 'top-truss',
          title: 'Geçmiş tarihli ödev',
          type: 'problem_set',
          problemCount: 5,
          dueDate: '2019-01-01',
          instructions: null,
          fileIds: [],
        },
      ],
    }),
  });
  assertEquals(plan.newTasks[0]?.due_date, '2026-10-06');
});

Deno.test('ileri seviye materyal bayrağı yalnızca bilinen konular için taşınır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({
      advancedMaterialTopics: [
        { topicId: 'top-truss', hasAdvancedMaterial: true },
        { topicId: 'top-truss', hasAdvancedMaterial: false },
        { topicId: 'bilinmeyen', hasAdvancedMaterial: true },
      ],
    }),
  });
  assertEquals(plan.topicFlags, [{ topic_id: 'top-truss', has_advanced_material: true }]);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('birkaç günü kapsayan rapor: tekrar tarihi işin yapıldığı güne göre kurulur', () => {
  const plan = planCheckinEffects({
    logDate: TODAY, // 2026-10-05
    tasks: [task('t-truss', 'top-truss'), task('t-carnot', 'top-carnot', { targetCount: 10 })],
    topics,
    extraction: extraction({
      taskOutcomes: [
        // Pazartesi (3 gün önce) kafesler bitti, dün Carnot'ta takıldı.
        outcome({ taskId: 't-truss', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, confidence: 5, daysAgo: 3 }),
        outcome({ taskId: 't-carnot', outcome: 'failed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, confidence: 1, daysAgo: 1 }),
      ],
    }),
  });

  assertEquals(plan.coveredDates, ['2026-10-02', '2026-10-04']);
  const truss = plan.topicReviews.find((r) => r.topic_id === 'top-truss');
  // 3 tekrar → 6 × 2.5 = 15 gün, 2 Ekim'den itibaren.
  assertEquals(truss?.next_review_on, '2026-10-17');
});

Deno.test('geçmişte kalan tekrar tarihi bugüne çekilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-carnot', 'top-carnot')],
    topics,
    extraction: extraction({
      // Beş gün önce takılmış: 1 günlük aralık bugünden önceye düşerdi.
      taskOutcomes: [outcome({ taskId: 't-carnot', outcome: 'failed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, confidence: 1, daysAgo: 5 })],
    }),
  });
  assertEquals(plan.topicReviews[0]?.next_review_on, TODAY);
});

Deno.test('gün belirtilmemişse her şey rapor gününe yazılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-truss', 'top-truss')],
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed', correctCount: null, weakDetail: null, weakResolved: false, weakConcrete: false, confidence: 4 })],
    }),
  });
  assertEquals(plan.coveredDates, [TODAY]);
});

// ---------------------------------------------------------------------------
// Removals and work the report itself describes.
// ---------------------------------------------------------------------------
Deno.test('silme isteği görevleri kaldırma listesine koyar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskRemovals: [{ taskId: 't-truss', reason: 'ilk hafta işlenmedi' }],
    }),
  });

  assertEquals(plan.taskRemovals, [{ task_id: 't-truss', reason: 'ilk hafta işlenmedi', keep_loop: true }]);
  assertEquals(plan.newTasks.length, 0);
});

Deno.test('olmayan görev silinmeye çalışılırsa sessizce düşer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ taskRemovals: [{ taskId: 'uydurma-id', reason: null }] }),
  });

  assertEquals(plan.taskRemovals, []);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('raporda anlatılan çalışma, tarihiyle birlikte göreve dönüşür', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: 'top-gauss',
          title: 'Fizik ödevi',
          type: 'problem_set',
          problemCount: 8,
          dueInDays: 2,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.title, 'Fizik ödevi');
  assertEquals(plan.newTasks[0]?.due_date, '2026-10-07');
  assertEquals(plan.newTasks[0]?.source, 'homework');
  assertEquals(plan.newTasks[0]?.target_count, 8);
});

Deno.test('"bu ödev şu görevleri karşılar": yerine geçtiği görevler kaldırılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: null, // ders belli, konu değil: yerine geçtiği görevden alınır
          title: 'İngilizce ödevi',
          type: 'problem_set',
          problemCount: null,
          dueInDays: 1,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: ['t-truss', 't-carnot'],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.taskRemovals.map((r) => r.task_id).sort(), ['t-carnot', 't-truss']);
  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.topic_id, 'top-truss'); // ilk karşılanan görevin konusu
  assertEquals(plan.newTasks[0]?.due_date, '2026-10-06');
});

Deno.test('yapıldığı bildirilen görev aynı raporda silinmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed' })],
      taskRemovals: [{ taskId: 't-truss', reason: 'sil' }],
    }),
  });

  assertEquals(plan.taskRemovals, []);
  assertEquals(plan.taskUpdates[0]?.new_status, 'completed');
});

Deno.test('tarihsiz ödev de sıraya girer, gelecekteki bir güne düşer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: 'top-gauss',
          title: 'Tarihsiz ödev',
          type: 'problem_set',
          problemCount: null,
          dueInDays: null,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 1);
  assertEquals((plan.newTasks[0]?.due_date ?? '') > TODAY, true);
});

// ---------------------------------------------------------------------------
// Accuracy: what was right, not just what was done.
// ---------------------------------------------------------------------------
Deno.test('düşük isabet, görev bitmiş olsa bile konuyu zayıf sayar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'completed', problemsSolved: 10, correctCount: 4, confidence: 5 }),
      ],
    }),
  });

  assertEquals(plan.taskUpdates[0]?.new_status, 'completed');
  assertEquals(plan.taskUpdates[0]?.correct_count, 4);
  // Güven 5 olsa da isabet %40: tekrar aralığı kısalır, telafi görevi doğar.
  assertEquals((plan.topicReviews[0]?.interval_days ?? 99) <= 1, true);
  assertEquals(plan.newTasks.some((t) => t.title.startsWith('Tekrar:')), true);
});

Deno.test('yüksek isabet aralığı uzatır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'completed', problemsSolved: 10, correctCount: 10, confidence: 2 }),
      ],
    }),
  });

  // Güven düşük ama isabet tam: ölçüm beyanı yener.
  assertEquals((plan.topicReviews[0]?.interval_days ?? 0) > 1, true);
  assertEquals(plan.newTasks.length, 0);
});

Deno.test('isabet bildirilmemişse eski davranış korunur', () => {
  const withAccuracy = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-carnot', outcome: 'completed', problemsSolved: 10, confidence: 4 })],
    }),
  });

  assertEquals(withAccuracy.taskUpdates[0]?.correct_count, null);
  assertEquals(withAccuracy.newTasks.length, 0);
});

Deno.test('belirsiz zorlanmalar deftere yazılmaz, bir kez listelenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'failed', confidence: 1, weakConcept: 'Carnot verimi' }),
      ],
      topicStruggles: [
        { topicId: 'top-carnot', concept: 'Carnot verimi', detail: null, resolved: false, concrete: false, confidence: 2, daysAgo: null },
        { topicId: 'top-gauss', concept: 'Simetri seçimi', detail: null, resolved: false, concrete: false, confidence: 2, daysAgo: null },
      ],
    }),
  });

  // "Carnot verimi" alone says nothing to fix: no entry, only the struggle.
  assertEquals(plan.topicMistakes, []);
  const listed = plan.struggles.map((m) => `${m.topic_id}:${m.label}:${m.concrete}`);
  assertEquals(listed, ['top-carnot:Carnot verimi:false', 'top-gauss:Simetri seçimi:false']);
  // The task's line wins: it says where it happened.
  assertEquals(plan.struggles[0]?.task_id, 't-carnot');
});

Deno.test('sorunsuz geçen gün hata defterine bir şey yazmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed', confidence: 5 })],
    }),
  });

  assertEquals(plan.topicMistakes, []);
});

Deno.test('hata defteri öğrencinin kendi cümlesini tutar, etiketi değil', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({
          taskId: 't-carnot',
          outcome: 'completed',
          problemsSolved: 10,
          correctCount: 6,
          weakConcept: 'Mol hesapları',
          weakDetail: 'molde hesaplamalarda takıldım, birim çevirirken paydayı ters aldım',
          weakConcrete: true,
        }),
      ],
    }),
  });

  assertEquals(plan.topicMistakes.length, 1);
  assertEquals(plan.topicMistakes[0]?.body, 'molde hesaplamalarda takıldım, birim çevirirken paydayı ters aldım');
  assertEquals(plan.topicMistakes[0]?.concept, 'Mol hesapları');
});

Deno.test('ayrıntı yoksa deftere yazılmaz; somut dense bile', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'failed', weakConcept: 'Carnot verimi', weakDetail: null, weakConcrete: true }),
      ],
    }),
  });

  assertEquals(plan.topicMistakes, []);
  assertEquals(plan.struggles, [
    { topic_id: 'top-carnot', task_id: 't-carnot', label: 'Carnot verimi', detail: null, concrete: false, resolved: false },
  ]);
});

Deno.test('"integralde zorlandım" deftere girmez ama takvimi ve telafiyi etkiler', () => {
  const vague = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      topicStruggles: [
        { topicId: 'top-gauss', concept: 'Gauss yüzeyi', detail: 'Gauss kısmında zorlandım', resolved: false, concrete: false, confidence: 2, daysAgo: null },
      ],
    }),
  });
  assertEquals(vague.topicMistakes, []);
  assertEquals(vague.struggles[0]?.detail, 'Gauss kısmında zorlandım');
  assertEquals(vague.struggles[0]?.concrete, false);
  assertEquals(vague.newTasks.some((t) => t.title === 'Zayıf nokta: Gauss yüzeyi'), true);
  assertEquals(vague.topicReviews[0]?.repetitions, 0);

  const concrete = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      topicStruggles: [
        {
          topicId: 'top-gauss',
          concept: 'Gauss yüzeyi',
          detail: 'yüzeyi yükün simetrisine uymayan seçtim',
          resolved: false,
          concrete: true,
          confidence: 2,
          daysAgo: null,
        },
      ],
    }),
  });
  assertEquals(concrete.topicMistakes.map((m) => [m.body, m.concept]), [['yüzeyi yükün simetrisine uymayan seçtim', 'Gauss yüzeyi']]);
  assertEquals(concrete.struggles[0]?.concrete, true);
});

Deno.test('sebebi söylenmeyen takılma dolgu kaydı yazmaz, yalnızca listelenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'failed', problemsSolved: 3, confidence: 1 }),
        outcome({ taskId: 't-truss', outcome: 'completed', problemsSolved: 10, correctCount: 3 }),
      ],
    }),
  });

  assertEquals(plan.topicMistakes, []);
  assertEquals(
    plan.struggles.map((m) => [m.topic_id, m.detail, m.concrete]),
    [
      ['top-carnot', 'takıldım', false],
      ['top-truss', 'isabet 3/10', false],
    ],
  );
  // The schedule still hears it: a retry for each.
  assertEquals(plan.newTasks.filter((t) => t.title.startsWith('Tekrar:')).length, 2);
});

Deno.test('telafi görevi öğrencinin notunu taşır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({
          taskId: 't-carnot',
          outcome: 'failed',
          weakConcept: 'Carnot verimi',
          weakDetail: 'sıcaklıkları Kelvin’e çevirmeyi unutuyorum',
        }),
      ],
    }),
  });

  const retry = plan.newTasks.find((t) => t.title.startsWith('Tekrar:'));
  assertEquals(retry?.instructions?.includes('Carnot verimi'), true);
  assertEquals(retry?.instructions?.includes('Kelvin'), true);
});

// ---------------------------------------------------------------------------
// "Takıldım ama hallettim": written down, but not scheduled against.
// ---------------------------------------------------------------------------
Deno.test('çözülen takılma tekrar aralığını düşürmez ve telafi görevi doğurmaz', () => {
  const stuck = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'failed', confidence: 3, weakConcept: 'Carnot verimi' }),
      ],
    }),
  });

  const sorted = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({
          taskId: 't-carnot',
          outcome: 'failed',
          confidence: 3,
          weakConcept: 'Carnot verimi',
          weakDetail: 'Kelvin yerine Celsius ile oran aldım, sonra düzelttim',
          weakResolved: true,
          weakConcrete: true,
        }),
      ],
    }),
  });

  assertEquals(stuck.newTasks.length > 0, true);
  assertEquals(sorted.newTasks.length, 0);
  assertEquals((sorted.topicReviews[0]?.interval_days ?? 0) > (stuck.topicReviews[0]?.interval_days ?? 0), true);
  // A concrete one is still written down — as sorted out.
  assertEquals(sorted.topicMistakes[0]?.resolved, true);
  assertEquals(stuck.struggles[0]?.resolved, false);
});

Deno.test('göreve bağlı olmayan çözülmüş zorluk da drill üretmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      topicStruggles: [
        { topicId: 'top-gauss', concept: 'Simetri seçimi', detail: 'önce şaşırdım, sonra oturdu', resolved: true, concrete: false, confidence: 4, daysAgo: null },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 0);
  assertEquals(plan.topicMistakes, []);
  assertEquals(plan.struggles[0]?.resolved, true);
  assertEquals(plan.struggles[0]?.detail, 'önce şaşırdım, sonra oturdu');
});

// ---------------------------------------------------------------------------
// Steps: only ever because the student said so.
// ---------------------------------------------------------------------------
Deno.test('ödevin bölümleri alt adım olur, ana görevin gününü alır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: 'top-gauss',
          title: 'Fizik ödevi',
          type: 'problem_set',
          problemCount: null,
          dueInDays: 2,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: ['1-8 arası sorular', 'Grafik çizimi', 'Rapor yazımı'],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  const parent = plan.newTasks.find((t) => t.parent_task_id === null);
  const steps = plan.newTasks.filter((t) => t.parent_task_id !== null);
  assertEquals(parent?.title, 'Fizik ödevi');
  assertEquals(steps.length, 3);
  assertEquals(steps.every((step) => step.parent_task_id === parent?.id), true);
  assertEquals(steps.every((step) => step.due_date === parent?.due_date), true);
  // Tahmini süre adımlara bölünür, ana görevinkini aşmaz.
  assertEquals(steps.reduce((total, step) => total + (step.estimated_minutes ?? 0), 0) <= (parent?.estimated_minutes ?? 0), true);
});

Deno.test('bölme istenmediyse ödev tek parça kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: 'top-gauss',
          title: 'Fizik ödevi',
          type: 'problem_set',
          problemCount: null,
          dueInDays: 2,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.parent_task_id, null);
});

Deno.test('var olan görev yalnızca açık istekle bölünür', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskBreakdowns: [{ taskId: 't-carnot', steps: ['Teoriyi çıkar', 'Soruları çöz'] }],
    }),
  });

  assertEquals(plan.newTasks.length, 2);
  assertEquals(plan.newTasks.every((t) => t.parent_task_id === 't-carnot'), true);
  assertEquals(plan.newTasks.every((t) => t.due_date === TODAY), true);
  // The card is the weekly plan's own work: its steps are not homework.
  assertEquals(plan.newTasks.map((t) => t.source), ['ai_weekly_plan', 'ai_weekly_plan']);
});

Deno.test('bölünen ödevin adımları ödev kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [...tasks, task('t-odev', 'top-carnot', { source: 'homework' })],
    topics,
    extraction: extraction({
      taskBreakdowns: [{ taskId: 't-odev', steps: ['Soruları oku', 'Çöz'] }],
    }),
  });

  assertEquals(plan.newTasks.map((t) => t.source), ['homework', 'homework']);
});

Deno.test('tek adımlı bölme isteği yok sayılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ taskBreakdowns: [{ taskId: 't-carnot', steps: ['Hepsini yap'] }] }),
  });

  assertEquals(plan.newTasks.length, 0);
});

Deno.test('telafi ve tekrar görevleri alt adım üretmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-carnot', outcome: 'failed', confidence: 1 })],
      topicStruggles: [{ topicId: 'top-gauss', concept: 'Simetri', detail: null, resolved: false, concrete: false, confidence: 1, daysAgo: null }],
    }),
  });

  assertEquals(plan.newTasks.length > 0, true);
  assertEquals(plan.newTasks.every((t) => t.parent_task_id === null), true);
});

Deno.test('konusu söylenmeyen ödev dersin son konusuna bağlanır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: null,
          title: 'Statics ödevini tamamla',
          type: 'problem_set',
          problemCount: null,
          dueInDays: 2,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.topic_id, 'top-truss'); // Statics dersinin konusu
  assertEquals(plan.droppedReferences, 0);
});

Deno.test('hiçbir derse bağlanamayan iş düşürülür', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        {
          topicId: null,
          title: 'Bir şeyler yap',
          type: 'problem_set',
          problemCount: null,
          dueInDays: 1,
          isHomework: true,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });

  assertEquals(plan.newTasks.length, 0);
  assertEquals(plan.droppedReferences, 1);
});

// ---------------------------------------------------------------------------
// Emptying a day the student cannot work
// ---------------------------------------------------------------------------
const SUNDAY = '2026-10-11'; // TODAY is a Monday, so Sunday is six days ahead
const clearance = (
  over: Partial<CheckinExtraction['dayClearances'][number]> = {},
): CheckinExtraction['dayClearances'][number] => ({
  daysAhead: 6,
  untilDaysAhead: null,
  spreadFromDaysAhead: 0,
  everyWeek: false,
  reason: 'o gün hiçbir şey yapamam',
  ...over,
});

const sundayTasks: CandidateTask[] = [
  task('t-sun-1', 'top-truss', { dueDate: SUNDAY, estimatedMinutes: 60 }),
  task('t-sun-2', 'top-carnot', { dueDate: SUNDAY, estimatedMinutes: 60 }),
];

Deno.test('kapatılan günün görevleri başka günlere taşınır, silinmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['t-sun-1', 't-sun-2']);
  assertEquals(plan.taskRemovals, []);
  assertEquals(plan.taskUpdates, []);
  // Hiçbiri kapatılan güne geri konmadı.
  assertEquals(plan.taskMoves.some((m) => m.due_date === SUNDAY), false);
  assertEquals(plan.clearedDates, [SUNDAY]);
});

Deno.test('dağıtım bugünden başlar ve kapasiteye uyar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
    // Günde tek bir 60 dakikalık iş sığıyor.
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
  });

  assertEquals(
    plan.taskMoves.map((m) => [m.task_id, m.due_date]),
    [
      ['t-sun-1', TODAY],
      ['t-sun-2', '2026-10-06'],
    ],
  );
});

Deno.test('MAS derin işi ayrılmış gün akademik işe dar gelir ve bu söylenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
    // Bugün (pazartesi) yan projeye 60 dk ayrılmış: akademik iş için yer yok.
    sideReservedByDate: { [TODAY]: 60 },
  });

  assertEquals(plan.taskMoves.some((m) => m.due_date === TODAY), false);
  assertEquals(plan.notes.includes('Pazartesi: MAS proje görevleri nedeniyle 60 dk ayrıldı.'), true);
});

Deno.test('o gün için söylenen süre MAS ayrımıyla küçülmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({
      dayClearances: [clearance()],
      // "Bugün 60 dk çalışabilirim": akademik süre olarak alınır.
      dayLoads: [{ daysAhead: 0, untilDaysAhead: null, minutes: 60 }],
    }),
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
    sideReservedByDate: { [TODAY]: 60 },
  });

  assertEquals(plan.taskMoves.some((m) => m.due_date === TODAY), true);
  assertEquals(plan.notes.some((note) => note.startsWith('Pazartesi: MAS')), false);
});

Deno.test('"yarından itibaren dağıt" bugüne iş koymaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({ dayClearances: [clearance({ spreadFromDaysAhead: 1 })] }),
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
  });

  assertEquals(plan.taskMoves.some((m) => m.due_date === TODAY), false);
});

Deno.test('"pazarları hiç çalışamam" haftanın o gününü kapatır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: sundayTasks,
    topics,
    extraction: extraction({ dayClearances: [clearance({ everyWeek: true })] }),
  });

  assertEquals(plan.blockWeekdays, [7]);
  // Penceredeki her pazar boşaltılır, yalnızca ilki değil.
  assertEquals(plan.clearedDates, [SUNDAY, '2026-10-18']);
});

Deno.test('kapalı gün olarak işaretli günlere iş taşınmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-sat', 'top-truss', { dueDate: '2026-10-10', estimatedMinutes: 60 })],
    topics,
    // Cumartesi boşaltılıyor; pazar zaten kapalı.
    extraction: extraction({ dayClearances: [clearance({ daysAhead: 5 })] }),
    capacityByWeekday: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 240 },
    blockedWeekdays: [7],
  });

  assertEquals(plan.taskMoves.length, 1);
  assertEquals(plan.taskMoves[0]?.due_date === SUNDAY, false);
});

Deno.test('raporda üzerinde çalışılan veya silinen görev taşınmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [...sundayTasks, task('t-sun-3', 'top-gauss', { dueDate: SUNDAY })],
    topics,
    extraction: extraction({
      dayClearances: [clearance()],
      taskOutcomes: [outcome({ taskId: 't-sun-1', outcome: 'completed' })],
      taskRemovals: [{ taskId: 't-sun-2', reason: 'gerek yok' }],
    }),
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id), ['t-sun-3']);
});

Deno.test('teslim tarihli ödev, kapanan günden öne çekilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-odev', 'top-truss', { dueDate: SUNDAY, estimatedMinutes: 60, source: 'homework' })],
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
  });

  assertEquals(plan.taskMoves.length, 1);
  assertEquals((plan.taskMoves[0]?.due_date ?? '') < SUNDAY, true);
});

Deno.test('tek görev için taşıma isteği o güne gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ taskReschedules: [{ taskId: 't-truss', dueInDays: 3 }] }),
  });

  assertEquals(plan.taskMoves, [{ task_id: 't-truss', due_date: '2026-10-08' }]);
});

Deno.test('bilinmeyen görev için taşıma isteği düşürülür', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ taskReschedules: [{ taskId: 'yok', dueInDays: 2 }] }),
  });

  assertEquals(plan.taskMoves, []);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('kapanan günde taşınacak iş yoksa hiçbir şey olmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
  });

  assertEquals(plan.taskMoves, []);
  assertEquals(plan.blockWeekdays, []);
});

// ---------------------------------------------------------------------------
// The check-in's authority: everything the student can change by hand.
// ---------------------------------------------------------------------------

const courses = [{ id: 'c-phys', name: 'Physics 2' }];
const exams = [{ id: 'e-mid', courseId: 'c-phys', title: 'Fizik vize', examDate: '2026-10-20' }];
const openMistakes = [{ id: 'm-open', topicId: 'top-gauss', body: 'akı hesabında yüzeyi ters seçtim' }];

Deno.test('görev düzenlemesi: yalnızca söylenen alanlar, sütunun kabul ettiği aralıkta', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskEdits: [
        {
          taskId: 't-carnot',
          newTitle: 'Carnot çevrimi raporu',
          instructions: null,
          type: null,
          targetCount: 25,
          // Well over the column's ceiling: clamped, never sent as written.
          estimatedMinutes: 5_000,
          startsInDays: null,
          dayMinutes: [],
        },
      ],
    }),
  });

  assertEquals(plan.taskEdits, [
    { task_id: 't-carnot', fields: { title: 'Carnot çevrimi raporu', target_count: 25, estimated_minutes: 600 } },
  ]);
});

Deno.test('görev düzenlemesi: teslimden sonraya konan başlangıç günü teslime çekilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-late', 'top-truss', { dueDate: '2026-10-07' })],
    topics,
    extraction: extraction({
      taskEdits: [
        {
          taskId: 't-late',
          newTitle: null,
          instructions: null,
          type: null,
          targetCount: null,
          estimatedMinutes: null,
          startsInDays: 9,
          dayMinutes: [],
        },
      ],
    }),
  });

  assertEquals(plan.taskEdits[0]?.fields.starts_on, '2026-10-07');
});

Deno.test('görev düzenlemesi: elle gün payı tarihe çevrilir, sıfır kapalı gün demektir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskEdits: [
        {
          taskId: 't-truss',
          newTitle: null,
          instructions: null,
          type: null,
          targetCount: null,
          estimatedMinutes: null,
          startsInDays: null,
          dayMinutes: [
            { daysAhead: 1, minutes: 60 },
            { daysAhead: 2, minutes: 0 },
          ],
        },
      ],
    }),
  });

  assertEquals(plan.taskEdits[0]?.fields.day_allocations, { '2026-10-06': 60, '2026-10-07': 0 });
});

Deno.test('görev düzenlemesi: bilinmeyen görev düşürülür, boş düzenleme satır açmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskEdits: [
        {
          taskId: 'hayali-görev',
          newTitle: 'olmaz',
          instructions: null,
          type: null,
          targetCount: null,
          estimatedMinutes: null,
          startsInDays: null,
          dayMinutes: [],
        },
        {
          taskId: 't-truss',
          newTitle: null,
          instructions: null,
          type: null,
          targetCount: null,
          estimatedMinutes: null,
          startsInDays: null,
          dayMinutes: [],
        },
      ],
    }),
  });

  assertEquals(plan.taskEdits, []);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('gruplama: görevlerden biri bütünse diğerleri onun adımı olur', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskGroups: [{ parentTaskId: 't-truss', newParentTitle: null, childTaskIds: ['t-carnot', 't-truss'] }],
    }),
  });

  // The parent cannot also be its own step.
  assertEquals(plan.taskGroups, [{ parent_task_id: 't-truss', child_task_ids: ['t-carnot'] }]);
  assertEquals(plan.newTasks.length, 0);
});

Deno.test('gruplama: bütün yoksa kapsayıcı görev doğar ve son teslimi devralır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('t-a', 'top-truss', { dueDate: '2026-10-06' }),
      task('t-b', 'top-truss', { dueDate: '2026-10-09' }),
    ],
    topics,
    extraction: extraction({
      taskGroups: [{ parentTaskId: null, newParentTitle: 'Statik ödev paketi', childTaskIds: ['t-a', 't-b'] }],
    }),
  });

  const container = plan.newTasks[0];
  assertEquals(container?.title, 'Statik ödev paketi');
  assertEquals(container?.due_date, '2026-10-09');
  assertEquals(container?.parent_task_id, null);
  assertEquals(plan.taskGroups, [{ parent_task_id: container?.id ?? '', child_task_ids: ['t-a', 't-b'] }]);
});

Deno.test('gruplama: tek görev için kapsayıcı açılmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskGroups: [{ parentTaskId: null, newParentTitle: 'Tek başına', childTaskIds: ['t-truss'] }],
    }),
  });

  assertEquals(plan.taskGroups, []);
  assertEquals(plan.newTasks.length, 0);
});

Deno.test('not ve süre: görev doğrulanır, süre rapor gününe yazılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskNotes: [
        { taskId: 't-truss', body: 'Hoca formül tablosu verecekmiş.' },
        { taskId: 'yok', body: 'düşecek' },
      ],
      timeLogs: [{ taskId: 't-truss', minutes: 40, daysAgo: 1 }],
    }),
  });

  assertEquals(plan.taskNotes, [{ task_id: 't-truss', body: 'Hoca formül tablosu verecekmiş.' }]);
  assertEquals(plan.timeLogs, [{ task_id: 't-truss', minutes: 40, on_date: '2026-10-04' }]);
  assertEquals(plan.coveredDates.includes('2026-10-04'), true);
});

Deno.test('sınav takvimi: ekleme derse bağlanır, erteleme tarihe çevrilir, iptal geçer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    courses,
    exams,
    extraction: extraction({
      examChanges: [
        { action: 'update', examId: 'e-mid', courseId: null, kind: null, title: null, dateInDays: 21, exactDate: null },
        { action: 'insert', examId: null, courseId: 'c-phys', kind: 'quiz', title: null, dateInDays: 7, exactDate: null },
        { action: 'delete', examId: 'e-mid', courseId: null, kind: null, title: null, dateInDays: null, exactDate: null },
      ],
    }),
  });

  assertEquals(plan.examChanges, [
    { action: 'update', exam_id: 'e-mid', course_id: null, kind: null, title: null, exam_date: '2026-10-26' },
    // No title given, so the course names it.
    { action: 'insert', exam_id: null, course_id: 'c-phys', kind: 'quiz', title: 'Physics 2 sınavı', exam_date: '2026-10-12' },
  ]);
});

Deno.test('sınav takvimi: dersi veya tarihi olmayan ekleme ve boş güncelleme düşer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    courses,
    exams,
    extraction: extraction({
      examChanges: [
        { action: 'insert', examId: null, courseId: 'c-phys', kind: null, title: 'Tarihi yok', dateInDays: null, exactDate: null },
        { action: 'update', examId: 'e-mid', courseId: null, kind: null, title: null, dateInDays: null, exactDate: null },
      ],
    }),
  });

  assertEquals(plan.examChanges, []);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('hata defteri: yalnızca açık listedeki maddeler kapatılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    openMistakes,
    extraction: extraction({
      mistakeResolutions: [{ mistakeId: 'm-open' }, { mistakeId: 'm-open' }, { mistakeId: 'm-yok' }],
    }),
  });

  assertEquals(plan.mistakeResolutions, [{ mistake_id: 'm-open' }]);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('taşınan görevin gün kararları düzenlemeden düşer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-sun-1', 'top-truss', { dueDate: SUNDAY, estimatedMinutes: 60 })],
    topics,
    extraction: extraction({
      dayClearances: [clearance()],
      taskEdits: [
        {
          taskId: 't-sun-1',
          newTitle: 'Kafes ödevi',
          instructions: null,
          type: null,
          targetCount: null,
          estimatedMinutes: null,
          // Kapanan güne göre verilmiş kararlar: görev taşınınca anlamını yitirir.
          startsInDays: 2,
          dayMinutes: [{ daysAhead: 6, minutes: 60 }],
        },
      ],
    }),
  });

  assertEquals(plan.taskMoves.length, 1);
  assertEquals(plan.taskEdits.length, 1);
  assertEquals(plan.taskEdits[0]?.fields['title'], 'Kafes ödevi');
  assertEquals('starts_on' in (plan.taskEdits[0]?.fields ?? {}), false);
  assertEquals('day_allocations' in (plan.taskEdits[0]?.fields ?? {}), false);
});

Deno.test('uygulamada bugün işaretlenmiş konu akşamki raporda ikinci kez sayılmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-truss', 'top-truss')],
    topics: [{ ...topics[0]!, nextReviewOn: TODAY, lastReviewedOn: TODAY }],
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed', confidence: 4 })],
    }),
  });

  assertEquals(plan.taskUpdates.map((u) => u.new_status), ['completed']);
  assertEquals(plan.topicReviews, []);
});

Deno.test('aynı gün işaretlenmiş olsa bile raporda geçen başarısızlık takvimi sıfırlar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-truss', 'top-truss')],
    topics: [{ ...topics[0]!, nextReviewOn: '2026-10-11', lastReviewedOn: TODAY }],
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'failed', confidence: 1 })],
    }),
  });

  assertEquals(plan.topicReviews.map((r) => [r.repetitions, r.interval_days, r.next_review_on]), [[0, 1, '2026-10-06']]);
});

Deno.test('vadesinden önce bitirilen iş aralığı uzatmaz, saati yeniden başlatır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY, // 2026-10-05
    tasks: [task('t-truss', 'top-truss')],
    topics: [{ ...topics[0]!, nextReviewOn: '2026-10-08', lastReviewedOn: '2026-10-02' }],
    extraction: extraction({ taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed', confidence: 5 })] }),
  });

  const review = plan.topicReviews[0];
  assertEquals([review?.repetitions, review?.interval_days, review?.next_review_on, review?.early], [
    2,
    6,
    '2026-10-11',
    true,
  ]);
});

Deno.test('tekrar geçmişi için gün, güven ve isabet de taşınır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-carnot', 'top-carnot', { targetCount: 10 })],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'completed', problemsSolved: 10, correctCount: 8, confidence: 4, daysAgo: 2 }),
      ],
    }),
  });

  const review = plan.topicReviews[0];
  assertEquals(
    [review?.reviewed_on, review?.quality, review?.confidence, review?.correct_count, review?.attempted_count, review?.task_id],
    ['2026-10-03', 4, 4, 8, 10, 't-carnot'],
  );
});

Deno.test('geçmiş bir güne ait bitirilen iş o güne tarihlenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-truss', 'top-truss'), task('t-carnot', 'top-carnot')],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-truss', outcome: 'completed', daysAgo: 3 }),
        outcome({ taskId: 't-carnot', outcome: 'completed' }),
      ],
    }),
  });

  // Bugün biten iş zaten bugüne yazılır; yalnızca geçmiş gün taşınır.
  assertEquals(plan.completionDays, [{ task_id: 't-truss', completed_on: '2026-10-02' }]);
});

// ---------------------------------------------------------------------------
// Gün hedefi ve döngü sırası
// ---------------------------------------------------------------------------
Deno.test('gün hedefi: pazartesiye 2 ana görev denince fazlası taşınır', () => {
  const monday = [
    task('m-1', 'top-truss', { dueDate: TODAY, type: 'concept_note', estimatedMinutes: 30 }),
    task('m-2', 'top-carnot', { dueDate: TODAY, type: 'feynman', estimatedMinutes: 30 }),
    task('m-3', 'top-gauss', { dueDate: TODAY, type: 'quiz', estimatedMinutes: 30 }),
  ];
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: monday,
    topics,
    extraction: extraction({ dayTargets: [{ daysAhead: 0, maxMainTasks: 2 }] }),
    capacityByWeekday: { 1: 240, 2: 240, 3: 240, 4: 240, 5: 240, 6: 240, 7: 240 },
  });

  assertEquals(plan.taskMoves.length, 1);
  // Döngüde en geç adım gününü bırakır: sınav.
  assertEquals(plan.taskMoves[0]?.task_id, 'm-3');
  assertEquals(plan.taskMoves[0]?.due_date > TODAY, true);
});

Deno.test('gün boşaltma sınavı Feynman gününün önüne düşürmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      // Pazar boşaltılacak; sınav oradan bir yere gidecek.
      task('t-quiz', 'top-truss', { dueDate: SUNDAY, type: 'quiz', estimatedMinutes: 30 }),
      task('t-feynman', 'top-truss', { dueDate: '2026-10-08', type: 'feynman', estimatedMinutes: 30 }),
    ],
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
    capacityByWeekday: { 1: 240, 2: 240, 3: 240, 4: 240, 5: 240, 6: 240, 7: 240 },
  });

  const quizDay = plan.taskMoves.find((m) => m.task_id === 't-quiz')?.due_date;
  assertEquals(quizDay !== undefined, true);
  // Feynman 8 Ekim'de: sınav o gün ya da sonrasında olabilir, öncesinde asla.
  assertEquals((quizDay ?? '') >= '2026-10-08', true);
});

Deno.test('raporun dokunmadığı konunun sırası kendiliğinden değişmez', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      // Bozuk sıra, ama rapor bu konudan hiç söz etmiyor.
      task('o-quiz', 'top-carnot', { dueDate: '2026-10-06', type: 'quiz' }),
      task('o-feynman', 'top-carnot', { dueDate: '2026-10-07', type: 'feynman' }),
      task('t-sun', 'top-truss', { dueDate: SUNDAY, type: 'concept_note' }),
    ],
    topics,
    extraction: extraction({ dayClearances: [clearance()] }),
    capacityByWeekday: { 1: 240, 2: 240, 3: 240, 4: 240, 5: 240, 6: 240, 7: 240 },
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id), ['t-sun']);
});

Deno.test('sayı verilmeyen gün hedefi düşürülür', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ dayTargets: [{ daysAhead: Number.NaN, maxMainTasks: 2 }] }),
  });

  assertEquals(plan.taskMoves, []);
});

// ---------------------------------------------------------------------------
// Meşgul öğrencinin cümleleri: toplu sonuç, gün süresi, ders bekletme…
// ---------------------------------------------------------------------------
const TUESDAY = '2026-10-06';
const WIDE = { 1: 240, 2: 240, 3: 240, 4: 240, 5: 240, 6: 240, 7: 240 };
type Bulk = CheckinExtraction['bulkOutcomes'][number];
const bulk = (over: Partial<Bulk> = {}): Bulk => ({
  daysAgo: null,
  outcome: 'completed',
  courseIds: [],
  exceptTaskIds: [],
  ...over,
});
/** A learning card: the container and its two steps, one sitting. */
const learningCard = (id: string, topicId: string, dueDate: string): CandidateTask[] => [
  task(id, topicId, { dueDate, type: 'learning', estimatedMinutes: null, targetCount: null }),
  task(`${id}-c`, topicId, { dueDate, type: 'concept_note', estimatedMinutes: 30, targetCount: null, parentTaskId: id }),
  task(`${id}-f`, topicId, { dueDate, type: 'feynman', estimatedMinutes: 30, targetCount: null, parentTaskId: id }),
];

Deno.test('"bugünkü her şeyi bitirdim": günün açık görevleri kapanır, ayrıca anılan görev kendi sonucunu alır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('t-a', 'top-truss'),
      task('t-b', 'top-carnot', { targetCount: 10 }),
      task('t-tomorrow', 'top-gauss', { dueDate: TUESDAY }),
      task('t-done', 'top-truss', { status: 'completed', completedCount: 30 }),
    ],
    topics,
    extraction: extraction({
      bulkOutcomes: [bulk()],
      taskOutcomes: [outcome({ taskId: 't-b', outcome: 'failed', confidence: 2 })],
    }),
  });

  assertEquals(plan.taskUpdates.map((u) => [u.task_id, u.new_status]), [
    ['t-b', 'failed'],
    ['t-a', 'completed'],
  ]);
  assertEquals(plan.schedule.bulkCompletedTaskIds, ['t-a']);
});

Deno.test('toplu bitirme öğrenme kartını adımlarından kapatır, kapsayıcıya dokunmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', TODAY),
    topics,
    extraction: extraction({ bulkOutcomes: [bulk()] }),
  });

  assertEquals(plan.taskUpdates.map((u) => u.task_id).sort(), ['L-c', 'L-f']);
});

Deno.test('toplu sonuç ders ve istisnayla daraltılır; dar olan geniş olanı yener', () => {
  const today = [task('t-a', 'top-truss'), task('t-b', 'top-carnot'), task('t-g', 'top-gauss')];

  const narrowed = planCheckinEffects({
    logDate: TODAY,
    tasks: today,
    topics,
    extraction: extraction({ bulkOutcomes: [bulk({ courseIds: ['c-statics', 'c-thermo'], exceptTaskIds: ['t-b'] })] }),
  });
  assertEquals(narrowed.taskUpdates.map((u) => u.task_id), ['t-a']);

  // "Fizikte hiçbir şey yapmadım, geri kalan her şeyi bitirdim."
  const mixed = planCheckinEffects({
    logDate: TODAY,
    tasks: today,
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      bulkOutcomes: [bulk(), bulk({ outcome: 'not_attempted', courseIds: ['c-phys'] })],
    }),
  });
  assertEquals(mixed.taskUpdates.map((u) => u.task_id).sort(), ['t-a', 't-b']);
  assertEquals(mixed.taskMoves.map((m) => m.task_id), ['t-g']);
});

Deno.test('"bugün hiç çalışamadım": görevler kopyalanmaz, sonraki günlere taşınır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-a', 'top-truss', { estimatedMinutes: 60 }), task('t-b', 'top-carnot', { estimatedMinutes: 60 })],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ bulkOutcomes: [bulk({ outcome: 'not_attempted' })] }),
  });

  assertEquals(plan.taskUpdates, []);
  assertEquals(plan.newTasks, []);
  assertEquals(plan.taskMoves.length, 2);
  assertEquals(plan.taskMoves.every((m) => m.due_date > TODAY), true);
  assertEquals(plan.schedule.missedDates, [TODAY]);
});

Deno.test('boşaltılan günden öğrenme kartı bütün olarak taşınır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', SUNDAY),
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ dayClearances: [clearance()] }),
  });

  const days = new Set(plan.taskMoves.map((m) => m.due_date));
  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['L', 'L-c', 'L-f']);
  assertEquals(days.size, 1);
});

Deno.test('"cumadan pazartesiye kadar yokum": aralığın her günü boşalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('t-sat', 'top-truss', { dueDate: '2026-10-10', estimatedMinutes: 30 }),
      task('t-sun', 'top-carnot', { dueDate: SUNDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ dayClearances: [clearance({ daysAhead: 4, untilDaysAhead: 7 })] }),
  });

  assertEquals(plan.clearedDates, ['2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12']);
  assertEquals(plan.taskMoves.length, 2);
  assertEquals(plan.taskMoves.some((m) => plan.clearedDates.includes(m.due_date)), false);
});

Deno.test('"pazarları artık çalışabiliyorum" kapalı günü açar; aynı raporda kapatma kazanır', () => {
  const reopened = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    blockedWeekdays: [7],
    extraction: extraction({ reopenedWeekdays: [{ daysAhead: 6 }] }),
  });
  assertEquals(reopened.reopenWeekdays, [7]);

  const alreadyOpen = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ reopenedWeekdays: [{ daysAhead: 6 }] }),
  });
  assertEquals(alreadyOpen.reopenWeekdays, []);
  assertEquals(alreadyOpen.notes, ['Pazar zaten kapalı bir gün değildi.']);

  const contradiction = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    blockedWeekdays: [7],
    extraction: extraction({
      dayClearances: [clearance({ everyWeek: true })],
      reopenedWeekdays: [{ daysAhead: 6 }],
    }),
  });
  assertEquals([contradiction.blockWeekdays, contradiction.reopenWeekdays], [[7], []]);
});

Deno.test('"yarın sadece 1 saatim var": döngünün başı kalır, sınav önce gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      ...learningCard('L', 'top-truss', TUESDAY),
      task('q', 'top-gauss', { dueDate: TUESDAY, type: 'quiz', estimatedMinutes: 30 }),
      task('p', 'top-carnot', { dueDate: TUESDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ dayLoads: [{ daysAhead: 1, untilDaysAhead: null, minutes: 60 }] }),
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['p', 'q']);
  assertEquals(plan.taskMoves.every((m) => m.due_date > TUESDAY), true);
  assertEquals(plan.schedule.dayBudgets, [{ date: TUESDAY, minutes: 60 }]);
});

Deno.test('H6: "yarın günde 60 dk" güne özel bütçe olarak kaydedilir ve iş bugünden taşınır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      ...learningCard('L', 'top-truss', TUESDAY),
      task('q', 'top-gauss', { dueDate: TUESDAY, type: 'quiz', estimatedMinutes: 30 }),
      task('p', 'top-carnot', { dueDate: TUESDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ dayBudgets: [{ daysAhead: 1, untilDaysAhead: null, minutes: 60 }] }),
  });

  assertEquals(plan.dateBudgetChanges, [{ date: TUESDAY, minutes: 60 }]);
  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['p', 'q']);
  assertEquals(plan.taskMoves.every((m) => m.due_date > TUESDAY), true);
  assert(plan.notes.some((note) => note.includes('günlük bütçe 1 sa') || note.includes('günlük bütçe 60 dk')));
});

Deno.test('H6: kaydedilmiş güne özel bütçe yeni iş yerleştirirken de geçerli', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('p', 'top-carnot', { dueDate: TODAY, estimatedMinutes: 50 })],
    topics,
    capacityByWeekday: WIDE,
    dateBudgets: { [TUESDAY]: 30 },
    extraction: extraction({ taskReschedules: [{ taskId: 'p', dueInDays: 1 }] }),
  });
  // Moved by name, so it lands on Tuesday; the day's stored 30 minutes show in the warning.
  assertEquals(plan.taskMoves, [{ task_id: 'p', due_date: TUESDAY }]);
  assertEquals(plan.dateBudgetChanges, []);
});

Deno.test('H6: "o gün normal bütçeye dönsün" güne özel bütçeyi kaldırır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    capacityByWeekday: WIDE,
    dateBudgets: { [TUESDAY]: 60, '2026-10-07': 60 },
    extraction: extraction({ dayBudgets: [{ daysAhead: 1, untilDaysAhead: 2, minutes: null }] }),
  });
  assertEquals(plan.dateBudgetChanges, [
    { date: TUESDAY, minutes: null },
    { date: '2026-10-07', minutes: null },
  ]);
  assert(plan.notes.some((note) => note.includes('olağan bütçesi geçerli')));
});

Deno.test('"hafif olsun" sayı söylemez: gün her zamankinin yarısını alır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    capacityByWeekday: { ...WIDE, 2: 130 },
    extraction: extraction({ dayLoads: [{ daysAhead: 1, untilDaysAhead: 2, minutes: null }] }),
  });

  assertEquals(plan.schedule.dayBudgets, [
    { date: TUESDAY, minutes: 65 },
    { date: '2026-10-07', minutes: 120 },
  ]);
});

Deno.test('süre sınırı o gün teslimi olan ödevi yerinden oynatmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('hw', 'top-gauss', { dueDate: TUESDAY, source: 'homework', estimatedMinutes: 90 })],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ dayLoads: [{ daysAhead: 1, untilDaysAhead: null, minutes: 60 }] }),
  });

  assertEquals(plan.taskMoves, []);
  assertEquals(plan.notes, ['yarın için söylediğin süre, o gün teslimi olan işe yetmiyor.']);
});

Deno.test('"bu hafta termodinamiği dondur": aralıktaki iş sonrasına gider, teslimli ödev kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('c-study', 'top-carnot', { dueDate: TUESDAY, estimatedMinutes: 30 }),
      task('c-hw', 'top-carnot', { dueDate: '2026-10-07', source: 'homework', title: 'Carnot ödevi' }),
      task('t-study', 'top-truss', { dueDate: TUESDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      courseHolds: [{ mode: 'pause', courseIds: ['c-thermo'], fromDaysAhead: 0, untilDaysAhead: 6 }],
    }),
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id), ['c-study']);
  assertEquals((plan.taskMoves[0]?.due_date ?? '') > SUNDAY, true);
  assertEquals(plan.notes, ['"Carnot ödevi" teslimi bu aralıkta olduğu için yerinde kaldı.']);
  assertEquals(plan.schedule.holds, [{ mode: 'pause', courseIds: ['c-thermo'], from: TODAY, until: SUNDAY }]);
});

Deno.test('"yarın sadece fiziğe çalışacağım": diğer derslerin işi o günden çıkar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('g', 'top-gauss', { dueDate: TUESDAY, estimatedMinutes: 30 }),
      task('t', 'top-truss', { dueDate: TUESDAY, estimatedMinutes: 30 }),
      task('c', 'top-carnot', { dueDate: TUESDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      courseHolds: [{ mode: 'only', courseIds: ['c-phys'], fromDaysAhead: 1, untilDaysAhead: null }],
    }),
  });

  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['c', 't']);
  assertEquals(plan.taskMoves.every((m) => m.due_date > TUESDAY), true);
});

Deno.test('bilinmeyen dersi bekletme isteği düşer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      courseHolds: [{ mode: 'pause', courseIds: ['uydurma'], fromDaysAhead: 0, untilDaysAhead: 3 }],
    }),
  });

  assertEquals([plan.droppedReferences, plan.taskMoves, plan.schedule.holds], [1, [], []]);
});

Deno.test('kendi planladığı iş ödev sayılmaz; takvim tarihi gün sayısını yener', () => {
  const work = (over: Partial<CheckinExtraction['plannedWork'][number]>): CheckinExtraction['plannedWork'][number] => ({
    topicId: 'top-gauss',
    title: 'Türev soruları',
    type: 'problem_set',
    problemCount: 20,
    isHomework: false,
    dueInDays: 1,
    dueDate: null,
    instructions: null,
    subtasks: [],
    replacesTaskIds: [],
    fileIds: [],
    ...over,
  });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      plannedWork: [
        work({}),
        work({ title: 'Proje raporu', isHomework: true, dueInDays: 2, dueDate: '2026-11-20' }),
        work({ title: 'Olmayan gün', isHomework: true, dueInDays: 2, dueDate: '2026-02-30' }),
      ],
    }),
  });

  assertEquals(plan.newTasks.map((t) => [t.title, t.source, t.due_date]), [
    ['Türev soruları', 'manual', TUESDAY],
    ['Proje raporu', 'homework', '2026-11-20'],
    ['Olmayan gün', 'homework', '2026-10-07'],
  ]);
});

Deno.test('sınav tarihi söylenen takvim gününe yazılır, uzak final kırpılmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    courses,
    exams,
    extraction: extraction({
      examChanges: [
        { action: 'update', examId: 'e-mid', courseId: null, kind: null, title: null, dateInDays: 3, exactDate: '2026-12-05' },
        { action: 'insert', examId: null, courseId: 'c-phys', kind: 'final', title: 'Final', dateInDays: null, exactDate: '2027-02-15' },
        { action: 'insert', examId: null, courseId: 'c-phys', kind: 'quiz', title: 'Quiz', dateInDays: 7, exactDate: 'yarın' },
      ],
    }),
  });

  assertEquals(plan.examChanges.map((c) => c.exam_date), ['2026-12-05', '2027-02-15', '2026-10-12']);
});

Deno.test('sorular gününe çevrilir; tarihsiz gün sorusu ertesi günü sorar, tekrarlar birleşir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      infoRequests: [
        { kind: 'day_agenda', daysAhead: null },
        { kind: 'day_agenda', daysAhead: 1 },
        { kind: 'exams', daysAhead: 5 },
      ],
    }),
  });

  assertEquals(plan.questions, [
    { kind: 'day_agenda', date: TUESDAY },
    { kind: 'exams', date: null },
  ]);
});

Deno.test('"hepsini bitirdim ama Feynman\'da takıldım": yalnızca anılan adım dışarıda kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', TODAY),
    topics,
    extraction: extraction({
      bulkOutcomes: [bulk()],
      taskOutcomes: [outcome({ taskId: 'L-f', outcome: 'failed', confidence: 2 })],
    }),
  });

  assertEquals(plan.taskUpdates.map((u) => [u.task_id, u.new_status]), [
    ['L-f', 'failed'],
    ['L-c', 'completed'],
  ]);
});

// ---------------------------------------------------------------------------
// Plan dışı çalışma, sınav sonucu ve planı, aciliyet, hatırlatma
// ---------------------------------------------------------------------------
Deno.test('"plan dışı 15 soru çözdüm, 6 doğru": bitmiş iş olur, isabet tekrar takvimine ve deftere gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      extraWork: [
        { topicId: 'top-gauss', problemsSolved: 15, correctCount: 6, minutes: 40, daysAgo: 1 },
        { topicId: 'top-truss', problemsSolved: null, correctCount: null, minutes: null, daysAgo: null },
        { topicId: 'uydurma', problemsSolved: 5, correctCount: null, minutes: null, daysAgo: null },
      ],
    }),
  });

  assertEquals(
    plan.extraWork.map((w) => [w.topic_id, w.title, w.completed_count, w.correct_count, w.session_minutes, w.on_date]),
    [
      ['top-gauss', "Ek çalışma: Gauss's law — 15 soru", 15, 6, 40, '2026-10-04'],
      ['top-truss', 'Ek çalışma: Trusses', 0, null, null, TODAY],
    ],
  );
  assertEquals(plan.droppedReferences, 1);
  // 6/15 is a failed recall: the topic comes back tomorrow of the day it happened.
  assertEquals(plan.topicReviews.find((r) => r.topic_id === 'top-gauss')?.repetitions, 0);
  assertEquals(plan.topicMistakes, []);
  assertEquals(plan.struggles.map((m) => [m.topic_id, m.detail]), [['top-gauss', 'ek çalışma: isabet 6/15']]);
});

Deno.test('söylenmeyen doğru sayısı "hepsi doğru" sayılmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      extraWork: [{ topicId: 'top-gauss', problemsSolved: 10, correctCount: 14, minutes: null, daysAgo: null }],
    }),
  });
  // More right than solved is a misread: clamped to what was solved.
  assertEquals(plan.extraWork[0]?.correct_count, 10);

  const unsaid = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      extraWork: [{ topicId: 'top-gauss', problemsSolved: 10, correctCount: null, minutes: null, daysAgo: null }],
    }),
  });
  assertEquals(unsaid.extraWork[0]?.correct_count, null);
});

Deno.test('"vizeden 65 aldım, Gauss\'ta zorlandım": konular sınavın notuyla, zor konu başarısız sayılır', () => {
  const pastExam = [{ id: 'e-past', courseId: 'c-phys', title: 'Fizik vize', examDate: '2026-10-02' }];
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('cram-open', 'top-gauss', { source: 'exam_cram', originExamId: 'e-past', dueDate: '2026-10-01' }),
      task('cram-done', 'top-gauss', { source: 'exam_cram', originExamId: 'e-past', status: 'completed' }),
    ],
    topics,
    exams: pastExam,
    examTopicIds: { 'e-past': ['top-truss', 'top-gauss'] },
    extraction: extraction({
      examResults: [{ examId: 'e-past', outcome: 5, score: 65, maxScore: null, hardTopicIds: ['top-gauss'] }],
    }),
  });

  // The score outranks the mood: 65% is "idare eder", not 5.
  assertEquals(plan.examResults, [{ exam_id: 'e-past', outcome: 3, note: '65/100' }]);
  const truss = plan.topicReviews.find((r) => r.topic_id === 'top-truss');
  const gauss = plan.topicReviews.find((r) => r.topic_id === 'top-gauss');
  assertEquals([truss?.repetitions, gauss?.repetitions], [3, 0]);
  assertEquals(plan.taskRemovals.map((r) => r.task_id), ['cram-open']);
});

Deno.test('henüz yapılmamış sınavın sonucu yazılmaz; "40 üzerinden 30" yüzdeye kodda çevrilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    exams: [
      { id: 'e-future', courseId: 'c-phys', title: 'Fizik final', examDate: '2026-12-20' },
      { id: 'e-quiz', courseId: 'c-phys', title: 'Quiz', examDate: TODAY },
    ],
    extraction: extraction({
      examResults: [
        { examId: 'e-future', outcome: 4, score: null, maxScore: null, hardTopicIds: [] },
        { examId: 'e-quiz', outcome: null, score: 30, maxScore: 40, hardTopicIds: [] },
      ],
    }),
  });

  assertEquals(plan.examResults, [{ exam_id: 'e-quiz', outcome: 4, note: '30/40' }]);
  assertEquals(plan.notes, ['Fizik final henüz yapılmadı; sonucunu sınavdan sonra yazabilirsin.']);
});

Deno.test('"vize için plan çıkar": sınav ekranının planı görev olur, dokunulmamış eski sprint yerini bırakır', () => {
  const exam = { id: 'e-soon', courseId: 'c-phys', title: 'Fizik vize', examDate: '2026-10-08' };
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('old-sprint', 'top-gauss', { source: 'exam_cram', originExamId: 'e-soon' }),
      task('started', 'top-gauss', { source: 'exam_cram', originExamId: 'e-soon', completedCount: 3, status: 'in_progress' }),
    ],
    topics,
    exams: [exam],
    capacityByWeekday: WIDE,
    cramContexts: [
      {
        examId: 'e-soon',
        topics: [
          { id: 'top-gauss', title: 'Gauss', weekNumber: 2, position: 0, easeFactor: 2.5, repetitions: 0, nextReviewOn: null, completedSteps: [], recentFailures: 0, lastAccuracy: null, openMistakes: 0 },
        ],
        committedByDate: {},
      },
    ],
    extraction: extraction({ examPlans: [{ examId: 'e-soon' }] }),
  });

  const sprint = plan.newTasks.filter((t) => t.source === 'exam_cram');
  assertEquals(sprint.map((t) => t.type), ['concept_note', 'feynman', 'quiz']);
  assertEquals(sprint.every((t) => t.due_date < exam.examDate), true);
  assertEquals(plan.examLinks.length, 3);
  assertEquals(plan.examLinks.every((link) => link.exam_id === 'e-soon'), true);
  assertEquals(plan.taskRemovals.map((r) => r.task_id), ['old-sprint']);
  const days = new Set(sprint.map((t) => t.due_date)).size;
  assertEquals(plan.schedule.examPlans, [{ examId: 'e-soon', tasks: 3, days, mixedSets: 0, kept: 0 }]);
});

Deno.test('"vize için plan çıkar": karışık set, her konu bir adım olarak gelir; başlanmış set bölünmez', () => {
  const exam = { id: 'e-mix', courseId: 'c-phys', title: 'Fizik final', examDate: '2026-10-11' };
  const learned = (id: string, title: string, easeFactor: number) => ({
    id,
    title,
    weekNumber: 2,
    position: 0,
    easeFactor,
    repetitions: 2,
    nextReviewOn: null,
    completedSteps: ['concept_note', 'quiz', 'feynman'] as ('concept_note' | 'quiz' | 'feynman')[],
    recentFailures: 0,
    lastAccuracy: null,
    openMistakes: 0,
  });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      // An old set nobody touched, and one whose first step is done.
      task('old-set', 'top-gauss', { source: 'exam_cram', originExamId: 'e-mix', type: 'mock_exam' }),
      task('old-step', 'top-gauss', { source: 'exam_cram', originExamId: 'e-mix', parentTaskId: 'old-set' }),
      task('busy-set', 'top-truss', { source: 'exam_cram', originExamId: 'e-mix', type: 'mock_exam', status: 'in_progress' }),
      task('busy-done', 'top-truss', { source: 'exam_cram', originExamId: 'e-mix', parentTaskId: 'busy-set', status: 'completed', completedCount: 4 }),
      task('busy-left', 'top-carnot', { source: 'exam_cram', originExamId: 'e-mix', parentTaskId: 'busy-set' }),
    ],
    topics,
    exams: [exam],
    capacityByWeekday: WIDE,
    cramContexts: [
      {
        examId: 'e-mix',
        topics: [learned('top-gauss', 'Gauss', 1.7), learned('top-truss', 'Kafes', 2.4), learned('top-carnot', 'Carnot', 2.8)],
        committedByDate: {},
      },
    ],
    extraction: extraction({ examPlans: [{ examId: 'e-mix' }] }),
  });

  const sets = plan.newTasks.filter((t) => t.type === 'mock_exam');
  assertEquals(sets.length > 0, true);
  for (const set of sets) {
    const steps = plan.newTasks.filter((t) => t.parent_task_id === set.id);
    assertEquals(steps.length >= 2, true);
    assertEquals(steps.every((step) => step.type === 'problem_set' && step.due_date === set.due_date), true);
    assertEquals(new Set(steps.map((step) => step.topic_id)).size, steps.length);
    assertEquals(set.due_date < exam.examDate, true);
  }
  // Everything new is linked to the exam.
  const linked = new Set(plan.examLinks.map((link) => link.task_id));
  assertEquals(plan.newTasks.filter((t) => t.source === 'exam_cram').every((t) => linked.has(t.id)), true);
  // The untouched set goes whole (its step with it); the started one stays, all of it.
  assertEquals(plan.taskRemovals.map((r) => r.task_id), ['old-set']);
  assertEquals(plan.schedule.examPlans[0]?.mixedSets, sets.length);
});

Deno.test('sınava bir haftadan fazla varsa plan çıkarılmaz, nedeni söylenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    exams: [{ id: 'e-far', courseId: 'c-phys', title: 'Fizik final', examDate: '2026-11-20' }],
    cramContexts: [{ examId: 'e-far', topics: [], committedByDate: {} }],
    extraction: extraction({ examPlans: [{ examId: 'e-far' }] }),
  });

  assertEquals(plan.newTasks, []);
  assertEquals(plan.notes.length, 1);
  assertEquals(plan.notes[0]?.startsWith('Fizik final için 46 gün var'), true);
});

Deno.test('"fizik ödevi acil": işaret kartın kendisine konur ve o gün süre sınırında yerinde kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      ...learningCard('L', 'top-truss', TUESDAY),
      task('hw', 'top-gauss', { dueDate: TUESDAY, estimatedMinutes: 60 }),
      task('already', 'top-carnot', { isPriority: true }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      // Marked on a step, and on a task that already is urgent.
      priorities: [
        { taskId: 'L-f', urgent: false },
        { taskId: 'hw', urgent: true },
        { taskId: 'already', urgent: true },
      ],
      dayLoads: [{ daysAhead: 1, untilDaysAhead: null, minutes: 60 }],
    }),
  });

  assertEquals(plan.priorities, [{ task_id: 'hw', is_priority: true }]);
  // One hour, an urgent hour-long task: the urgent one stays, the card goes.
  assertEquals(plan.taskMoves.map((m) => m.task_id).includes('hw'), false);
  assertEquals(plan.taskMoves.map((m) => m.task_id).sort(), ['L', 'L-c', 'L-f']);
});

Deno.test('hatırlatmalar gerçek bir gün ve saate çevrilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      reminders: [
        { daysAhead: 1, time: '9:00', text: 'Fizik ödevini teslim et' },
        { daysAhead: 4, time: '21.30', text: 'Quiz' },
        { daysAhead: 2, time: 'akşam', text: 'Kinematik' },
        { daysAhead: 1, time: null, text: '   ' },
      ],
    }),
  });

  assertEquals(plan.reminders, [
    { date: TUESDAY, time: '09:00', text: 'Fizik ödevini teslim et' },
    { date: '2026-10-09', time: '21:30', text: 'Quiz' },
    { date: '2026-10-07', time: '09:00', text: 'Kinematik' },
  ]);
});

// ---------------------------------------------------------------------------
// Gruplar: gerçek raporlardan çıkan hatalar ve dağıtma, takas, sıralama, düzen
// ---------------------------------------------------------------------------
const YESTERDAY = '2026-10-04';
const group = (over: Partial<CheckinExtraction['taskGroups'][number]>): CheckinExtraction['taskGroups'][number] => ({
  parentTaskId: null,
  newParentTitle: null,
  childTaskIds: [],
  ...over,
});

Deno.test('"dünkü konsept ve feynmanı grupla ve bugüne al": öğrenme kartı adımlarıyla birlikte bugüne gelir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('c', 'top-carnot', { type: 'concept_note', dueDate: YESTERDAY, estimatedMinutes: 30 }),
      task('f', 'top-carnot', { type: 'feynman', dueDate: YESTERDAY, estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      taskGroups: [group({ newParentTitle: 'Carnot: konsept ve Feynman', childTaskIds: ['c', 'f'] })],
      taskReschedules: [
        { taskId: 'c', dueInDays: 0 },
        { taskId: 'f', dueInDays: 0 },
      ],
    }),
  });

  const container = plan.newTasks.find((t) => t.id === plan.taskGroups[0]?.parent_task_id);
  // Before: the card stayed on Monday while its steps went to Tuesday.
  assertEquals([container?.type, container?.source, container?.due_date], ['learning', 'manual', TODAY]);
  assertEquals(plan.taskMoves.map((m) => [m.task_id, m.due_date]).sort(), [
    ['c', TODAY],
    ['f', TODAY],
  ]);
});

Deno.test('konsept sayfası Feynman\'ın üst görevi yapılmaz: ikisi yeni bir öğrenme kartına girer', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('c', 'top-truss', { type: 'concept_note', dueDate: TUESDAY }),
      task('f', 'top-truss', { type: 'feynman', dueDate: '2026-10-08' }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ taskGroups: [group({ parentTaskId: 'c', childTaskIds: ['f'] })] }),
  });

  assertEquals(plan.taskGroups.length, 1);
  assertEquals([...(plan.taskGroups[0]?.child_task_ids ?? [])].sort(), ['c', 'f']);
  const container = plan.newTasks.find((t) => t.id === plan.taskGroups[0]?.parent_task_id);
  assertEquals([container?.type, container?.title], ['learning', 'Trusses — öğrenme görevi']);
  // One sitting, one day: the earlier of the two.
  assertEquals(plan.taskMoves.map((m) => [m.task_id, m.due_date]), [['f', TUESDAY]]);
  assertEquals(container?.due_date, TUESDAY);
});

Deno.test('öğrenme kartının bir adımını taşımak bütün kartı taşır; ödevin parçası tek başına gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      ...learningCard('L', 'top-truss', TUESDAY),
      task('hw', 'top-gauss', { dueDate: '2026-10-09', source: 'homework' }),
      task('hw-1', 'top-gauss', { dueDate: '2026-10-09', source: 'homework', parentTaskId: 'hw' }),
      task('hw-2', 'top-gauss', { dueDate: '2026-10-09', source: 'homework', parentTaskId: 'hw' }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({
      taskReschedules: [
        { taskId: 'L-f', dueInDays: 3 },
        { taskId: 'hw-1', dueInDays: 1 },
      ],
    }),
  });

  assertEquals(plan.taskMoves.map((m) => [m.task_id, m.due_date]).sort(), [
    ['L', '2026-10-08'],
    ['L-c', '2026-10-08'],
    ['L-f', '2026-10-08'],
    ['hw-1', TUESDAY],
  ]);
});

Deno.test('"grupları dağıt": kart adı da adımın adı da grubu bulur; grup olmayan görev yok sayılır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [...learningCard('L', 'top-truss', TUESDAY), ...learningCard('M', 'top-carnot', TUESDAY), task('solo', 'top-gauss')],
    topics,
    extraction: extraction({
      taskUngroups: [{ taskId: 'L' }, { taskId: 'M-f' }, { taskId: 'solo' }, { taskId: 'L-c' }],
    }),
  });

  assertEquals(plan.taskUngroups, ['L', 'M']);
});

Deno.test('dağıtılan grubun adımları aynı raporda yeniden gruplanabilir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [...learningCard('L', 'top-truss', TUESDAY), task('q', 'top-truss', { type: 'quiz', dueDate: TUESDAY })],
    topics,
    extraction: extraction({
      taskUngroups: [{ taskId: 'L' }],
      taskGroups: [group({ newParentTitle: 'Kafesler hepsi', childTaskIds: ['L-c', 'L-f', 'q'] })],
    }),
  });

  assertEquals([...(plan.taskGroups[0]?.child_task_ids ?? [])].sort(), ['L-c', 'L-f', 'q']);
});

Deno.test('"salı ile perşembeyi değiştir": kartlar yer değiştirir, teslimi geçecek ödev kalır', () => {
  const THURSDAY = '2026-10-08';
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      ...learningCard('L', 'top-truss', TUESDAY),
      task('hw', 'top-gauss', { dueDate: TUESDAY, source: 'homework', title: 'Fizik ödevi' }),
      task('q', 'top-carnot', { type: 'quiz', dueDate: THURSDAY }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ daySwaps: [{ firstDaysAhead: 1, secondDaysAhead: 3 }] }),
  });

  assertEquals(plan.taskMoves.map((m) => [m.task_id, m.due_date]).sort(), [
    ['L', THURSDAY],
    ['L-c', THURSDAY],
    ['L-f', THURSDAY],
    ['q', TUESDAY],
  ]);
  assertEquals(plan.notes, ['"Fizik ödevi" teslimi Perşembe 8 Eki günden önce olduğu için yerinde kaldı.']);
});

Deno.test('"konu sırasına göre diz": günlerdeki kart sayısı aynı kalır, erken hafta öne gelir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      // Week 2 topics early in the week, week 1 at its end.
      task('carnot', 'top-carnot', { type: 'concept_note', dueDate: TODAY }),
      task('gauss', 'top-gauss', { type: 'concept_note', dueDate: TUESDAY }),
      task('truss', 'top-truss', { type: 'concept_note', dueDate: '2026-10-09' }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ syllabusOrders: [{ fromDaysAhead: 0, untilDaysAhead: 6, courseIds: [] }] }),
  });

  const dayOf = (id: string) => plan.taskMoves.find((m) => m.task_id === id)?.due_date ?? null;
  assertEquals(dayOf('truss'), TODAY);
  // The same three days still hold one card each.
  const days = ['carnot', 'gauss', 'truss'].map((id) => dayOf(id) ?? { carnot: TODAY, gauss: TUESDAY, truss: '2026-10-09' }[id]);
  assertEquals([...days].sort(), [TODAY, TUESDAY, '2026-10-09']);
  assertEquals(plan.schedule.syllabusOrders[0]?.moved, 2);
});

Deno.test('"haftayı düzenle": ayrı günlerdeki konsept ve Feynman tek öğrenme kartı olur', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [
      task('c', 'top-gauss', { type: 'concept_note', dueDate: TUESDAY, estimatedMinutes: 30 }),
      task('f', 'top-gauss', { type: 'feynman', dueDate: '2026-10-08', estimatedMinutes: 30 }),
    ],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ weekTidies: [{ fromDaysAhead: 0, untilDaysAhead: null }] }),
  });

  const container = plan.newTasks.find((t) => t.type === 'learning');
  assertEquals(container?.due_date, TUESDAY);
  assertEquals([...(plan.taskGroups[0]?.child_task_ids ?? [])].sort(), ['c', 'f']);
  assertEquals(plan.schedule.tidies[0]?.paired, 1);
});

Deno.test('geciken işler: "dağıt" önümüzdeki günlere taşır, "kapat" kaldırır', () => {
  const late = [task('late-1', 'top-truss', { dueDate: '2026-10-01' }), task('late-2', 'top-carnot', { dueDate: YESTERDAY })];

  const spread = planCheckinEffects({
    logDate: TODAY,
    tasks: [...late, task('today', 'top-gauss')],
    topics,
    capacityByWeekday: WIDE,
    extraction: extraction({ backlogActions: [{ action: 'spread' }] }),
  });
  assertEquals(spread.taskMoves.map((m) => m.task_id).sort(), ['late-1', 'late-2']);
  assertEquals(spread.taskMoves.every((m) => m.due_date >= TODAY), true);

  const close = planCheckinEffects({
    logDate: TODAY,
    tasks: late,
    topics,
    extraction: extraction({ backlogActions: [{ action: 'close' }] }),
  });
  assertEquals(close.taskRemovals.map((r) => r.task_id).sort(), ['late-1', 'late-2']);
});

Deno.test('"vize ilk hafta konularını kapsıyor": haftalar dersin konularına çevrilir, sonuç yeni listeyi okur', () => {
  const physicsExam = [{ id: 'e-p', courseId: 'c-statics', title: 'Statik vize', examDate: YESTERDAY }];
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    exams: physicsExam,
    examTopicIds: { 'e-p': ['top-carnot'] },
    extraction: extraction({
      examScopes: [{ examId: 'e-p', fromWeek: 1, untilWeek: 1, topicIds: [], replace: true }],
      examResults: [{ examId: 'e-p', outcome: 2, score: null, maxScore: null, hardTopicIds: [] }],
    }),
  });

  assertEquals(plan.examScopes, [{ exam_id: 'e-p', topic_ids: ['top-truss'], replace: true }]);
  // The result reads the list just set, not the one it replaced.
  assertEquals(plan.topicReviews.map((r) => r.topic_id), ['top-truss']);
});

// --- Files attached to a report are kept where they belong.

const files = [
  { id: 'f-sheet', filename: 'odev3.pdf' },
  { id: 'f-photo', filename: 'cozumler.jpg' },
];

Deno.test('dosyadan çıkan görev dosyayı da taşır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    attachments: [files[0]!],
    extraction: extraction({
      attachmentTasks: [
        {
          topicId: 'top-truss',
          title: 'Ödev 3',
          type: 'problem_set',
          problemCount: 8,
          dueDate: null,
          instructions: null,
          fileIds: ['f-sheet'],
        },
      ],
    }),
  });
  const homework = plan.newTasks[0]!;
  assertEquals(plan.attachmentFilings, [
    { attachment_id: 'f-sheet', task_id: homework.id, topic_id: 'top-truss', via: 'new_task' },
  ]);
});

Deno.test('model dosyayı var olan göreve ya da konuya koyar; aynı konuya ikinci kopya olmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    attachments: files,
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed' })],
      attachmentPlacements: [
        { fileId: 'f-photo', taskId: 't-truss', topicId: null },
        // The same topic again: the task already shows it.
        { fileId: 'f-photo', taskId: null, topicId: 'top-truss' },
        { fileId: 'f-sheet', taskId: null, topicId: 'top-gauss' },
        { fileId: 'f-yok', taskId: 't-truss', topicId: null },
      ],
    }),
  });
  assertEquals(plan.attachmentFilings, [
    { attachment_id: 'f-sheet', task_id: null, topic_id: 'top-gauss', via: 'placed' },
    { attachment_id: 'f-photo', task_id: 't-truss', topic_id: 'top-truss', via: 'placed' },
  ]);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('yerleştirilmeyen dosya raporun konuştuğu tek göreve gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    attachments: [files[1]!],
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-carnot', outcome: 'completed' })],
    }),
  });
  assertEquals(plan.attachmentFilings, [
    { attachment_id: 'f-photo', task_id: 't-carnot', topic_id: 'top-carnot', via: 'inferred' },
  ]);
});

Deno.test('raporun eklediği tek iş, yerleştirilmeyen dosyayı alır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    attachments: [files[0]!],
    extraction: extraction({
      taskOutcomes: [outcome({ taskId: 't-carnot', outcome: 'completed' })],
      plannedWork: [
        {
          topicId: 'top-gauss',
          title: 'Fizik ödevi',
          type: 'problem_set',
          problemCount: null,
          isHomework: true,
          dueInDays: 3,
          dueDate: null,
          instructions: null,
          subtasks: [],
          replacesTaskIds: [],
          fileIds: [],
        },
      ],
    }),
  });
  const homework = plan.newTasks.find((task) => task.title === 'Fizik ödevi')!;
  assertEquals(plan.attachmentFilings, [
    { attachment_id: 'f-sheet', task_id: homework.id, topic_id: 'top-gauss', via: 'inferred' },
  ]);
});

Deno.test('belirsiz dosya tahmin edilmez, öğrenciye söylenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    attachments: [files[1]!],
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-truss', outcome: 'completed' }),
        outcome({ taskId: 't-carnot', outcome: 'completed' }),
      ],
    }),
  });
  assertEquals(plan.attachmentFilings, []);
  assertEquals(plan.notes.some((note) => note.includes('cozumler.jpg')), true);
});

Deno.test('ek yoksa yerleştirme de yok', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({ taskOutcomes: [outcome({ taskId: 't-truss', outcome: 'completed' })] }),
  });
  assertEquals(plan.attachmentFilings, []);
  assertEquals(plan.notes, []);
});

Deno.test('"ödev verildi, PDF\'i ekte": cümle ve dosya tek ödev olur, gün cümleden gelir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    attachments: [files[0]!],
    extraction: extraction({
      attachmentTasks: [
        {
          topicId: 'top-gauss',
          title: 'Ödev 4: Gauss soruları',
          type: 'problem_set',
          problemCount: 4,
          dueDate: null,
          instructions: null,
          fileIds: ['f-sheet'],
        },
      ],
      plannedWork: [
        {
          topicId: null,
          title: 'Fizik ödevi',
          type: 'problem_set',
          problemCount: null,
          isHomework: true,
          dueInDays: 3,
          dueDate: null,
          instructions: null,
          subtasks: ['1-2. sorular', '3-4. sorular'],
          replacesTaskIds: ['t-truss'],
          fileIds: ['f-sheet'],
        },
      ],
    }),
  });
  const homework = plan.newTasks.filter((task) => task.parent_task_id === null);
  assertEquals(homework.map((task) => [task.title, task.due_date]), [['Ödev 4: Gauss soruları', '2026-10-08']]);
  assertEquals(
    plan.newTasks.filter((task) => task.parent_task_id === homework[0]!.id).map((task) => [task.title, task.due_date]),
    [
      ['1-2. sorular', '2026-10-08'],
      ['3-4. sorular', '2026-10-08'],
    ],
  );
  assertEquals(plan.taskRemovals.map((removal) => removal.task_id), ['t-truss']);
  assertEquals(plan.attachmentFilings, [
    { attachment_id: 'f-sheet', task_id: homework[0]!.id, topic_id: 'top-gauss', via: 'new_task' },
  ]);
  assertEquals(plan.droppedReferences, 0);
});

// --- The sprint asked for again: what it would write again as it is stays.

const reviewed = (id: string, title: string) => ({
  id,
  title,
  weekNumber: 2,
  position: 0,
  easeFactor: 2.5,
  repetitions: 2,
  nextReviewOn: null,
  completedSteps: ['concept_note', 'quiz', 'feynman'] as ('concept_note' | 'quiz' | 'feynman')[],
  recentFailures: 0,
  lastAccuracy: null,
  openMistakes: 0,
});
const tomorrowExam = { id: 'e-tmrw', courseId: 'c-phys', title: 'Fizik vize', examDate: '2026-10-06' };
const sprintAgain = (sprintTasks: CandidateTask[], addOnly = false) =>
  planCheckinEffects({
    logDate: TODAY,
    tasks: sprintTasks,
    topics,
    exams: [tomorrowExam],
    capacityByWeekday: WIDE,
    cramContexts: [
      { examId: 'e-tmrw', topics: [reviewed('top-gauss', 'Gauss'), reviewed('top-truss', 'Kafes')], committedByDate: {} },
    ],
    extraction: extraction({ examPlans: [{ examId: 'e-tmrw' }] }),
    addOnlySprintExamIds: addOnly ? ['e-tmrw'] : [],
  });

Deno.test('sınav planı ikinci kez istenince aynı görevleri silip yeniden yazmaz', () => {
  const first = sprintAgain([]);
  const written = first.newTasks.filter((t) => t.source === 'exam_cram');
  assertEquals(written.map((t) => [t.topic_id, t.type, t.due_date]), [
    ['top-gauss', 'spaced_review', TODAY],
    ['top-truss', 'spaced_review', TODAY],
  ]);

  const asCandidates = written.map((row) =>
    task(row.id, row.topic_id, { type: row.type, dueDate: row.due_date, source: 'exam_cram', originExamId: 'e-tmrw', title: row.title }),
  );
  const again = sprintAgain(asCandidates);
  assertEquals(again.taskRemovals, []);
  assertEquals(again.newTasks, []);
  assertEquals(again.schedule.examPlans, [{ examId: 'e-tmrw', tasks: 0, days: 1, mixedSets: 0, kept: 2 }]);
});

Deno.test('sınav planı mevcutları koru modunda hiçbir görevi kaldırmaz, olanı yeniden eklemez', () => {
  const old = [
    // An untouched set from the earlier plan, and a review already waiting for Gauss.
    task('old-set', 'top-gauss', { source: 'exam_cram', originExamId: 'e-tmrw', type: 'mock_exam', dueDate: '2026-10-03' }),
    task('old-step', 'top-gauss', { source: 'exam_cram', originExamId: 'e-tmrw', parentTaskId: 'old-set', dueDate: '2026-10-03' }),
    task('gauss-review', 'top-gauss', { type: 'spaced_review', dueDate: TODAY, source: 'manual' }),
  ];
  const replace = sprintAgain(old);
  assertEquals(replace.taskRemovals.map((r) => r.task_id), ['old-set']);

  const keep = sprintAgain(old, true);
  assertEquals(keep.taskRemovals, []);
  assertEquals(keep.newTasks.map((t) => [t.topic_id, t.type]), [['top-truss', 'spaced_review']]);
  assertEquals(keep.schedule.examPlans[0]?.kept, 1);
});

Deno.test('tek adım tek başına taşınır: kartın geri kalanı yerinde kalır', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', TUESDAY),
    topics,
    extraction: extraction({}),
    stepMoves: [{ taskId: 'L-f', dueInDays: 3 }],
  });
  assertEquals(plan.taskMoves, [{ task_id: 'L-f', due_date: '2026-10-08' }]);
});

Deno.test('aynı adım taskReschedules ile verilirse bütün kart gider', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', TUESDAY),
    topics,
    extraction: extraction({ taskReschedules: [{ taskId: 'L-f', dueInDays: 3 }] }),
  });
  assertEquals(plan.taskMoves.map((move) => move.task_id).sort(), ['L', 'L-c', 'L-f']);
});

Deno.test('stepMoves bir kapsayıcıyı adımsız bırakmaz, bilinmeyen görevi sayar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: learningCard('L', 'top-truss', TUESDAY),
    topics,
    extraction: extraction({}),
    stepMoves: [{ taskId: 'L', dueInDays: 3 }, { taskId: 'yok', dueInDays: 1 }],
  });
  assertEquals(plan.taskMoves.map((move) => move.task_id).sort(), ['L', 'L-c', 'L-f']);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('0/5 düşük skorlu görev kapanır ama score_passed=false ve 1 günlük kısa tekrar alır (1.1, R14)', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-rev', 'top-carnot', { type: 'spaced_review', targetCount: 5 })],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-rev', outcome: 'completed', problemsSolved: 5, correctCount: 0 }),
      ],
    }),
  });
  assertEquals(plan.taskUpdates.length, 1);
  assertEquals(plan.taskUpdates[0]?.new_status, 'completed');
  assertEquals(plan.taskUpdates[0]?.correct_count, 0);
  assertEquals(plan.taskUpdates[0]?.score_passed, false);
  const rev = plan.topicReviews.find((r) => r.topic_id === 'top-carnot');
  assertEquals(rev?.quality, 1);
  assertEquals(rev?.interval_days, 1);
  assertEquals(rev?.repetitions, 0);
});

Deno.test('7/10 başarılı skor score_passed=true olarak işaretlenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [task('t-q', 'top-carnot', { type: 'quiz', targetCount: 10 })],
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-q', outcome: 'completed', problemsSolved: 10, correctCount: 7 }),
      ],
    }),
  });
  assertEquals(plan.taskUpdates[0]?.score_passed, true);
});

Deno.test('sabitlenmiş görev dayClearances, courseHolds, dayLoads ve backlogActions tarafından oynatılmaz ve uyarılır (2.3)', () => {
  const pinnedTask = task('t-pin', 'top-carnot', { dueDate: TODAY, pinned: true, estimatedMinutes: 45 });
  const openTask = task('t-open', 'top-carnot', { dueDate: TODAY, pinned: false, estimatedMinutes: 45 });

  const cleared = planCheckinEffects({
    logDate: TODAY,
    tasks: [pinnedTask, openTask],
    topics,
    extraction: extraction({
      dayClearances: [{ daysAhead: 0, untilDaysAhead: null, spreadFromDaysAhead: null, everyWeek: false, reason: 'yoğun' }],
    }),
  });
  assertEquals(cleared.taskMoves.some((m) => m.task_id === 't-pin'), false);
  assertEquals(cleared.taskMoves.some((m) => m.task_id === 't-open'), true);
  assertEquals(cleared.notes.some((n) => n.includes('sabitlenmiş')), true);

  const held = planCheckinEffects({
    logDate: TODAY,
    tasks: [pinnedTask, openTask],
    topics,
    courses: [{ id: 'c-thermo', name: 'Thermodynamics' }],
    extraction: extraction({
      courseHolds: [{ mode: 'pause', courseIds: ['c-thermo'], fromDaysAhead: 0, untilDaysAhead: 2 }],
    }),
  });
  assertEquals(held.taskMoves.some((m) => m.task_id === 't-pin'), false);
  assertEquals(held.taskMoves.some((m) => m.task_id === 't-open'), true);
  assertEquals(held.notes.some((n) => n.includes('sabitlenmiş')), true);

  const loaded = planCheckinEffects({
    logDate: TODAY,
    tasks: [pinnedTask, openTask],
    topics,
    extraction: extraction({
      dayLoads: [{ daysAhead: 0, untilDaysAhead: null, minutes: 30 }],
    }),
  });
  assertEquals(loaded.taskMoves.some((m) => m.task_id === 't-pin'), false);
  assertEquals(loaded.taskMoves.some((m) => m.task_id === 't-open'), true);
  assertEquals(loaded.notes.some((n) => n.toLocaleLowerCase('tr').includes('sabitlenmiş')), true);

  const latePinned = task('t-late-pin', 'top-truss', { dueDate: '2026-10-01', pinned: true, estimatedMinutes: 30 });
  const lateFree = task('t-late-free', 'top-truss', { dueDate: '2026-10-01', pinned: false, estimatedMinutes: 30 });
  const backlogSpread = planCheckinEffects({
    logDate: TODAY,
    tasks: [latePinned, lateFree],
    topics,
    extraction: extraction({
      backlogActions: [{ action: 'spread' }],
    }),
  });
  assertEquals(backlogSpread.taskMoves.some((m) => m.task_id === 't-late-pin'), false);
  assertEquals(backlogSpread.taskMoves.some((m) => m.task_id === 't-late-free'), true);
  assertEquals(backlogSpread.notes.some((n) => n.includes('sabitlenmiş')), true);

  // Direct pin toggle works and emits both pins and taskEdits for undo.
  const pinToggle = planCheckinEffects({
    logDate: TODAY,
    tasks: [openTask],
    topics,
    extraction: extraction({}),
    pins: [{ taskId: 't-open', pinned: true }],
  });
  assertEquals(pinToggle.pins, [{ task_id: 't-open', pinned: true }]);
  assertEquals(pinToggle.taskEdits.some((e) => e.task_id === 't-open' && e.fields.pinned === true), true);
});

Deno.test('studyStepNoPrereqs (includePrerequisites=false) önkoşul eklemeden yalnızca istenen adımı oluşturur (2.2)', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics: [{ ...topics[0]!, loopSteps: [] }],
    extraction: extraction({
      studySteps: [{ topicId: 'top-truss', step: 'quiz', dueInDays: 0, reason: '' }],
    }),
    commandState: {
      loops: { 'top-truss': { done: [], open: [], taught: 'taught' } },
      days: [{ date: TODAY, budgetMinutes: 180, plannedMinutes: 0, uncapped: false }],
      teachingDays: {},
      termWeek: {},
      examTopics: {},
    },
    studyStepNoPrereqs: new Set([0]),
  });
  assertEquals(plan.newTasks.map((t) => t.type), ['quiz']);
  assertEquals(plan.studyStepOutcomes?.[0]?.status, 'applied');
});

Deno.test('taskRemovals keepLoop varsayılanı true, false geçilebilir ve suppressUntil aktarılır (2.6)', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskRemovals: [
        { taskId: 't-truss', reason: 'atla' },
        { taskId: 't-carnot', reason: 'sıfırla' },
      ],
    }),
    removalOptions: {
      't-truss': { keepLoop: true, suppressUntil: '2026-10-15' },
      't-carnot': { keepLoop: false },
    },
  });
  assertEquals(plan.taskRemovals, [
    { task_id: 't-truss', reason: 'atla', keep_loop: true, suppress_until: '2026-10-15' },
    { task_id: 't-carnot', reason: 'sıfırla', keep_loop: false },
  ]);
});

Deno.test('courseHolds (R10): 12 tekrar görevini kapasiteyi aşmadan dengeli dağıtır', () => {
  const twelveReviews = Array.from({ length: 12 }, (_, i) =>
    task(`rev-${i + 1}`, 'top-truss', {
      type: 'spaced_review',
      title: `Tekrar ${i + 1}`,
      dueDate: TODAY,
      estimatedMinutes: 15,
      source: 'spaced_repetition',
    }),
  );
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: twelveReviews,
    topics,
    courses: [{ id: 'c-statics', name: 'Statics' }],
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
    extraction: extraction({
      courseHolds: [{ mode: 'pause', courseIds: ['c-statics'], fromDaysAhead: 0, untilDaysAhead: 1 }],
    }),
  });

  assertEquals(plan.taskMoves.length, 12);
  const minutesByDay = new Map<string, number>();
  for (const move of plan.taskMoves) {
    assertEquals(move.due_date > '2026-10-06', true, `hold bitişi 2026-10-06 sonrası olmalı: ${move.due_date}`);
    minutesByDay.set(move.due_date, (minutesByDay.get(move.due_date) ?? 0) + 15);
  }
  for (const [day, mins] of minutesByDay.entries()) {
    assertEquals(mins <= 60, true, `${day} günü kapasiteyi aştı: ${mins} dk`);
  }
  assertEquals(minutesByDay.size >= 3, true, 'tek güne yığılmamalı');
});

Deno.test('noNewTopicBeforeExam (2.8): sınav arifesine yeni konu taşınınca uyarı döner', () => {
  const examDate = '2026-10-08'; // eve = 2026-10-07 (dueInDays = 2)
  const freshTask = task('t-fresh', 'top-truss', { type: 'concept_note', dueDate: TODAY, status: 'pending' });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [freshTask],
    topics: [{ ...topics[0]!, loopSteps: [] }],
    exams: [{ id: 'ex-stat', courseId: 'c-statics', title: 'Statics Midterm', examDate }],
    noNewTopicBeforeExam: true,
    extraction: extraction({
      taskReschedules: [{ taskId: 't-fresh', dueInDays: 2 }],
    }),
  });
  assertEquals(plan.taskMoves.some((m) => m.task_id === 't-fresh' && m.due_date === '2026-10-07'), true);
  assertEquals(plan.notes.some((n) => n.includes('noNewTopicBeforeExam') || n.includes('sınavından bir gün önce')), true);
});

Deno.test('taskEdits & customWork (2.9, R11): konu bağlantısını genel konuya çekme ve döngüsüz özel görev', () => {
  const generalTopic: CandidateTopic = {
    id: 'top-statics-gen',
    courseId: 'c-statics',
    title: 'Genel',
    courseName: 'Statics',
    weekNumber: null,
    position: 0,
    srs: { easeFactor: 2.5, intervalDays: 0, repetitions: 0 },
    nextReviewOn: null,
    lastReviewedOn: null,
    loopSteps: [],
    isGeneral: true,
  };
  const hw = task('t-hw2', 'top-truss', { title: 'HW 2', source: 'homework', type: 'problem_set', estimatedMinutes: 45 });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [hw],
    topics: [...topics, generalTopic],
    courses: [{ id: 'c-statics', name: 'Statics' }],
    extraction: extraction({}),
    extraTaskEdits: [
      { taskId: 't-hw2', title: 'HW 2 (Güncel)', estimateMinutes: 60, note: 'Bölüm 3', topicId: 'top-statics-gen' },
    ],
    customWork: [
      {
        courseId: 'c-statics',
        topicId: 'top-statics-gen',
        title: 'Lab Raporu 1',
        kind: 'lab_report',
        dueInDays: 1,
        dueDate: '2026-10-08',
        estimateMinutes: 50,
        steps: ['Verileri düzenle', 'Grafik çiz'],
        urgent: true,
      },
    ],
  });

  assertEquals(plan.taskEditOutcomes?.[0]?.status, 'applied');
  assertEquals(plan.taskEdits[0]?.fields.topic_id, 'top-statics-gen');
  assertEquals(plan.taskEdits[0]?.fields.title, 'HW 2 (Güncel)');
  assertEquals(plan.taskEdits[0]?.fields.estimated_minutes, 60);
  assertEquals(plan.taskNotes.some((n) => n.task_id === 't-hw2' && n.body === 'Bölüm 3'), true);

  assertEquals(plan.customWorkOutcomes?.[0]?.status, 'applied');
  const created = plan.newTasks.find((t) => t.title === 'Lab Raporu 1');
  assertEquals(created?.topic_id, 'top-statics-gen');
  assertEquals(created?.is_extra, true);
  assertEquals(created?.is_priority, true);
  // Two or more steps make a card with its steps under it, like homework with parts:
  // the card has no estimate of its own, the steps share the 50 minutes.
  assertEquals(created?.estimated_minutes, null);
  const stepRows = plan.newTasks.filter((t) => t.parent_task_id === created?.id);
  assertEquals(stepRows.map((t) => t.title), ['Verileri düzenle', 'Grafik çiz']);
  assertEquals(stepRows.reduce((sum, t) => sum + (t.estimated_minutes ?? 0), 0), 50);
  assertEquals(stepRows.every((t) => t.is_extra === true), true);
});

Deno.test('customWork: day çalışma günüdür, dueDate yalnız son teslim notu; teslimden sonraki gün reddedilir (H5)', () => {
  const work = (dueInDays: number, dueDate?: string) => ({
    courseId: topics[0]!.courseId,
    topicId: topics[0]!.id,
    title: `Rapor ${dueInDays}`,
    kind: 'lab_report' as const,
    dueInDays,
    ...(dueDate ? { dueDate } : {}),
    estimateMinutes: 40,
  });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({}),
    customWork: [work(1, '2026-10-09'), work(6, '2026-10-09'), work(2)],
  });
  const [first, , third] = [0, 1, 2].map((i) => plan.newTasks.find((t) => t.id === plan.customWorkOutcomes?.[i]?.taskId));
  assertEquals(first?.due_date, '2026-10-06');
  assertEquals(first?.instructions, 'Son teslim: 2026-10-09');
  assertEquals(plan.customWorkOutcomes?.[0]?.reason, '2026-10-06 gününe eklendi; son teslim 2026-10-09.');
  assertEquals(plan.customWorkOutcomes?.[1]?.status, 'rejected');
  assertEquals(third?.due_date, '2026-10-07');
  assertEquals(third?.instructions, null);
  assertEquals(plan.newTasks.length, 2);
});

Deno.test('Defter kapalıyken somut hata deftere yazılmaz, zorlanma yine listelenir', () => {
  const input = {
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction({
      taskOutcomes: [
        outcome({ taskId: 't-carnot', outcome: 'failed', weakConcept: 'Carnot verimi', weakDetail: 'sıcaklığı Kelvin yapmadım', weakConcrete: true }),
      ],
    }),
  };
  assertEquals(planCheckinEffects(input).topicMistakes.length, 1);
  const plan = planCheckinEffects({ ...input, hiddenModules: ['notebook'] });
  assertEquals(plan.topicMistakes, []);
  assertEquals(plan.struggles.map((row) => [row.label, row.concrete]), [['Carnot verimi', false]]);
  // The work itself goes on: the failed task still gets its retry.
  assertEquals(plan.newTasks.length, 1);
});
