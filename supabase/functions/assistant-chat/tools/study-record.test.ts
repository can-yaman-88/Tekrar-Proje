import { assert, assertEquals } from 'jsr:@std/assert@1';
import { resolveCapacity } from '../../_shared/domain/capacity.ts';
import { chooseStarters } from '../starters.ts';
import {
  capacityDays,
  estimateAccuracy,
  freeMinutesPerDay,
  minutesPerFinishedTopic,
  type RecordTask,
  type StudyRecord,
  uncountedNote,
  weakSpots,
  workload,
} from './study-record.ts';

const TODAY = '2026-10-15'; // Perşembe
const COURSE = 'c0000000-0000-4000-8000-000000000001';
const TOPIC_A = 'a0000000-0000-4000-8000-000000000001';
const TOPIC_B = 'a0000000-0000-4000-8000-000000000002';
const EXAM = 'e0000000-0000-4000-8000-000000000001';

let taskNumber = 0;
function task(fields: Partial<RecordTask>): RecordTask {
  taskNumber++;
  return {
    id: `70000000-0000-4000-8000-${String(taskNumber).padStart(12, '0')}`,
    topicId: TOPIC_A,
    parentTaskId: null,
    type: 'quiz',
    status: 'pending',
    title: `Görev ${taskNumber}`,
    dueDate: TODAY,
    estimatedMinutes: 30,
    completedAt: null,
    completedCount: 0,
    correctCount: null,
    source: 'ai_weekly_plan',
    ...fields,
  };
}

function record(fields: Partial<StudyRecord> = {}): StudyRecord {
  return {
    today: TODAY,
    timeZone: 'Europe/Istanbul',
    // No history: every day the default, Sunday closed.
    capacity: resolveCapacity({ today: TODAY, finished: [], timed: [], blockedWeekdays: [7] }),
    tasks: [],
    sessions: [],
    topics: [
      { id: TOPIC_A, courseId: COURSE, title: 'Carnot Çevrimi', weekNumber: 3, position: 1, easeFactor: 2.5, repetitions: 1, nextReviewOn: null },
      { id: TOPIC_B, courseId: COURSE, title: 'Entropi', weekNumber: 4, position: 1, easeFactor: 2.5, repetitions: 0, nextReviewOn: null },
    ],
    courses: [{ id: COURSE, label: 'TERMO' }],
    exams: [],
    openMistakes: [],
    ...fields,
  };
}

Deno.test('gün gün kapasite, plan ve çalışılan süre: zamanlanan gerçek dakikasıyla, zamanlanmayan tahminiyle', () => {
  const timed = task({ status: 'completed', completedAt: '2026-10-14T15:00:00Z', dueDate: '2026-10-14', estimatedMinutes: 25 });
  const untimed = task({ status: 'completed', completedAt: '2026-10-14T18:00:00Z', dueDate: '2026-10-14', estimatedMinutes: 40 });
  const open = task({ dueDate: '2026-10-16', estimatedMinutes: 45 });
  const days = capacityDays(
    record({
      tasks: [timed, untimed, open],
      sessions: [{ taskId: timed.id, courseId: null, topicId: null, startedAt: '2026-10-14T14:20:00Z', minutes: 38, origin: 'task' }],
    }),
    '2026-10-14',
    '2026-10-16',
  );
  assertEquals(days.map((day) => day.date), ['2026-10-14', '2026-10-15', '2026-10-16']);
  assertEquals(days[0]?.actualMinutes, 38 + 40);
  assertEquals(days[0]?.plannedMinutes, 25 + 40);
  assertEquals(days[2]?.plannedMinutes, 45);
  assertEquals(days[2]?.actualMinutes, 0, 'gelecek günde çalışılmış süre olmaz');
  assertEquals(days[0]?.capacityMinutes, 150);
});

Deno.test('erken biten görev kapasite tablosunda bittiği günde sayılır, son tarihinin yükü yalnız açık iş (H3)', () => {
  // Son tarihi 16 Ekim, 13 Ekim akşamı İstanbul saatiyle bitti.
  const early = task({ dueDate: '2026-10-16', status: 'completed', completedAt: '2026-10-13T18:30:00Z', estimatedMinutes: 45 });
  const open = task({ dueDate: '2026-10-16', estimatedMinutes: 60 });
  const unestimated = task({ dueDate: '2026-10-16', estimatedMinutes: null });
  const days = capacityDays(record({ tasks: [early, open, unestimated] }), '2026-10-13', '2026-10-16');
  assertEquals(days[0]?.plannedMinutes, 45);
  // Tahmini olmayan görev get_state ve pano gibi 0 sayılır.
  assertEquals(days[3]?.plannedMinutes, 60);
});

