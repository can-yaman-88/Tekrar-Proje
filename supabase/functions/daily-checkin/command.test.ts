// "/" commands: study work the model chose from the whole state, held to the
// loop by the planner before anything is written.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { CheckinExtraction } from '../_shared/contracts/daily-checkin.contract.ts';
import { describePlan } from './describe.ts';
import { addDays } from '../_shared/domain/dates.ts';
import type { StudyStyle } from '../_shared/domain/study-style.ts';
import {
  type CandidateTask,
  type CandidateTopic,
  commandHorizonDays,
  type CommandState,
  planCheckinEffects,
  type TopicLoopState,
} from './planner.ts';
import { buildUserPrompt, commandPrompt, loopCell } from './prompt.ts';

const TODAY = '2026-10-06'; // Salı
const TOMORROW = '2026-10-07';
const THURSDAY = '2026-10-08';
const srs = { easeFactor: 2.5, intervalDays: 6, repetitions: 2 };

const topic = (id: string, over: Partial<CandidateTopic> = {}): CandidateTopic => ({
  id,
  courseId: 'c-math',
  title: `Konu ${id}`,
  courseName: 'MATH 212',
  weekNumber: 1,
  position: 0,
  srs,
  loopSteps: [],
  ...over,
});

const task = (id: string, topicId: string, over: Partial<CandidateTask> = {}): CandidateTask => ({
  id,
  topicId,
  title: `Görev ${id}`,
  type: 'quiz',
  status: 'pending',
  dueDate: THURSDAY,
  targetCount: 10,
  completedCount: 0,
  estimatedMinutes: 25,
  instructions: null,
  source: 'ai_weekly_plan',
  parentTaskId: null,
  originExamId: null,
  isPriority: false,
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

type Step = CheckinExtraction['studySteps'][number];
const step = (topicId: string, kind: Step['step'], dueInDays = 0, reason = 'dersi işlendi, başlanmadı'): Step => ({
  topicId,
  step: kind,
  dueInDays,
  reason,
});

const untouched: TopicLoopState = { done: [], open: [], taught: 'taught' };

const state = (loops: Record<string, TopicLoopState>, planned = 0, budget = 120): CommandState => ({
  loops,
  days: Array.from({ length: 14 }, (_, i) => ({
    date: `2026-10-${String(6 + i).padStart(2, '0')}`,
    budgetMinutes: budget,
    plannedMinutes: i === 0 ? planned : 0,
    uncapped: false,
  })),
  teachingDays: { 'c-math': [1, 3] },
  termWeek: { 'c-math': 3 },
  examTopics: {},
});

const run = (
  topics: CandidateTopic[],
  loops: Record<string, TopicLoopState>,
  over: Partial<CheckinExtraction>,
  tasks: CandidateTask[] = [],
  planned = 0,
  studyStyle?: StudyStyle,
) =>
  planCheckinEffects({
    logDate: TODAY,
    tasks,
    topics,
    extraction: extraction(over),
    commandState: state(loops, planned),
    studyStyle,
  });

Deno.test('başlanmamış konuya konsept ve Feynman tek öğrenme görevi olarak bugüne eklenir', () => {
  const plan = run([topic('k1')], { k1: untouched }, { studySteps: [step('k1', 'concept_note'), step('k1', 'feynman')] });
  assertEquals(plan.newTasks.map((t) => [t.type, t.due_date, t.source]), [
    ['learning', TODAY, 'manual'],
    ['concept_note', TODAY, 'manual'],
    ['feynman', TODAY, 'manual'],
  ]);
  const container = plan.newTasks[0]!;
  assertEquals(plan.newTasks.slice(1).every((t) => t.parent_task_id === container.id), true);
  assertEquals(plan.stepReasons[container.id], 'dersi işlendi, başlanmadı');
});

Deno.test('sınav istenen başlanmamış konuya sıra atlanmasın diye önce konsept ve Feynman eklenir', () => {
  const plan = run([topic('k1')], { k1: untouched }, { studySteps: [step('k1', 'quiz')] });
  assertEquals(plan.newTasks.map((t) => t.type), ['learning', 'concept_note', 'feynman', 'quiz']);
  assert(plan.notes.some((note) => note.includes('sıra atlanmasın')));
});

Deno.test('yapılmış ya da zaten bekleyen adım yeniden eklenmez ve söylenir', () => {
  const loops = {
    k1: { done: ['concept_note', 'feynman'], open: [{ taskId: 't1', step: 'quiz', dueDate: THURSDAY }], taught: 'taught' },
  } satisfies Record<string, TopicLoopState>;
  const plan = run([topic('k1')], loops, { studySteps: [step('k1', 'feynman'), step('k1', 'quiz', 1)] }, [task('t1', 'k1')]);
  assertEquals(plan.newTasks.length, 0);
  assert(plan.notes.some((note) => note.includes('Feynman sayfası zaten yapılmış')));
  assert(plan.notes.some((note) => note.includes('10 soruluk sınav zaten Perşembe')));
});

Deno.test('önceki adım daha geç bir günde bekliyorsa sınav öne eklenmez', () => {
  const loops = {
    k1: { done: ['concept_note'], open: [{ taskId: 't-f', step: 'feynman', dueDate: THURSDAY }], taught: 'taught' },
  } satisfies Record<string, TopicLoopState>;
  const plan = run([topic('k1')], loops, { studySteps: [step('k1', 'quiz')] }, [task('t-f', 'k1', { type: 'feynman' })]);
  assertEquals(plan.newTasks.length, 0);
  assert(plan.notes.some((note) => note.includes('önce Feynman sayfası gerekiyor')));
});

Deno.test('aynı komutta bugüne taşınan Feynman, bugünkü sınavın önünü açar', () => {
  const loops = {
    k1: { done: ['concept_note'], open: [{ taskId: 't-f', step: 'feynman', dueDate: THURSDAY }], taught: 'taught' },
  } satisfies Record<string, TopicLoopState>;
  const plan = run(
    [topic('k1')],
    loops,
    { studySteps: [step('k1', 'quiz')], taskReschedules: [{ taskId: 't-f', dueInDays: 0 }] },
    [task('t-f', 'k1', { type: 'feynman' })],
  );
  assertEquals(plan.newTasks.map((t) => [t.type, t.due_date]), [['quiz', TODAY]]);
});

Deno.test('tekrar yalnızca döngüsü bitmiş konuya eklenir', () => {
  const loops = {
    open: untouched,
    done: { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' },
  } satisfies Record<string, TopicLoopState>;
  const plan = run([topic('open'), topic('done')], loops, {
    studySteps: [step('open', 'review'), step('done', 'review', 1, 'tekrar günü geldi')],
  });
  assertEquals(plan.newTasks.map((t) => [t.topic_id, t.type, t.due_date]), [['done', 'spaced_review', TOMORROW]]);
  assert(plan.notes.some((note) => note.includes('döngüsü bitmeden tekrar eklenmez')));
});

Deno.test('döngüsü bitmiş konuya istenen adım ek görev (is_extra) olarak eklenir, önkoşul çıkarılmaz (2.7)', () => {
  const finished = { done: ['feynman', 'quiz'], open: [], taught: 'taught' } satisfies TopicLoopState;
  const plan = run([topic('k1')], { k1: finished }, { studySteps: [step('k1', 'concept_note')] });
  assertEquals(plan.newTasks.length, 1);
  assertEquals(plan.newTasks[0]?.type, 'concept_note');
  assertEquals(plan.newTasks[0]?.is_extra, true);
  assertEquals(plan.studyStepOutcomes?.[0]?.status, 'applied');
});

Deno.test('bitmiş konsept sayfası, taşınan Feynman için "çift bölündü" uyarısı doğurmaz', () => {
  const plan = run(
    [topic('k1')],
    { k1: { done: ['concept_note'], open: [{ taskId: 't-f', step: 'feynman', dueDate: THURSDAY }], taught: 'taught' } },
    { taskReschedules: [{ taskId: 't-f', dueInDays: 0 }] },
    [
      task('t-c', 'k1', { type: 'concept_note', status: 'completed', dueDate: '2026-10-04' }),
      task('t-f', 'k1', { type: 'feynman' }),
    ],
  );
  assertEquals(plan.notes.some((note) => note.includes('farklı günlerde')), false);
});

Deno.test('bütçeyi aşan gün yine de doldurulur ama söylenir', () => {
  const plan = run([topic('k1'), topic('k2')], { k1: untouched, k2: untouched }, {
    studySteps: [step('k1', 'concept_note'), step('k1', 'feynman'), step('k2', 'concept_note'), step('k2', 'feynman')],
  }, [], 60);
  assertEquals(plan.newTasks.length, 6);
  assert(plan.notes.some((note) => note.includes('bugün için planlı iş 170 dk')));
});

Deno.test('listede olmayan konu sessizce uydurulmaz', () => {
  const plan = run([topic('k1')], { k1: untouched }, { studySteps: [step('k-yok', 'concept_note')] });
  assertEquals(plan.newTasks.length, 0);
  assertEquals(plan.droppedReferences, 1);
});

Deno.test('eklenen çalışma gerekçesiyle anlatılır', () => {
  const topics = [topic('k1')];
  const plan = run(topics, { k1: untouched }, { studySteps: [step('k1', 'concept_note'), step('k1', 'feynman')] });
  const lines = describePlan({ plan, logDate: TODAY, tasks: [], topics, courses: [], exams: [] });
  assert(lines.some((line) => line.kind === 'added' && line.text.includes('dersi işlendi, başlanmadı')));
});

Deno.test('komut istemi durum sütunlarını ve günleri taşır', () => {
  const topics = [topic('k1', { title: 'Laplace' }), topic('k2', { title: 'Seriler', weekNumber: 6 })];
  const loops = {
    k1: { done: ['concept_note', 'feynman'], open: [{ taskId: 't1', step: 'quiz', dueDate: THURSDAY }], taught: 'taught' },
    k2: { done: [], open: [], taught: 'not_yet' },
  } satisfies Record<string, TopicLoopState>;
  const { prompt } = buildUserPrompt({
    logDate: TODAY,
    report: '/bugüne diferansiyel görevleri ekle',
    tasks: [task('t1', 'k1')],
    topics,
    courses: [{ id: 'c-math', name: 'MATH 212' }],
    state: state(loops, 95),
  });
  assert(prompt.includes('TOPICS (handle | course | topic | week | lecture | loop | review) — STATE:'));
  assert(prompt.includes('Laplace | hafta 1 | işlendi | konsept ✓, feynman ✓, sınav bekliyor (Perşembe'));
  assert(prompt.includes('Seriler | hafta 6 | henüz işlenmedi | başlanmadı'));
  assert(prompt.includes('MATH 212 | Pazartesi, Çarşamba | dönem haftası 3'));
  assert(prompt.includes('DAYS (day | budget dk | planned dk | free dk):'));
  assert(prompt.includes('(REPORT DATE) | 120 | 95 | 25'));
});

Deno.test('döngüsü biten konunun tekrar durumu yazılır', () => {
  const finished: TopicLoopState = { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' };
  assertEquals(loopCell(finished, '2026-10-05', TODAY).startsWith('döngü bitti · tekrar günü geldi'), true);
  assertEquals(loopCell(finished, '2026-10-12', TODAY).startsWith('döngü bitti · tekrar günü'), true);
});

Deno.test('komut istemi plan kurallarını da içerir ama "X çalış" görevini yasaklar', () => {
  assert(commandPrompt().includes('1. REMOVALS'));
  assert(commandPrompt().includes('Never write a task\n   like "Diferansiyel çalış"'));
});

// ---------------------------------------------------------------------------
// "Kapasiteyi aşabilirsin"
// ---------------------------------------------------------------------------
const busyDay = [
  task('t-today', 'k1', { type: 'problem_set', dueDate: TODAY, estimatedMinutes: 140, targetCount: null }),
  task('t-mine', 'k1', { type: 'problem_set', dueDate: THURSDAY, estimatedMinutes: 60, targetCount: null }),
];
const moveMineToToday = { taskReschedules: [{ taskId: 't-mine', dueInDays: 0 }] };
const dayOf = (plan: ReturnType<typeof planCheckinEffects>, id: string, before: string) =>
  plan.taskMoves.find((move) => move.task_id === id)?.due_date ?? before;

Deno.test('öğrencinin taşıdığı görev, gün dolu diye başka güne itilmez', () => {
  // Nothing else on today can move (it is urgent), so the only way to bring
  // the day within its minutes was to undo the student's own move.
  const pinnedToday = [
    task('t-today', 'k1', { type: 'problem_set', dueDate: TODAY, estimatedMinutes: 140, targetCount: null, isPriority: true }),
    task('t-mine', 'k1', { type: 'problem_set', dueDate: THURSDAY, estimatedMinutes: 60, targetCount: null }),
  ];
  const plan = planCheckinEffects({ logDate: TODAY, tasks: pinnedToday, topics: [topic('k1')], extraction: extraction(moveMineToToday) });
  assertEquals(plan.taskMoves, [{ task_id: 't-mine', due_date: TODAY }]);
});

Deno.test('taşınan görevin gününe yer, kimsenin yerleştirmediği iş kaydırılarak açılır', () => {
  const plan = planCheckinEffects({ logDate: TODAY, tasks: busyDay, topics: [topic('k1')], extraction: extraction(moveMineToToday) });
  assertEquals(dayOf(plan, 't-mine', THURSDAY), TODAY);
  assert(dayOf(plan, 't-today', TODAY) !== TODAY);
});

Deno.test('kapasite sınırı kaldırılan günde hiçbir şey kaydırılmaz', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: busyDay,
    topics: [topic('k1')],
    extraction: extraction({ ...moveMineToToday, capacityWaivers: [{ daysAhead: 0, untilDaysAhead: null }] }),
  });
  assertEquals(plan.taskMoves, [{ task_id: 't-mine', due_date: TODAY }]);
  assertEquals(plan.capacityWaiver, { from: TODAY, until: TODAY });
  const lines = describePlan({ plan, logDate: TODAY, tasks: busyDay, topics: [topic('k1')], courses: [], exams: [] });
  assert(lines.some((line) => line.kind === 'calendar' && line.text.includes('kapasite sınırı kaldırıldı')));
});

Deno.test('önceki bir değerlendirmenin kaldırdığı sınır sonraki değerlendirmede de geçerli', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: busyDay,
    topics: [topic('k1')],
    extraction: extraction(moveMineToToday),
    uncappedDates: [TODAY],
  });
  assertEquals(plan.taskMoves, [{ task_id: 't-mine', due_date: TODAY }]);
  assertEquals(plan.capacityWaiver, null);
});

