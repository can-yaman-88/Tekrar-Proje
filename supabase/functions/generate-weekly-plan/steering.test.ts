// The student's word on the week: every setting the request can carry, each
// one checked on its own against the planner.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { PlanDirectives } from '../_shared/contracts/weekly-plan.contract.ts';
import { EMPTY_DIRECTIVES } from './directives.ts';
import { planWeek, type PlanExam, type PlanSlot, type PlanTopic } from './planner.ts';

const MONDAY = '2026-09-21';
const WEDNESDAY = '2026-09-23';
const FRIDAY = '2026-09-25';
const SUNDAY = '2026-09-27';

const topic = (id: string, over: Partial<PlanTopic> = {}): PlanTopic => ({
  id,
  title: `Konu ${id}`,
  courseId: 'c1',
  courseLabel: 'ME 201',
  weekNumber: 1,
  position: 0,
  easeFactor: 2.5,
  repetitions: 2,
  nextReviewOn: null,
  lastReviewedAt: '2026-09-01T10:00:00Z',
  completedSteps: [],
  openSteps: [],
  recentFailures: 0,
  hasAdvancedMaterial: false,
  hasTeacherMaterial: false,
  hasOpenReview: false,
  ...over,
});

const ofCourse = (courseId: string, count: number): PlanTopic[] =>
  Array.from({ length: count }, (_, i) =>
    topic(`${courseId}-${i}`, { courseId, courseLabel: courseId.toUpperCase(), position: i }),
  );

const d = (over: Partial<PlanDirectives>): PlanDirectives => ({ ...EMPTY_DIRECTIVES, ...over });

const topicsOf = (slots: readonly PlanSlot[], courseId: string) =>
  new Set(slots.filter((slot) => slot.courseId === courseId).map((slot) => slot.topicId)).size;

const minutesByDay = (slots: readonly PlanSlot[]) => {
  const map = new Map<string, number>();
  for (const slot of slots) map.set(slot.dueDate, (map.get(slot.dueDate) ?? 0) + slot.estimatedMinutes);
  return map;
};

/** A concept + Feynman pair on one day is one card; anything else is a card of its own. */
const cardsByDay = (slots: readonly PlanSlot[]) => {
  const map = new Map<string, Set<string>>();
  for (const slot of slots) {
    const key = slot.learningGroupKey ?? `${slot.topicId}:${slot.step}`;
    map.set(slot.dueDate, new Set([...(map.get(slot.dueDate) ?? []), key]));
  }
  return map;
};

const finished: Partial<PlanTopic> = { completedSteps: ['concept_note', 'feynman', 'quiz'] };

// ---------------------------------------------------------------------------
// Dersler ve konular
// ---------------------------------------------------------------------------
Deno.test('dondurulan derse bu hafta hiç iş düşmez', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [...ofCourse('c1', 2), ...ofCourse('c2', 2)],
    exams: [],
    directives: d({ frozenCourseIds: ['c2'] }),
  });
  assert(slots.length > 0);
  assertEquals(topicsOf(slots, 'c2'), 0);
});

Deno.test('"sadece şu dersler" diğer dersleri dışarıda bırakır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [...ofCourse('c1', 2), ...ofCourse('c2', 2), ...ofCourse('c3', 2)],
    exams: [],
    dailyCapacityMinutes: 400,
    directives: d({ onlyCourseIds: ['c2'] }),
  });
  assertEquals(new Set(slots.map((slot) => slot.courseId)), new Set(['c2']));
});

Deno.test('ağırlık verilen ders her turda iki konu alır', () => {
  const topics = [...ofCourse('c1', 5), ...ofCourse('c2', 5), ...ofCourse('c3', 5)];
  const plain = planWeek({ weekStart: MONDAY, topics, exams: [], dailyCapacityMinutes: 400 });
  const leaned = planWeek({
    weekStart: MONDAY,
    topics,
    exams: [],
    dailyCapacityMinutes: 400,
    directives: d({ focusCourseIds: ['c1'] }),
  });
  assert(topicsOf(leaned.slots, 'c1') > topicsOf(plain.slots, 'c1'));
  assert(topicsOf(leaned.slots, 'c1') > topicsOf(leaned.slots, 'c2'));
  assert(leaned.slots.some((slot) => slot.courseId === 'c1' && slot.why.includes('ağırlık')));
});