Deno.test('tahmin isabeti yalnızca hem tahmini hem ölçümü olan bitmiş görevlerden', () => {
  const measured = task({ type: 'feynman', status: 'completed', completedAt: '2026-10-10T10:00:00Z', estimatedMinutes: 25 });
  const unmeasured = task({ type: 'feynman', status: 'completed', completedAt: '2026-10-11T10:00:00Z', estimatedMinutes: 25 });
  const rows = estimateAccuracy(
    record({
      tasks: [measured, unmeasured],
      sessions: [
        { taskId: measured.id, courseId: null, topicId: null, startedAt: '2026-10-10T09:00:00Z', minutes: 30, origin: 'task' },
        { taskId: measured.id, courseId: COURSE, topicId: null, startedAt: '2026-10-10T09:40:00Z', minutes: 10, origin: 'focus' },
      ],
    }),
    '2026-10-01',
    () => 'Feynman',
  );
  assertEquals(rows, [{ taskType: 'feynman', label: 'Feynman', estimatedMinutes: 25, actualMinutes: 40, samples: 1 }]);
});

Deno.test('iş yükü: gecikenler dahil o güne kadarki iş, kapalı gün kapasite saymaz', () => {
  const late = task({ dueDate: '2026-10-12', estimatedMinutes: 60 });
  const soon = task({ dueDate: '2026-10-19', estimatedMinutes: null });
  const later = task({ dueDate: '2026-10-25', estimatedMinutes: 90 });
  const done = task({ dueDate: '2026-10-16', status: 'completed', completedAt: '2026-10-14T10:00:00Z' });
  const result = workload(record({ tasks: [late, soon, later, done] }), '2026-10-19');
  assertEquals(result.items.map((item) => item.task.id), [late.id, soon.id]);
  assertEquals(result.items[0]?.daysLate, 3);
  assertEquals(result.workMinutes, 60 + 30);
  // Perşembe–Pazartesi: beş gün, Pazar kapalı.
  assertEquals(result.freeMinutes, 4 * 150);
  assertEquals(result.gapMinutes, 90 - 600);
});

Deno.test('bir grubun kabı iş saymaz; adımları sayar', () => {
  const parent = task({ type: 'learning', estimatedMinutes: null, dueDate: '2026-10-16' });
  const step = task({ parentTaskId: parent.id, type: 'concept_note', estimatedMinutes: 25, dueDate: '2026-10-16' });
  const result = workload(record({ tasks: [parent, step] }), '2026-10-16');
  assertEquals(result.items.map((item) => item.task.id), [step.id]);
});

Deno.test('zayıf konular: açık hata, düşük isabet, düşen kolaylık, gecikmiş tekrar — en çok nedeni olan önce', () => {
  const quiz = task({ type: 'quiz', status: 'completed', completedAt: '2026-10-13T10:00:00Z', completedCount: 10, correctCount: 4 });
  const feynman = task({ type: 'feynman', status: 'completed', completedAt: '2026-10-12T10:00:00Z' });
  const spots = weakSpots(
    record({
      tasks: [quiz, feynman],
      topics: [
        { id: TOPIC_A, courseId: COURSE, title: 'Carnot Çevrimi', weekNumber: 3, position: 1, easeFactor: 2.0, repetitions: 2, nextReviewOn: '2026-10-10' },
        { id: TOPIC_B, courseId: COURSE, title: 'Entropi', weekNumber: 4, position: 1, easeFactor: 2.5, repetitions: 0, nextReviewOn: null },
      ],
      openMistakes: [
        { id: 'f0000000-0000-4000-8000-000000000001', topicId: TOPIC_A, body: 'Verimi ters hesapladım' },
        { id: 'f0000000-0000-4000-8000-000000000002', topicId: TOPIC_B, body: 'İşaret hatası' },
      ],
    }),
    { courseId: null, topicId: null },
  );
  assertEquals(spots.map((spot) => spot.topic.id), [TOPIC_A, TOPIC_B]);
  assertEquals(spots[0]?.reasons, ['open_mistakes', 'low_accuracy', 'ease_drop', 'review_overdue']);
  assertEquals(spots[0]?.overdueDays, 5);
  assertEquals(spots[0]?.accuracy, 0.4);
  assertEquals(spots[1]?.reasons, ['open_mistakes']);
});