Deno.test('H6: geri alınan kapasite muafiyeti günü yeniden sınıra bağlar', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: busyDay,
    topics: [topic('k1')],
    extraction: extraction({ ...moveMineToToday, capacityWaiverRemovals: [{ daysAhead: 0, untilDaysAhead: null }] }),
    uncappedDates: [TODAY],
  });
  assertEquals(plan.unwaivedDates, [TODAY]);
  assertEquals(dayOf(plan, 't-mine', THURSDAY), TODAY);
  assert(dayOf(plan, 't-today', TODAY) !== TODAY);
  assert(plan.notes.some((note) => note.includes('kapasite sınırı yeniden geçerli')));
});

Deno.test('sınırı kaldırılan gün, başka günlerin taşan işini de almaz', () => {
  const overfullTomorrow = [
    task('t-tom-1', 'k1', { type: 'problem_set', dueDate: TOMORROW, estimatedMinutes: 120, targetCount: null }),
    task('t-tom-2', 'k1', { type: 'problem_set', dueDate: TOMORROW, estimatedMinutes: 120, targetCount: null }),
    task('t-today', 'k1', { type: 'problem_set', dueDate: TODAY, estimatedMinutes: 30, targetCount: null }),
  ];
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: overfullTomorrow,
    topics: [topic('k1')],
    extraction: extraction({
      taskReschedules: [{ taskId: 't-today', dueInDays: 1 }],
      capacityWaivers: [{ daysAhead: 0, untilDaysAhead: null }],
    }),
  });
  assertEquals(plan.taskMoves.some((move) => move.due_date === TODAY), false);
});