Deno.test('sabitlenen konu, dersi henüz işlenmemiş olsa da plana önce girer', () => {
  const late = topic('late', { courseId: 'c2', courseLabel: 'MAT', weekNumber: 6 });
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [...ofCourse('c1', 6), late],
    exams: [],
    termStartByCourse: { c2: MONDAY },
    dailyCapacityMinutes: 60,
    directives: d({ pinnedTopicIds: ['late'] }),
  });
  const pinned = slots.filter((slot) => slot.topicId === 'late');
  assertEquals(pinned.map((slot) => slot.step), ['concept_note', 'feynman', 'quiz']);
  assert(pinned.every((slot) => slot.why.includes('mutlaka')));
});

Deno.test('döngüsü bitmiş sabitlenen konu bir tekrar görevi alır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('done', { ...finished, nextReviewOn: '2026-12-01' })],
    exams: [],
    directives: d({ pinnedTopicIds: ['done'] }),
  });
  assertEquals(slots.map((slot) => slot.type), ['spaced_review']);
});

Deno.test('dışarıda bırakılan konu plana girmez, dersin kalanı girer', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 3),
    exams: [],
    dailyCapacityMinutes: 400,
    directives: d({ excludedTopicIds: ['c1-1'] }),
  });
  assertEquals(new Set(slots.map((slot) => slot.topicId)), new Set(['c1-0', 'c1-2']));
});

// ---------------------------------------------------------------------------
// Yoğunluk
// ---------------------------------------------------------------------------
Deno.test('hafif hafta her günün bütçesini küçültür', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 10),
    exams: [],
    directives: d({ intensity: 0.4 }),
  });
  assert(slots.length > 0);
  for (const minutes of minutesByDay(slots).values()) assert(minutes <= 60, `${minutes} dk`);
});

Deno.test('ağır hafta daha çok iş sığdırır', () => {
  const topics = ofCourse('c1', 10);
  const plain = planWeek({ weekStart: MONDAY, topics, exams: [], dailyCapacityMinutes: 90 });
  const heavy = planWeek({
    weekStart: MONDAY,
    topics,
    exams: [],
    dailyCapacityMinutes: 90,
    directives: d({ intensity: 1.6 }),
  });
  assert(heavy.slots.length > plain.slots.length);
});

Deno.test('günlük dakika sınırı hiçbir günde aşılmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 10),
    exams: [],
    dailyCapacityMinutes: 300,
    directives: d({ dailyMaxMinutes: 80 }),
  });
  for (const minutes of minutesByDay(slots).values()) assert(minutes <= 80);
});

Deno.test('günlük görev sınırı kalan görevlerle birlikte sayılır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 10),
    exams: [],
    dailyCapacityMinutes: 400,
    bookedCardsByDate: { [MONDAY]: 2 },
    directives: d({ dailyMaxTasks: 2 }),
  });
  assert(slots.length > 0);
  assertEquals(slots.some((slot) => slot.dueDate === MONDAY), false);
  for (const cards of cardsByDay(slots).values()) assert(cards.size <= 2);
});

Deno.test('"yeni konu açma" yalnızca yarım kalanları ve tekrarları bırakır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      topic('new'),
      topic('half', { completedSteps: ['concept_note', 'feynman'] }),
      topic('due', { ...finished, nextReviewOn: WEDNESDAY }),
    ],
    exams: [],
    directives: d({ noNewTopics: true }),
  });
  assertEquals(new Set(slots.map((slot) => slot.topicId)), new Set(['half', 'due']));
});

Deno.test('önden yükleme işleri haftanın başına, sona yükleme sonuna toplar', () => {
  const topics = ofCourse('c1', 2);
  const front = planWeek({ weekStart: MONDAY, topics, exams: [], dailyCapacityMinutes: 400, directives: d({ fill: 'front' }) });
  const back = planWeek({ weekStart: MONDAY, topics, exams: [], dailyCapacityMinutes: 400, directives: d({ fill: 'back' }) });
  assertEquals(new Set(front.slots.map((slot) => slot.dueDate)), new Set([MONDAY]));
  assertEquals(new Set(back.slots.map((slot) => slot.dueDate)), new Set([SUNDAY]));
});

Deno.test('sona yüklemede de sınav Feynman sayfasından önceye düşmez', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 4),
    exams: [],
    directives: d({ fill: 'back' }),
  });
  for (const id of new Set(slots.map((slot) => slot.topicId))) {
    const own = slots.filter((slot) => slot.topicId === id);
    const feynman = own.find((slot) => slot.step === 'feynman');
    const quiz = own.find((slot) => slot.step === 'quiz');
    if (feynman && quiz) assert(quiz.dueDate >= feynman.dueDate);
  }
});