Deno.test('zayıf konular kapalı bölümden söz etmez: Defter kapalıysa hata kaydı, Aralıklı tekrar kapalıysa geciken tekrar yok', () => {
  const rows = {
    tasks: [
      task({ type: 'quiz', status: 'completed', completedAt: '2026-10-13T10:00:00Z', completedCount: 10, correctCount: 9 }),
      task({ type: 'feynman', status: 'completed', completedAt: '2026-10-12T10:00:00Z' }),
    ],
    topics: [{ id: TOPIC_A, courseId: COURSE, title: 'Carnot Çevrimi', weekNumber: 3, position: 1, easeFactor: 2.5, repetitions: 2, nextReviewOn: '2026-10-10' }],
    openMistakes: [{ id: 'f0000000-0000-4000-8000-000000000001', topicId: TOPIC_A, body: 'Verimi ters hesapladım' }],
  };
  const reasons = (hiddenModules: StudyRecord['hiddenModules']) =>
    weakSpots(record({ ...rows, hiddenModules }), { courseId: null, topicId: null }).map((spot) => [spot.reasons, spot.mistakes.length]);
  assertEquals(reasons([]), [[['open_mistakes', 'review_overdue'], 1]]);
  assertEquals(reasons(['notebook']), [[['review_overdue'], 0]]);
  assertEquals(reasons(['spaced_review']), [[['open_mistakes'], 1]]);
  assertEquals(reasons(['notebook', 'spaced_review']), []);
});

Deno.test('bitmiş bir konunun maliyeti ve sınava kadar günlük boş süre', () => {
  const concept = task({ type: 'concept_note', status: 'completed', completedAt: '2026-10-05T10:00:00Z', estimatedMinutes: 25 });
  const feynman = task({ type: 'feynman', status: 'completed', completedAt: '2026-10-05T11:00:00Z', estimatedMinutes: 25 });
  const quiz = task({ type: 'quiz', status: 'completed', completedAt: '2026-10-07T11:00:00Z', estimatedMinutes: 30 });
  const review = task({ type: 'spaced_review', status: 'completed', completedAt: '2026-10-12T11:00:00Z', estimatedMinutes: 15 });
  const open = task({ dueDate: '2026-10-16', estimatedMinutes: 100, topicId: TOPIC_B });
  const data = record({
    tasks: [concept, feynman, quiz, review, open],
    sessions: [{ taskId: quiz.id, courseId: null, topicId: null, startedAt: '2026-10-07T10:00:00Z', minutes: 50, origin: 'task' }],
  });
  assertEquals(minutesPerFinishedTopic(data, COURSE), 25 + 25 + 50, 'tekrar döngünün maliyetine girmez');
  // Per 150, Cum 150 − 100, Cmt 150, Paz kapalı → 4 günde 350.
  assertEquals(freeMinutesPerDay(data, '2026-10-19'), Math.round(350 / 4));
  assertEquals(minutesPerFinishedTopic(record(), COURSE), null);
});

Deno.test('başlangıç kartları: en acil dördü, her biri gönderilecek soruyla', () => {
  const late = [1, 2, 3].map((n) => task({ dueDate: '2026-10-10', title: `Geciken ${n}` }));
  const cards = chooseStarters(
    record({
      tasks: late,
      exams: [
        { id: EXAM, courseId: COURSE, title: 'Termo Vize', examDate: '2026-10-20', topicIds: [] },
      ],
      topics: [
        { id: TOPIC_A, courseId: COURSE, title: 'Carnot Çevrimi', weekNumber: 3, position: 1, easeFactor: 2.5, repetitions: 1, nextReviewOn: '2026-10-01' },
      ],
    }),
    { coursesWithoutTermStart: 2, lastCheckin: '2026-10-14' },
  );
  assert(cards.length <= 4);
  assertEquals(cards[0]?.kind, 'exam_without_topics');
  assertEquals(cards[0]?.tone, 'urgent', 'beş gün kalan kapsamsız sınav acil');
  assertEquals(cards[0]?.needs, 'write');
  assert(cards.some((card) => card.kind === 'overdue'));
  assert(cards.some((card) => card.kind === 'term_week_missing'));
  assert(!cards.some((card) => card.kind === 'missing_checkins'), 'dün değerlendirme var');
  for (const card of cards) assert(card.prompt.length > 10);
});

Deno.test('her şey yolundayken başlangıç kartı uydurulmaz', () => {
  assertEquals(chooseStarters(record(), { coursesWithoutTermStart: 0, lastCheckin: TODAY }), []);
});

Deno.test('döngü dışındaki ve haftası olmayan konular "sayılmadı" diye söylenir (H9)', () => {
  const base = record({});
  assertEquals(uncountedNote(base, COURSE), null);
  const left = { ...base, uncountedTopics: { [COURSE]: { count: 6, weekless: 6 } } };
  assertEquals(uncountedNote(left, COURSE), '6 konu sayılmadı (6 tanesinin haftası yok, çalışma döngüsünde değil).');
  const someWeek = { ...base, uncountedTopics: { [COURSE]: { count: 2, weekless: 0 } } };
  assertEquals(uncountedNote(someWeek, COURSE), '2 konu sayılmadı (çalışma döngüsünde değil).');
});