Deno.test('"bu hafta" sınırı haftanın sonuna kadar kalkar ve bütçe uyarısı susar', () => {
  const plan = run([topic('k1'), topic('k2')], { k1: untouched, k2: untouched }, {
    studySteps: [step('k1', 'concept_note'), step('k1', 'feynman'), step('k2', 'concept_note'), step('k2', 'feynman')],
    capacityWaivers: [{ daysAhead: 0, untilDaysAhead: 5 }],
  }, [], 60);
  assertEquals(plan.capacityWaiver, { from: TODAY, until: '2026-10-11' });
  assertEquals(plan.notes.some((note) => note.includes('bütçesi')), false);
});

Deno.test('sınırı kaldırılmış gün komut isteminde öyle görünür', () => {
  const uncappedToday = state({ k1: untouched });
  const days = uncappedToday.days.map((day, i) => ({ ...day, uncapped: i === 0 }));
  const { prompt } = buildUserPrompt({
    logDate: TODAY,
    report: '/bugüne ekle',
    tasks: [],
    topics: [topic('k1')],
    state: { ...uncappedToday, days },
  });
  assert(prompt.includes('(REPORT DATE) | 120 | 0 | sınır kaldırıldı'));
});

// --- Mixed sets asked for by name (the assistant's addWork).