// ---------------------------------------------------------------------------
// Günler
// ---------------------------------------------------------------------------
Deno.test('bu hafta kapalı denen güne iş düşmez', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 6),
    exams: [],
    directives: d({ closedWeekdays: [1, 3] }),
  });
  assert(slots.length > 0);
  assertEquals(slots.some((slot) => slot.dueDate === MONDAY || slot.dueDate === WEDNESDAY), false);
});

Deno.test('bu haftaya saat verilen gün, normalde kapalı olsa da açılır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 2),
    exams: [],
    blockedWeekdays: [7],
    directives: d({ fill: 'back', dayBudgets: [{ weekday: 7, minutes: 120, scale: null }] }),
  });
  const sunday = minutesByDay(slots).get(SUNDAY) ?? 0;
  assert(sunday > 0 && sunday <= 120);
});

Deno.test('"cuma hafif olsun" yalnızca cumanın bütçesini küçültür', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 12),
    exams: [],
    dailyCapacityMinutes: 200,
    directives: d({ dayBudgets: [{ weekday: 5, minutes: null, scale: 0.25 }] }),
  });
  assert((minutesByDay(slots).get(FRIDAY) ?? 0) <= 50);
  assert((minutesByDay(slots).get(MONDAY) ?? 0) > 50);
});

Deno.test('ders günü kuralı gevşeyince iş dersin gününü beklemez', () => {
  const topics = [topic('a')];
  const strict = planWeek({ weekStart: MONDAY, topics, exams: [], courseClassDays: { c1: [3] } });
  const loose = planWeek({
    weekStart: MONDAY,
    topics,
    exams: [],
    courseClassDays: { c1: [3] },
    directives: d({ ignoreClassDays: true }),
  });
  assertEquals(strict.slots[0]?.dueDate, WEDNESDAY);
  assertEquals(loose.slots[0]?.dueDate, MONDAY);
});

Deno.test('tek gün yeniden kurulurken iş yalnızca o güne konur', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 6),
    exams: [],
    onlyDates: [WEDNESDAY],
  });
  assert(slots.length > 0);
  assertEquals(new Set(slots.map((slot) => slot.dueDate)), new Set([WEDNESDAY]));
});

Deno.test('günde kalan iş, o günün bütçesinden düşülür', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 2),
    exams: [],
    bookedMinutesByDate: { [MONDAY]: 150 },
    directives: d({ fill: 'front' }),
  });
  assertEquals(slots.some((slot) => slot.dueDate === MONDAY), false);
  assertEquals(slots[0]?.dueDate, '2026-09-22');
});

// ---------------------------------------------------------------------------
// Adımlar ve sınavlar
// ---------------------------------------------------------------------------
const farExam = (over: Partial<PlanExam> = {}): PlanExam => ({
  id: 'e1',
  courseId: 'c2',
  kind: 'midterm',
  title: 'Vize 1',
  examDate: '2026-11-02',
  topicIds: [],
  ...over,
});

Deno.test('sınava hazırlık o sınavın konularını öne alır ve bitmişlere tekrar koyar', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      ...ofCourse('c1', 6),
      topic('x', { courseId: 'c2', courseLabel: 'MAT' }),
      topic('y', { courseId: 'c2', courseLabel: 'MAT', ...finished, nextReviewOn: '2026-12-01' }),
    ],
    exams: [farExam({ topicIds: ['x', 'y'] })],
    directives: d({ examFocusIds: ['e1'], maxTopics: 2 }),
  });
  assertEquals(new Set(slots.map((slot) => slot.topicId)), new Set(['x', 'y']));
  assertEquals(slots.find((slot) => slot.topicId === 'y')?.type, 'spaced_review');
  assert(slots.every((slot) => slot.why.includes('Vize 1')));
});

Deno.test('tekrarlar ertelenince bu hafta tekrar görevi çıkmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('due', { ...finished, nextReviewOn: WEDNESDAY })],
    exams: [],
    directives: d({ reviews: 'postpone' }),
  });
  assertEquals(slots.length, 0);
});

Deno.test('tekrarlar öne alınınca gelecek haftanınki bu haftanın sonuna gelir', () => {
  const nextWeek = topic('soon', { ...finished, nextReviewOn: '2026-09-30' });
  const plain = planWeek({ weekStart: MONDAY, topics: [nextWeek], exams: [] });
  const pulled = planWeek({ weekStart: MONDAY, topics: [nextWeek], exams: [], directives: d({ reviews: 'prioritize' }) });
  assertEquals(plain.slots.length, 0);
  assertEquals(pulled.slots.map((slot) => slot.type), ['spaced_review']);
  assert((pulled.slots[0]?.dueDate ?? '') >= FRIDAY);
});

