import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { CandidateTask, CheckinPlan } from '../../daily-checkin/planner.ts';
import { ThreadHandles } from '../handles.ts';
import { buildTaskDiff, formatTaskDiff, invertDiffForUndo } from './task-diff.ts';

const EMPTY_PLAN: CheckinPlan = {
  summary: 'test',
  taskUpdates: [],
  taskEdits: [],
  taskGroups: [],
  taskUngroups: [],
  taskNotes: [],
  timeLogs: [],
  examChanges: [],
  examScopes: [],
  examResults: [],
  mistakeResolutions: [],
  extraWork: [],
  priorities: [],
  pins: [],
  examLinks: [],
  attachmentFilings: [],
  topicReviews: [],
  completionDays: [],
  newTasks: [],
  topicFlags: [],
  topicMistakes: [],
  taskRemovals: [],
  taskMoves: [],
  moveMeta: {},
  blockWeekdays: [],
  reopenWeekdays: [],
  clearedDates: [],
  capacityWaiver: null,
  dateBudgetChanges: [],
  unwaivedDates: [],
  coveredDates: [],
  questions: [],
  reminders: [],
  struggles: [],
  unmatchedMentions: [],
  notes: [],
  stepReasons: {},
  studyStepOutcomes: {},
  plannedWorkOutcomes: {},
  mixedSetOutcomes: {},
  schedule: {
    missedDates: [],
    dayBudgets: [],
    holds: [],
    bulkCompletedTaskIds: [],
    examPlans: [],
    swaps: [],
    syllabusOrders: [],
    tidies: [],
    backlog: [],
  },
  droppedReferences: 0,
  customWorkOutcomes: {},
  taskEditOutcomes: {},
  examChangeOutcomes: {},
};

function makeTask(id: string, overrides: Partial<CandidateTask> = {}): CandidateTask {
  return {
    id,
    topicId: 'top-1',
    title: `Görev ${id}`,
    type: 'quiz',
    status: 'pending',
    dueDate: '2026-12-04',
    targetCount: 10,
    completedCount: 0,
    estimatedMinutes: 30,
    instructions: null,
    source: 'ai_weekly_plan',
    parentTaskId: null,
    originExamId: null,
    isPriority: false,
    pinned: false,
    ...overrides,
  };
}

Deno.test('buildTaskDiff distinguishes requested vs side_effect moves and added tasks, and stays byte-identical between dry_run and apply', () => {
  const before = [
    makeTask('task-a', { title: 'Termo quiz', dueDate: '2026-12-04' }),
    makeTask('task-b', { title: 'Statik ödev', dueDate: '2026-12-04' }),
    makeTask('task-c', { title: 'Silinen görev', dueDate: '2026-12-05' }),
  ];

  const plan: CheckinPlan = {
    ...EMPTY_PLAN,
    newTasks: [
      {
        id: 'new-1',
        topic_id: 'top-1',
        title: 'Ek quiz',
        type: 'quiz',
        due_date: '2026-12-05',
        target_count: 10,
        estimated_minutes: 30,
        instructions: null,
        source: 'manual',
        rescheduled_from_task_id: null,
        parent_task_id: null,
        is_extra: true,
      },
      {
        id: 'new-2',
        topic_id: 'top-1',
        title: 'Konsept önkoşulu',
        type: 'concept_note',
        due_date: '2026-12-05',
        target_count: null,
        estimated_minutes: 25,
        instructions: null,
        source: 'manual',
        rescheduled_from_task_id: null,
        parent_task_id: null,
      },
    ],
    stepReasons: { 'new-2': 'sıra atlanmasın diye öne eklendi' },
    taskMoves: [
      { task_id: 'task-a', due_date: '2026-12-06' },
      { task_id: 'task-b', due_date: '2026-12-07' },
    ],
    moveMeta: {
      'task-a': { cause: 'requested' },
      'task-b': { cause: 'side_effect', reason: 'günün kapasitesini aştığı için kaydırıldı' },
    },
    taskRemovals: [{ task_id: 'task-c', reason: 'öğrenci sildi', keep_loop: true }],
    pins: [{ task_id: 'task-a', pinned: true }],
  };

  // Seed handles with existing tasks.
  const realHandles = ThreadHandles.from(null);
  for (const t of before) realHandles.of('T', t.id);
  const storedBeforeDryRun = realHandles.toStored();

  // dry_run uses cloned handles: must NOT mutate realHandles!
  const dryHandles = ThreadHandles.from(storedBeforeDryRun);
  const dryDiff = buildTaskDiff(plan, before, dryHandles);
  assertEquals(realHandles.toStored(), storedBeforeDryRun);

  // apply runs on realHandles: diff must match dry_run byte-for-byte!
  const applyDiff = buildTaskDiff(plan, before, realHandles);
  assertEquals(dryDiff, applyDiff);

  const addedReq = applyDiff.find((d) => d.title === 'Ek quiz');
  assertEquals(addedReq?.change, 'added');
  assertEquals(addedReq?.cause, 'requested');
  assertEquals(addedReq?.reason, 'döngüsü bitmiş konuya ek görev');

  const addedSide = applyDiff.find((d) => d.title === 'Konsept önkoşulu');
  assertEquals(addedSide?.change, 'added');
  assertEquals(addedSide?.cause, 'side_effect');

  const movedReq = applyDiff.find((d) => d.title === 'Termo quiz' && d.change === 'moved');
  assertEquals(movedReq?.cause, 'requested');
  assertEquals(movedReq?.from, '2026-12-04');
  assertEquals(movedReq?.to, '2026-12-06');

  const movedSide = applyDiff.find((d) => d.title === 'Statik ödev' && d.change === 'moved');
  assertEquals(movedSide?.cause, 'side_effect');
  assert(movedSide?.reason?.includes('kapasite'));

  const pinned = applyDiff.find((d) => d.change === 'pinned');
  assertEquals(pinned?.task, 'T1');
  assertEquals(pinned?.reason, 'sabitlendi');

  const rendered = formatTaskDiff(applyDiff);
  assert(rendered.includes('[yan etki]'));
  assert(rendered.includes('📌'));
});