const finished: TopicLoopState = { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' };

Deno.test('istenen karışık set: kapsayıcı + konu başına adım, öğrencinin işi, en zayıf konu A', () => {
  const weak = topic('k2', { title: 'Stokiyometri', srs: { easeFactor: 1.4, intervalDays: 1, repetitions: 1 } });
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics: [topic('k1', { title: 'Atomlar' }), weak, topic('k3', { title: 'Termokimya' })],
    extraction: extraction({}),
    commandState: state({ k1: finished, k2: finished, k3: finished }),
    openMistakes: [{ id: 'm1', topicId: 'k2', body: 'mol oranını ters kurdum' }],
    mixedSetRequests: [{ topicIds: ['k1', 'k2', 'k3'], problemCount: null, dueInDays: 0 }],
  });
  const [set, ...steps] = plan.newTasks;
  assertEquals(set?.type, 'mock_exam');
  assertEquals(set?.source, 'manual');
  assertEquals(set?.due_date, TODAY);
  assertEquals(set?.title, 'Karışık tekrar · 12 soru · 3 konu');
  assertEquals(steps.map((s) => [s.type, s.parent_task_id === set?.id, s.due_date]), [
    ['problem_set', true, TODAY],
    ['problem_set', true, TODAY],
    ['problem_set', true, TODAY],
  ]);
  // The weakest topic is "A" and gets the most questions.
  assertEquals(steps[0]?.topic_id, 'k2');
  assertEquals(steps.reduce((sum, s) => sum + (s.target_count ?? 0), 0), 12);
  assert((steps[0]?.target_count ?? 0) >= (steps[2]?.target_count ?? 0));
  assertEquals(set?.estimated_minutes, 48);
  const lines = describePlan({ plan, logDate: TODAY, tasks: [], topics: [topic('k1'), weak, topic('k3')], courses: [], exams: [] });
  assert(lines.some((line) => line.kind === 'added' && line.text.includes('Karışık tekrar') && line.text.includes('3 adım')));
});

Deno.test('istenen karışık set: tek konu eklenmez, aynı gün aynı konuların seti ikinci kez yazılmaz', () => {
  const topics = [topic('k1'), topic('k2')];
  const loops = { k1: finished, k2: finished };
  const lonely = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({}),
    commandState: state(loops),
    mixedSetRequests: [{ topicIds: ['k1', 'k-none'], problemCount: 10, dueInDays: 0 }],
  });
  assertEquals(lonely.newTasks, []);
  assertEquals(lonely.droppedReferences, 1);
  assert(lonely.notes.some((note) => note.includes('en az iki konu')));

  const existing = [
    task('set', 'k1', { type: 'mock_exam', dueDate: TODAY, source: 'manual' }),
    task('s1', 'k1', { type: 'problem_set', dueDate: TODAY, parentTaskId: 'set' }),
    task('s2', 'k2', { type: 'problem_set', dueDate: TODAY, parentTaskId: 'set' }),
  ];
  const twice = planCheckinEffects({
    logDate: TODAY,
    tasks: existing,
    topics,
    extraction: extraction({}),
    commandState: state(loops),
    mixedSetRequests: [
      { topicIds: ['k2', 'k1'], problemCount: 10, dueInDays: 0 },
      { topicIds: ['k1', 'k2'], problemCount: 10, dueInDays: 1 },
      { topicIds: ['k1', 'k2'], problemCount: 10, dueInDays: 1 },
    ],
  });
  // Today's set is already there; tomorrow's is added once.
  assertEquals(twice.newTasks.filter((t) => t.parent_task_id === null).map((t) => t.due_date), [TOMORROW]);
  assert(twice.notes.some((note) => note.includes('zaten planda')));
});