Deno.test('atlanan adım ve ondan sonrakiler bu hafta planlanmaz', () => {
  const noQuiz = planWeek({ weekStart: MONDAY, topics: [topic('a')], exams: [], directives: d({ skipSteps: ['quiz'] }) });
  const noFeynman = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    directives: d({ skipSteps: ['feynman'] }),
  });
  assertEquals(noQuiz.slots.map((slot) => slot.step), ['concept_note', 'feynman']);
  assertEquals(noFeynman.slots.map((slot) => slot.step), ['concept_note']);
});

// ---------------------------------------------------------------------------
// İnce ayar
// ---------------------------------------------------------------------------
Deno.test('ders payı, dersin haftadan aldığı dakikayı sınırlar', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [...ofCourse('c1', 10), ...ofCourse('c2', 10)],
    exams: [],
    directives: d({ courseShares: [{ courseId: 'c1', percent: 20 }] }),
  });
  const c1 = slots.filter((slot) => slot.courseId === 'c1').reduce((sum, slot) => sum + slot.estimatedMinutes, 0);
  assert(c1 > 0);
  assert(c1 <= Math.round(7 * 150 * 0.2), `${c1} dk`);
});

Deno.test('paylar yüzde yüzü bulursa adı geçmeyen ders bu hafta iş almaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [...ofCourse('c1', 2), ...ofCourse('c2', 2)],
    exams: [],
    directives: d({ courseShares: [{ courseId: 'c1', percent: 100 }] }),
  });
  assertEquals(new Set(slots.map((slot) => slot.courseId)), new Set(['c1']));
});

Deno.test('konu sayısı sınırı haftanın konularını kısar', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 8),
    exams: [],
    dailyCapacityMinutes: 400,
    directives: d({ maxTopics: 3 }),
  });
  assertEquals(new Set(slots.map((slot) => slot.topicId)).size, 3);
});

Deno.test('en az konu sayısı varsayılan sınırı yükseltir', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ofCourse('c1', 14),
    exams: [],
    dailyCapacityMinutes: 600,
    directives: d({ minTopics: 12 }),
  });
  assertEquals(new Set(slots.map((slot) => slot.topicId)).size, 12);
});

Deno.test('talimatsız planda her görev kendi gerekçesini taşır', () => {
  const { slots } = planWeek({ weekStart: MONDAY, topics: [topic('a')], exams: [] });
  assert(slots.every((slot) => slot.why === 'Dersi işlendi, henüz başlanmadı.'));
});

Deno.test('"sınavdan önceki gün yeni konu yok": o dersin yeni konusu arifeye düşmez, başkası düşer', () => {
  const exam: PlanExam = { id: 'e1', courseId: 'c1', kind: 'midterm', title: 'Vize', examDate: WEDNESDAY, topicIds: [] };
  const eve = '2026-09-22';
  const topics = [...ofCourse('c1', 4), ...ofCourse('c2', 4)];
  const plan = (noNewTopicBeforeExam: boolean) =>
    planWeek({
      weekStart: MONDAY,
      topics,
      exams: [exam],
      dailyCapacityMinutes: 200,
      directives: d({ noNewTopicBeforeExam, ignoreClassDays: true, fill: 'front' }),
    }).slots;
  const onEve = (slots: readonly PlanSlot[], courseId: string) => slots.some((slot) => slot.courseId === courseId && slot.dueDate === eve);
  // Kural yokken aynı plan arifeyi kullanır: sınama boşa geçmiyor.
  assertEquals(onEve(plan(false), 'c1'), true);
  const held = plan(true);
  assertEquals(onEve(held, 'c1'), false);
  assertEquals(onEve(held, 'c2'), true);
  assertEquals(new Set(held.filter((slot) => slot.courseId === 'c1').map((slot) => slot.topicId)).size > 0, true);
});

Deno.test('arife kuralı yarım kalan konuya dokunmaz, sığmayan yeni konuyu söyler', () => {
  const exam: PlanExam = { id: 'e1', courseId: 'c1', kind: 'midterm', title: 'Vize', examDate: WEDNESDAY, topicIds: [] };
  const eve = '2026-09-22';
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    today: eve,
    topics: [topic('new'), topic('half', { completedSteps: ['concept_note', 'feynman'], position: 1 })],
    exams: [exam],
    dailyCapacityMinutes: 400,
    onlyDates: [eve],
    directives: d({ noNewTopicBeforeExam: true, ignoreClassDays: true }),
  });
  assertEquals([...new Set(slots.map((slot) => slot.topicId))], ['half']);
  assert(notes.some((note) => note.includes('sınavdan önceki güne')));
});
