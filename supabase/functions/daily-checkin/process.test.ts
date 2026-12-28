// A report with files waits for the student's yes (security R-09): what is
// shown is what is applied, and nothing is written before that.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  CheckinExtractionSchema,
  type CheckinExtraction,
  type CheckinPreview,
  CheckinPreviewSchema,
  DailyCheckinAnswerSchema,
  DailyCheckinRequestSchema,
  type DailyCheckinResponse,
} from '../_shared/contracts/daily-checkin.contract.ts';
import { type CandidateTask, type CandidateTopic, type CheckinPlan, planChangesAnything } from './planner.ts';
import { processReport, type ProcessInput, type ReportReading } from './process.ts';
import { describePlan } from './describe.ts';

const TODAY = '2026-12-28';
const LOG = '10000000-0000-4000-8000-000000000001';
const EARLIER = '10000000-0000-4000-8000-000000000002';
const uuid = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TOPIC = uuid(900);

const topics = [
  { id: TOPIC, courseId: uuid(800), title: 'Entropi', courseName: 'Termodinamik', weekNumber: 1, position: 0, srs: { easeFactor: 2.5, intervalDays: 6, repetitions: 2 }, loopSteps: ['feynman', 'quiz'] },
] as unknown as CandidateTopic[];
const task = (n: number, title = `Görev ${n}`): CandidateTask =>
  ({
    id: uuid(n), topicId: TOPIC, title, type: 'problem_set', status: 'pending', dueDate: TODAY, targetCount: 10, completedCount: 0,
    estimatedMinutes: 60, instructions: null, source: 'ai_weekly_plan', parentTaskId: null, originExamId: null, isPriority: false,
  }) as CandidateTask;

const LISTS = [
  'taskOutcomes', 'bulkOutcomes', 'topicStruggles', 'unmatchedMentions', 'attachmentTasks', 'advancedMaterialTopics', 'taskRemovals', 'plannedWork',
  'studySteps', 'taskBreakdowns', 'dayClearances', 'reopenedWeekdays', 'capacityWaivers', 'capacityWaiverRemovals', 'dayBudgets', 'dayLoads',
  'courseHolds', 'dayTargets', 'taskReschedules', 'taskEdits', 'taskGroups', 'taskNotes', 'timeLogs', 'examChanges', 'mistakeResolutions', 'extraWork',
  'examResults', 'attachmentPlacements', 'priorities', 'examPlans', 'reminders', 'taskUngroups', 'daySwaps', 'syllabusOrders', 'weekTidies',
  'backlogActions', 'examScopes', 'infoRequests',
];
const extraction = (over: Partial<CheckinExtraction>): CheckinExtraction =>
  ({ summary: 'Özet', undoPreviousReport: false, ...Object.fromEntries(LISTS.map((key) => [key, []])), ...over }) as CheckinExtraction;

/** The one thing this file "asked for": take tasks off the plan. */
const removals = (...ids: number[]) => extraction({ taskRemovals: ids.map((n) => ({ taskId: uuid(n), reason: null })) as CheckinExtraction['taskRemovals'] });

interface Setup {
  tasks?: CandidateTask[];
  files?: number;
  previous?: boolean;
}