Deno.test('istenen iş günün bütçesini aşınca yine eklenir ama söylenir', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics: [topic('k1'), topic('k2')],
    extraction: extraction({}),
    commandState: state({ k1: finished, k2: finished }, 100),
    mixedSetRequests: [{ topicIds: ['k1', 'k2'], problemCount: 12, dueInDays: 0 }],
  });
  assertEquals(plan.newTasks.length, 3);
  assert(plan.notes.some((note) => note.includes('148 dk') && note.includes('120 dk')));
});

// H1: a step removed undone (keepLoop) is skipped, not done.
Deno.test('atlanan sınav yeniden istenince sıradan döngü işi olarak eklenir', () => {
  const loops = {
    k1: { done: ['concept_note', 'feynman'], skipped: ['quiz'], open: [], taught: 'taught' },
  } satisfies Record<string, TopicLoopState>;
  const plan = run([topic('k1', { loopSteps: ['concept_note', 'feynman'] })], loops, { studySteps: [step('k1', 'quiz')] });
  assertEquals(plan.newTasks.map((t) => [t.type, t.is_extra ?? false]), [['quiz', false]]);
  assertEquals(plan.notes.some((note) => note.includes('zaten yapılmış')), false);
});

Deno.test('atlanan adım konu satırında "atlandı" görünür, konu başlanmadı sayılmaz', () => {
  assertEquals(
    loopCell({ done: ['concept_note', 'feynman'], skipped: ['quiz'], open: [], taught: 'taught' }, null, TODAY),
    'konsept ✓, feynman ✓, sınav atlandı',
  );
  assertEquals(loopCell({ done: [], skipped: ['concept_note'], open: [], taught: 'taught' }, null, TODAY), 'konsept atlandı, feynman yok, sınav yok');
});

// H4: a day past the usual two weeks is either loaded or refused, never moved earlier.
const longState = (loops: Record<string, TopicLoopState>, days: number): CommandState => ({
  ...state(loops),
  days: Array.from({ length: days }, (_, i) => ({ date: addDays(TODAY, i), budgetMinutes: 120, plannedMinutes: 0, uncapped: false })),
});

Deno.test('komut durumu istenen en uzak güne kadar yüklenir, en çok 60 gün', () => {
  assertEquals(commandHorizonDays([]), 14);
  assertEquals(commandHorizonDays([3, undefined]), 14);
  assertEquals(commandHorizonDays([20, 5]), 21);
  assertEquals(commandHorizonDays([200]), 60);
});

Deno.test('20 gün sonrasına istenen döngü işi o güne eklenir, 13. güne kırpılmaz (H4)', () => {
  const plan = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics: [topic('k1')],
    extraction: extraction({ studySteps: [step('k1', 'concept_note', 20)] }),
    commandState: longState({ k1: untouched }, commandHorizonDays([20])),
  });
  assertEquals(plan.studyStepOutcomes?.[0]?.status, 'applied');
  assertEquals([...new Set(plan.newTasks.map((t) => t.due_date))], [addDays(TODAY, 20)]);
});

Deno.test('durumun dışındaki gün DATE_OUT_OF_RANGE ile reddedilir, başka güne kaydırılmaz (H4)', () => {
  const plan = run([topic('k1')], { k1: untouched }, { studySteps: [step('k1', 'concept_note', 20)] });
  assertEquals(plan.newTasks, []);
  assertEquals(plan.studyStepOutcomes?.[0]?.status, 'rejected');
  assert(plan.studyStepOutcomes?.[0]?.reason?.startsWith('DATE_OUT_OF_RANGE'));
  assert(plan.studyStepOutcomes?.[0]?.reason?.includes(addDays(TODAY, 13)));
});

Deno.test('karışık set 20 gün sonrasına istenince o güne eklenir; durum kısaysa reddedilir (H4)', () => {
  const topics = [topic('k1'), topic('k2')];
  const loops = { k1: finished, k2: finished };
  const request = [{ topicIds: ['k1', 'k2'], problemCount: 12, dueInDays: 20 }];
  const long = planCheckinEffects({
    logDate: TODAY,
    tasks: [],
    topics,
    extraction: extraction({}),
    commandState: longState(loops, 21),
    mixedSetRequests: request,
  });
  assertEquals(long.newTasks[0]?.due_date, addDays(TODAY, 20));
  const short = planCheckinEffects({ logDate: TODAY, tasks: [], topics, extraction: extraction({}), commandState: state(loops), mixedSetRequests: request });
  assertEquals(short.newTasks, []);
  assert(short.mixedSetOutcomes?.[0]?.reason?.startsWith('DATE_OUT_OF_RANGE'));
});