Deno.test('buildTaskDiff marks failed scored completions and invertDiffForUndo reverses changes', () => {
  const before = [makeTask('t1', { title: 'Tekrar testi', targetCount: 5 })];
  const plan: CheckinPlan = {
    ...EMPTY_PLAN,
    taskUpdates: [
      {
        task_id: 't1',
        new_status: 'completed',
        completed_count: 5,
        correct_count: 0,
        score_passed: false,
        problems_solved: 5,
        confidence_level: null,
        note: null,
      },
    ],
  };
  const handles = ThreadHandles.from(null);
  handles.of('T', 't1');
  const diff = buildTaskDiff(plan, before, handles);
  assertEquals(diff.length, 1);
  assertEquals(diff[0]?.change, 'completed');
  assert(diff[0]?.reason?.includes('0/5'));
  assert(diff[0]?.reason?.includes('başarısız'));

  const undone = invertDiffForUndo(diff);
  assertEquals(undone[0]?.change, 'reopened');
  assertEquals(undone[0]?.reason, 'geri alındı');
});

Deno.test('a removed group lists its unfinished steps as side effects (bug report, extra observation)', () => {
  const group = makeTask('grp', { title: 'Deneme sınavı', type: 'mock_exam' as CandidateTask['type'], dueDate: '2026-12-16' });
  const open = makeTask('s1', { title: 'Bölüm 1', parentTaskId: 'grp', dueDate: '2026-12-16' });
  const doneStep = makeTask('s2', { title: 'Bölüm 2', parentTaskId: 'grp', status: 'completed' });
  const reported = makeTask('s3', { title: 'Bölüm 3', parentTaskId: 'grp' });
  const other = makeTask('x', { title: 'Başka iş' });
  const plan: CheckinPlan = {
    ...EMPTY_PLAN,
    taskRemovals: [{ task_id: 'grp', reason: 'gerek yok', keep_loop: true }],
    taskUpdates: [
      {
        task_id: 's3',
        new_status: 'completed',
        completed_count: null,
        confidence_level: null,
        problems_solved: null,
        correct_count: null,
        score_passed: null,
        note: null,
      } as CheckinPlan['taskUpdates'][number],
    ],
  };
  const diff = buildTaskDiff(plan, [group, open, doneStep, reported, other]);
  const removed = diff.filter((row) => row.change === 'removed');
  assertEquals(removed.map((row) => [row.task, row.cause]), [['grp', 'requested'], ['s1', 'side_effect']]);
  assertEquals(removed[1]!.from, '2026-12-16');
  assert(removed[1]!.reason?.includes('Deneme sınavı'));
});