function world({ tasks = [task(1), task(2)], files = 1, previous = false }: Setup = {}) {
  const wrote: string[] = [];
  let kept: { reading: ReportReading; preview: CheckinPreview } | null = null;
  let appliedPlan: CheckinPlan | null = null;
  let saved: DailyCheckinResponse | null = null;
  const repo = {
    loadContext: () => Promise.resolve({ tasks, topics, courses: [], exams: [], openMistakes: [], sessionNotes: [], sideTasks: [], hiddenModules: [], studyStyle: 'original' }),
    loadAttachments: () => Promise.resolve(Array.from({ length: files }, (_, n) => ({ id: uuid(700 + n), filename: 'odev.xyz', mimeType: 'application/x-yok', bytes: new Uint8Array(3) }))),
    loadCommandState: () => Promise.resolve(null),
    loadExamTopics: () => Promise.resolve({}),
    loadCramContexts: () => Promise.resolve({ contexts: [], sprintTasks: [] }),
    loadCapacity: () => Promise.resolve(null),
    findPreviousReport: () => Promise.resolve(previous ? { id: EARLIER, logDate: '2026-12-27', reverted: false } : null),
    undoPreviousReport: () => {
      wrote.push('undo');
      return Promise.resolve(previous ? { id: EARLIER, logDate: '2026-12-27' } : null);
    },
    apply: (_id: string, _model: string, plan: CheckinPlan) => {
      wrote.push('apply');
      appliedPlan = plan;
      return Promise.resolve({ createdTaskIds: [], removedTaskIds: plan.taskRemovals.map((row) => row.task_id), movedTaskIds: [], mistakesRecorded: 0 });
    },
    fileAttachments: () => {
      wrote.push('files');
      return Promise.resolve({ filed: [], notes: [] });
    },
    saveResult: (_id: string, result: DailyCheckinResponse) => {
      saved = result;
      return Promise.resolve();
    },
    holdForApproval: (_id: string, reading: ReportReading, preview: CheckinPreview) => {
      kept = { reading, preview };
      return Promise.resolve();
    },
    clearPreview: () => {
      kept = null;
      return Promise.resolve();
    },
  } as unknown as ProcessInput['repo'];
  let asked = 0;
  const run = (over: Partial<ProcessInput> & { says?: CheckinExtraction } = {}) =>
    processReport({
      repo,
      claimed: { id: LOG, logDate: TODAY, rawText: 'Bugün ödevi bitirdim.' },
      review: true,
      approved: null,
      read: () => {
        asked += 1;
        return Promise.resolve({ model: 'deneme', extraction: over.says ?? removals(1) });
      },
      log: { info: () => {}, error: () => {} },
      ...over,
    });
  return { run, tasks, wrote, kept: () => kept, asked: () => asked, applied: () => appliedPlan, saved: () => saved };
}

Deno.test('a report with a file is shown first and writes nothing', async () => {
  const w = world();
  const outcome = await w.run();
  assert(outcome.kind === 'held');
  assertEquals(outcome.preview.changes, [{ kind: 'removed', text: '"Görev 1" kaldırıldı.' }]);
  assertEquals(w.wrote, []);
  CheckinPreviewSchema.parse(outcome.preview);
});

Deno.test('approving applies that list without asking the model again', async () => {
  const w = world();
  await w.run();
  const outcome = await w.run({ approved: w.kept() });
  assert(outcome.kind === 'applied');
  assertEquals(w.asked(), 1);
  assertEquals(w.applied()?.taskRemovals.map((row) => row.task_id), [uuid(1)]);
  assertEquals(w.wrote, ['apply', 'files']);
  assertEquals([w.kept(), w.saved()?.dailyLogId], [null, LOG]);
});

Deno.test('a plan that moved on in between applies nothing: the new list is shown', async () => {
  const w = world();
  await w.run({ says: removals(1, 2) });
  const first = w.kept()!;
  // The student deleted the second task by hand meanwhile.
  w.tasks.splice(1, 1);
  const second = await w.run({ approved: first });
  assert(second.kind === 'held' && second.preview.renewed);
  assertEquals(second.preview.changes, [{ kind: 'removed', text: '"Görev 1" kaldırıldı.' }]);
  assert(second.preview.version !== first.preview.version);
  assertEquals(w.wrote, []);
  assertEquals((await w.run({ approved: w.kept() })).kind, 'applied');
});

Deno.test('no file, or an app that cannot ask: applied at once, as before', async () => {
  assertEquals((await world({ files: 0 }).run()).kind, 'applied');
  const phone = world();
  assertEquals((await phone.run({ review: false })).kind, 'applied');
  assertEquals(phone.wrote, ['apply', 'files']);
});

Deno.test('a file that changes nothing asks nothing', async () => {
  assertEquals((await world().run({ says: extraction({}) })).kind, 'applied');
});

Deno.test('"öncekini geri al" in such a report is told in the list, and done only after the yes', async () => {
  const w = world({ previous: true });
  const says = { ...removals(1), undoPreviousReport: true };
  const held = await w.run({ says });
  assert(held.kind === 'held');
  assertEquals(held.preview.changes[0], { kind: 'removed', text: 'Önceki değerlendirme (dün) geri alınır.' });
  assertEquals(w.wrote, []);
  assertEquals((await w.run({ approved: w.kept() })).kind, 'applied');
  assertEquals(w.wrote[0], 'undo');
});

Deno.test('the list leaves nothing out, however long: each task by name', async () => {
  const many = Array.from({ length: 38 }, (_, n) => task(n + 1));
  const held = await world({ tasks: many }).run({ says: removals(...many.map((_, n) => n + 1)) });
  assert(held.kind === 'held');
  assertEquals(held.preview.changes.length, 38);
  assert(held.preview.changes.every((change) => change.text.endsWith('kaldırıldı.')));
});