Deno.test('bütçe uyarısı aynı çağrıda silinen ve taşınan işi hesaba katar (H7)', () => {
  const steps = [step('k1', 'concept_note'), step('k1', 'feynman'), step('k2', 'concept_note'), step('k2', 'feynman')];
  const topics = [topic('k1'), topic('k2'), topic('k3')];
  const loops = { k1: untouched, k2: untouched };
  // Bugün 60 dk planlı; o 60 dk'lık iş aynı çağrıda silinince 110 dk kalır, uyarı yok.
  const today60 = task('t-bugun', 'k3', { dueDate: TODAY, estimatedMinutes: 60 });
  const removed = run(topics, loops, { studySteps: steps, taskRemovals: [{ taskId: 't-bugun', reason: 'gerek yok' }] }, [today60], 60);
  assertEquals(removed.notes.some((note) => note.includes('planlı iş')), false);
  // Aynı iş başka güne taşınınca da uyarı yok.
  const movedOut = run(topics, loops, { studySteps: steps, taskReschedules: [{ taskId: 't-bugun', dueInDays: 3 }] }, [today60], 60);
  assertEquals(movedOut.notes.some((note) => note.includes('bugün için planlı iş')), false);
  // Perşembeden bugüne taşınan 60 dk ise bugüne eklenir: 0 + 110 + 60 = 170.
  const thursday60 = task('t-persembe', 'k3', { dueDate: THURSDAY, estimatedMinutes: 60 });
  const movedIn = run(topics, loops, { studySteps: steps, taskReschedules: [{ taskId: 't-persembe', dueInDays: 0 }] }, [thursday60], 0);
  assert(movedIn.notes.some((note) => note.includes('bugün için planlı iş 170 dk')));
});

Deno.test('silinen grubun açık adımları bütçe uyarısında düşülür (ek gözlem)', () => {
  const steps = [step('k1', 'concept_note'), step('k1', 'feynman'), step('k2', 'concept_note'), step('k2', 'feynman')];
  const topics = [topic('k1'), topic('k2'), topic('k3')];
  const loops = { k1: untouched, k2: untouched };
  // Bugün 60 dk'lık deneme grubu: kabın kendisi 0 sayılır, iki açık adımı 30+30.
  const group = task('t-grup', 'k3', { dueDate: TODAY, estimatedMinutes: 60 });
  const partA = task('t-a', 'k3', { dueDate: TODAY, estimatedMinutes: 30, parentTaskId: 't-grup' });
  const partB = task('t-b', 'k3', { dueDate: TODAY, estimatedMinutes: 30, parentTaskId: 't-grup' });
  const removed = run(topics, loops, { studySteps: steps, taskRemovals: [{ taskId: 't-grup', reason: 'gerek yok' }] }, [group, partA, partB], 60);
  assertEquals(removed.notes.some((note) => note.includes('planlı iş')), false);
});

// ---------------------------------------------------------------------------
// Modül kapatma
// ---------------------------------------------------------------------------
Deno.test('Aralıklı tekrar kapalıyken istenen tekrar eklenmez, nedeni bir kez söylenir', () => {
  const finished: TopicLoopState = { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' };
  const input = {
    logDate: TODAY,
    tasks: [],
    topics: [topic('k1'), topic('k2')],
    commandState: state({ k1: finished, k2: finished }),
    extraction: extraction({ studySteps: [step('k1', 'review'), step('k2', 'review')] }),
  };
  assertEquals(planCheckinEffects(input).newTasks.length, 2);
  const plan = planCheckinEffects({ ...input, hiddenModules: ['spaced_review'] });
  assertEquals(plan.newTasks, []);
  assertEquals(plan.studyStepOutcomes[0]?.status, 'rejected');
  assertEquals(plan.studyStepOutcomes[1]?.status, 'rejected');
  assertEquals(plan.notes.filter((note) => note.includes('“Aralıklı tekrar” bölümü kapalı')).length, 1);
});

// ---------------------------------------------------------------------------
// Çalışma düzeni: a command builds the student's own loop
// ---------------------------------------------------------------------------
Deno.test('"Çalış ve soru çöz": istenen 10 sorunun önüne yalnızca konu çalışması gelir', () => {
  const plan = run([topic('k1')], { k1: untouched }, { studySteps: [step('k1', 'quiz')] }, [], 0, 'standard');
  assertEquals(plan.newTasks.map((t) => [t.type, t.title, t.parent_task_id]), [
    ['concept_note', 'Konu k1 — konuyu çalış', null],
    ['quiz', 'Konu k1 — 10 soru çöz', null],
  ]);
  assertEquals(JSON.stringify(plan.notes).match(/feynman|konsept/i), null);
});

Deno.test('"Tek oturum": bir oturumla biten konuya tekrar eklenir, soru sayısı olmadan', () => {
  const finished: TopicLoopState = { done: ['concept_note'], open: [], taught: 'taught' };
  const due = topic('k1', { loopSteps: ['concept_note'], srs: { ...srs, nextReviewOn: TODAY } as CandidateTopic['srs'] });
  const plan = run([due], { k1: finished }, { studySteps: [step('k1', 'review')] }, [], 0, 'simple');
  assertEquals(plan.newTasks.map((t) => [t.type, t.title, t.target_count]), [['spaced_review', 'Tekrar: Konu k1 — aklında kalanı yaz', null]]);
});

Deno.test('döngü satırı ve istem öğrencinin düzenindeki adları kullanır', () => {
  const loop: TopicLoopState = { done: ['concept_note'], open: [], taught: 'taught' };
  assert(loopCell(loop, null, TODAY, 'feynman').includes('konsept ✓'));
  assertEquals(/konsept|feynman/i.test(loopCell(loop, null, TODAY, 'standard')), false);
  assert(commandPrompt('standard').includes('konu çalışması (concept_note)'));
  assertEquals(commandPrompt('standard').includes('konsept sayfası (concept_note)'), false);
});

// ---------------------------------------------------------------------------
// İnceleme bulguları (28 Aralık 2026): istenen adım kaybolmaz (P3.1), eski
// düzende bitmiş konu yeni adım istemez (P3.4), yapılmış işin yerini tutan iş
// yeniden istenmez (P3.5), kapalı bölüme görev yazılmaz (P3.2, P3.3).
// ---------------------------------------------------------------------------
const added = (plan: ReturnType<typeof run>) => plan.newTasks.map((t) => t.type);
const outcomes = (plan: ReturnType<typeof run>) => Object.values(plan.studyStepOutcomes ?? {}).map((o) => o.status);

Deno.test('P3.1: aynı güne istenen iki adımın ikisi de yazılır, her düzende', () => {
  const cases: [StudyStyle, Step['step'][], string[]][] = [
    ['simple', ['concept_note', 'quiz'], ['concept_note', 'quiz']],
    ['simple', ['quiz', 'advanced_problems'], ['quiz', 'advanced_problems']],
    ['standard', ['concept_note', 'quiz'], ['concept_note', 'quiz']],
    ['standard', ['concept_note', 'feynman'], ['learning', 'concept_note', 'feynman']],
    ['standard', ['feynman', 'quiz'], ['feynman', 'quiz']],
    ['standard', ['quiz', 'feynman', 'concept_note'], ['learning', 'concept_note', 'feynman', 'quiz']],
    ['feynman', ['concept_note', 'feynman'], ['learning', 'concept_note', 'feynman']],
    ['feynman', ['concept_note', 'quiz'], ['learning', 'concept_note', 'feynman', 'quiz']],
  ];
  for (const [style, asked, expected] of cases) {
    const plan = run([topic('k1')], { k1: untouched }, { studySteps: asked.map((s) => step('k1', s)) }, [], 0, style);
    assertEquals(added(plan), expected, `${style}: ${asked.join(' + ')}`);
    assertEquals(outcomes(plan), asked.map(() => 'applied'), `${style}: ${asked.join(' + ')}`);
    // "applied" is said of the row it became, never of another one.
    for (const [i, kind] of asked.entries()) {
      const id = plan.studyStepOutcomes?.[i]?.taskId;
      assertEquals(plan.newTasks.find((t) => t.id === id)?.type, kind);
    }
  }
});

Deno.test('P3.1: biri yapılmış ya da planda olan iki adımdan öteki yine yazılır', () => {
  const quizDone: TopicLoopState = { done: ['quiz'], open: [], taught: 'taught' };
  const plan = run([topic('k1')], { k1: quizDone }, { studySteps: [step('k1', 'concept_note'), step('k1', 'quiz')] }, [], 0, 'standard');
  assertEquals(added(plan), ['concept_note']);
  assertEquals(outcomes(plan), ['applied', 'skipped']);
  assert(plan.notes.some((note) => note.includes('10 soru zaten yapılmış')));

  const waiting: TopicLoopState = { done: [], open: [{ taskId: 't1', step: 'quiz', dueDate: THURSDAY }], taught: 'taught' };
  const beside = run([topic('k1')], { k1: waiting }, { studySteps: [step('k1', 'feynman'), step('k1', 'quiz')] }, [task('t1', 'k1')], 0, 'standard');
  assertEquals(added(beside), ['feynman']);
  assertEquals(outcomes(beside), ['applied', 'skipped']);
});

Deno.test('P3.1: bitmiş konuda zor sorunun yanında istenen adım ek görev olur', () => {
  for (const style of ['standard', 'simple', 'feynman'] as const) {
    const finished: TopicLoopState = { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' };
    const plan = run([topic('k1')], { k1: finished }, { studySteps: [step('k1', 'quiz'), step('k1', 'advanced_problems')] }, [], 0, style);
    assertEquals(plan.newTasks.map((t) => [t.type, t.is_extra === true]), [['quiz', true], ['advanced_problems', false]], style);
    assertEquals(outcomes(plan), ['applied', 'applied'], style);
  }
});

Deno.test('P3.4: bıraktığı düzende bitirdiği konuya zor soru, yeni düzenin adımlarını istemez', () => {
  const cases: [StudyStyle, StudyStyle, TopicLoopState['done']][] = [
    ['feynman', 'standard', ['concept_note', 'quiz']],
    ['standard', 'simple', ['concept_note']],
  ];
  for (const [now, before, done] of cases) {
    const loop: TopicLoopState = { done, open: [], taught: 'taught', style: before };
    const plan = run([topic('k1')], { k1: loop }, { studySteps: [step('k1', 'advanced_problems')] }, [], 0, now);
    assertEquals(added(plan), ['advanced_problems'], `${before} → ${now}`);
  }
  // Kendi düzeniyle bitmiş konuda sıra bugünkü gibi: eksik konsept sayfası öne gelir.
  const own: TopicLoopState = { done: ['feynman', 'quiz'], open: [], taught: 'taught' };
  assertEquals(added(run([topic('k1')], { k1: own }, { studySteps: [step('k1', 'advanced_problems')] })), ['concept_note', 'advanced_problems']);
});

Deno.test('P3.5: anlatım çalışmanın yerini tutar: satırda eksik görünmez, yeniden eklenmez', () => {
  const explained: TopicLoopState = { done: ['feynman'], open: [], taught: 'taught' };
  assertEquals(loopCell(explained, null, TODAY, 'standard'), 'çalışma ✓, anlatım ✓, soru yok');
  assertEquals(loopCell(explained, null, TODAY, 'feynman'), 'konsept yok, feynman ✓, sınav yok');

  const again = run([topic('k1')], { k1: explained }, { studySteps: [step('k1', 'concept_note')] }, [], 0, 'standard');
  assertEquals(added(again), []);
  assert(again.notes.some((note) => note.includes('konu çalışması zaten yapılmış')));
  assertEquals(added(run([topic('k1')], { k1: explained }, { studySteps: [step('k1', 'quiz')] }, [], 0, 'standard')), ['quiz']);

  // Bekleyen anlatım da çalışmanın yerini tutar: önüne ayrıca çalışma konmaz.
  const waiting: TopicLoopState = { done: [], open: [{ taskId: 't-f', step: 'feynman', dueDate: TODAY }], taught: 'taught' };
  const plan = run([topic('k1')], { k1: waiting }, { studySteps: [step('k1', 'quiz', 1)] }, [task('t-f', 'k1', { type: 'feynman', dueDate: TODAY })], 0, 'standard');
  assertEquals(added(plan), ['quiz']);

  // Döngüde olmayan anlatım adıyla istenince, konu çalışılmış olsa da eklenir.
  const studied: TopicLoopState = { done: ['concept_note'], open: [], taught: 'taught' };
  assertEquals(added(run([topic('k1')], { k1: studied }, { studySteps: [step('k1', 'feynman')] }, [], 0, 'standard')), ['feynman']);
});

const review = (over: Partial<CheckinExtraction['plannedWork'][number]> = {}): CheckinExtraction['plannedWork'][number] => ({
  topicId: 'k1',
  title: 'Kinematik tekrarı',
  type: 'spaced_review',
  problemCount: null,
  isHomework: false,
  dueInDays: 1,
  dueDate: null,
  instructions: null,
  subtasks: [],
  replacesTaskIds: [],
  fileIds: [],
  ...over,
});
const planWith = (hiddenModules: readonly string[], over: Partial<CheckinExtraction>, tasks: CandidateTask[] = []) =>
  planCheckinEffects({ logDate: TODAY, tasks, topics: [topic('k1')], extraction: extraction(over), hiddenModules });

Deno.test('P3.3: Aralıklı tekrar kapalıyken sözle istenen tekrar görev olmaz, yerine geçeceği iş de silinmez', () => {
  const replaced = task('t1', 'k1');
  const off = planWith(['spaced_review'], { plannedWork: [review({ replacesTaskIds: ['t1'] })] }, [replaced]);
  assertEquals(off.newTasks, []);
  assertEquals(off.taskRemovals, []);
  assertEquals(off.plannedWorkOutcomes?.[0]?.status, 'rejected');
  assert(off.notes.some((note) => note.includes('“Aralıklı tekrar” bölümü kapalı')));

  const on = planWith([], { plannedWork: [review({ replacesTaskIds: ['t1'] })] }, [replaced]);
  assertEquals(on.newTasks.map((t) => t.type), ['spaced_review']);
  assertEquals(on.taskRemovals.length, 1);
  // Hocanın verdiği tekrar ödevi okulun işidir, bölümle kapanmaz.
  assertEquals(planWith(['spaced_review'], { plannedWork: [review({ isHomework: true })] }).newTasks.length, 1);
});

Deno.test('P3.2: Aralıklı tekrar kapalıyken komut istemi tekrar seçtirmez, durum satırı tekrar günü göstermez', () => {
  for (const style of ['standard', 'feynman', 'simple'] as const) {
    assert(commandPrompt(style).includes('reviews that are due'), style);
    const closed = commandPrompt(style, false);
    assertEquals(/reviews that are due|tekrar günü geldi|only gets reviews/.test(closed), false, style);
    assert(closed.includes('turned reviews (Aralıklı tekrar) OFF'), style);
  }
  const finished: TopicLoopState = { done: ['concept_note', 'feynman', 'quiz'], open: [], taught: 'taught' };
  assertEquals(loopCell(finished, '2026-10-05', TODAY, 'feynman', false), 'döngü bitti');
  const { prompt } = buildUserPrompt({
    logDate: TODAY,
    report: '/ matematik ekle',
    tasks: [],
    topics: [topic('k1', { nextReviewOn: '2026-10-05' })],
    state: state({ k1: finished }),
    hiddenModules: ['spaced_review'],
  });
  assertEquals(prompt.includes('tekrar günü'), false);
});