/** A plan with one effect of one kind, to see that the student would be told of it. */
const ONE_OF_EACH: Record<string, unknown> = {
  newTasks: { id: uuid(50), title: 'Yeni', topic_id: TOPIC, due_date: TODAY, source: 'manual', parent_task_id: null, rescheduled_from_task_id: null, type: 'problem_set' },
  taskRemovals: { task_id: uuid(1) },
  taskMoves: { task_id: uuid(1), due_date: '2026-12-30' },
  taskUpdates: { task_id: uuid(1), new_status: 'completed', completed_count: null, correct_count: null, problems_solved: null },
  taskEdits: { task_id: uuid(1), fields: { title: 'Başka ad' } },
  taskGroups: { parent_task_id: uuid(1), child_task_ids: [uuid(2)] },
  taskUngroups: uuid(1),
  taskNotes: { task_id: uuid(1), body: 'şu adrese bak' },
  timeLogs: { task_id: uuid(1), minutes: 30 },
  topicReviews: { topic_id: TOPIC, next_review_on: '2027-01-03' },
  topicFlags: { topic_id: TOPIC, has_advanced_material: true },
  topicMistakes: { topic_id: TOPIC, body: 'İşareti karıştırdım' },
  examChanges: { action: 'insert', title: 'Final', exam_id: null, exam_date: '2027-01-10' },
  examScopes: { exam_id: uuid(60), topic_ids: [TOPIC], replace: true },
  examResults: { exam_id: uuid(60), note: null },
  mistakeResolutions: { id: uuid(70) },
  extraWork: { topic_id: TOPIC, target_count: 5, correct_count: null, session_minutes: null, on_date: TODAY },
  priorities: { task_id: uuid(1), is_priority: true },
  pins: { task_id: uuid(1), pinned: true },
  blockWeekdays: 3,
  reopenWeekdays: 3,
  attachmentFilings: { attachment_id: uuid(700), task_id: uuid(1), topic_id: TOPIC },
};
const EMPTY_PLAN = {
  summary: '', newTasks: [], taskRemovals: [], taskMoves: [], taskUpdates: [], taskEdits: [], taskGroups: [], taskUngroups: [], taskNotes: [], timeLogs: [],
  topicReviews: [], topicFlags: [], topicMistakes: [], examChanges: [], examScopes: [], examResults: [], mistakeResolutions: [], extraWork: [], priorities: [],
  pins: [], blockWeekdays: [], reopenWeekdays: [], examLinks: [], attachmentFilings: [], capacityWaiver: null, dateBudgetChanges: [], unwaivedDates: [],
  clearedDates: [], reminders: [], notes: [], stepReasons: {},
  schedule: { bulkCompletedTaskIds: [], missedDates: [], dayBudgets: [], holds: [], swaps: [], syllabusOrders: [], tidies: [], backlog: [], examPlans: [] },
};

Deno.test('every kind of change the planner can make has its line in the list', () => {
  for (const [kind, row] of Object.entries(ONE_OF_EACH)) {
    const plan = { ...EMPTY_PLAN, [kind]: [row] } as unknown as CheckinPlan;
    assert(planChangesAnything(plan), kind);
    const lines = describePlan({ plan, logDate: TODAY, tasks: [task(1), task(2)], topics, courses: [], exams: [], full: true });
    assert(lines.length > 0, `${kind} would be applied without being shown`);
  }
  const note = { ...EMPTY_PLAN, taskNotes: [ONE_OF_EACH.taskNotes] } as unknown as CheckinPlan;
  assert(describePlan({ plan: note, logDate: TODAY, tasks: [task(1)], topics, courses: [], exams: [], full: true })[0]!.text.includes('şu adrese bak'));
});

Deno.test('what the model read survives being kept and read back', () => {
  assertEquals(CheckinExtractionSchema.safeParse(JSON.parse(JSON.stringify(extraction({})))).success, true);
});

Deno.test('an older app\'s request still means "apply at once"; an approval names its list', () => {
  assertEquals(DailyCheckinRequestSchema.parse({ dailyLogId: LOG }), { dailyLogId: LOG, review: false });
  assertEquals(DailyCheckinRequestSchema.safeParse({ dailyLogId: LOG, approve: true }).success, false);
  const applied = { dailyLogId: LOG, summary: 'x', updatedTaskIds: [], createdTaskIds: [], reviewedTopicIds: [], unmatchedMentions: [] };
  assert(!('awaitingApproval' in DailyCheckinAnswerSchema.parse(applied)));
});
