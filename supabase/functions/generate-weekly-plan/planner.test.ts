import { assertEquals } from 'jsr:@std/assert@1';
import { EMPTY_DIRECTIVES } from './directives.ts';
import { planWeek, type PlanExam, type PlanTopic } from './planner.ts';
import { systemPrompt } from './prompt.ts';

const MONDAY = '2026-09-21';
const WEDNESDAY = '2026-09-23';
const FRIDAY = '2026-09-25';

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

const exam = (over: Partial<PlanExam> = {}): PlanExam => ({
  id: 'e1',
  courseId: 'c1',
  kind: 'midterm',
  title: 'Vize 1',
  examDate: '2026-09-25',
  topicIds: [],
  ...over,
});

Deno.test('görevler dersin işlendiği günlere dağıtılır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    courseClassDays: { c1: [3, 5] }, // çarşamba, cuma
  });
  // Konsept ve Feynman aynı oturum: ikisi de çarşamba. Yer olduğu için sınav da
  // aynı gün — Feynman'dan önceye düşmedikçe aynı gün de olabilir.
  assertEquals(slots.map((s) => s.step), ['concept_note', 'feynman', 'quiz']);
  assertEquals(slots.map((s) => s.dueDate), [WEDNESDAY, WEDNESDAY, WEDNESDAY]);
  assertEquals(slots.every((s) => s.dueDate !== MONDAY), true);
});

Deno.test('ders günleri adımlar arasında sırayı bozmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    courseClassDays: { c1: [3, 5] },
  });
  const dates = slots.map((s) => s.dueDate);
  assertEquals(
    dates.every((date, i) => i === 0 || date >= (dates[i - 1] ?? '')),
    true,
  );
  assertEquals(dates[0], WEDNESDAY);
});

Deno.test('ileri seviye materyal varsa aynı turda dördüncü görev eklenir', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { hasAdvancedMaterial: true })],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.map((s) => s.step), ['concept_note', 'feynman', 'quiz', 'advanced_problems']);
});

Deno.test('ileri seviye materyal yoksa üç görev kalır', () => {
  const { slots } = planWeek({ weekStart: MONDAY, topics: [topic('a')], exams: [], dailyCapacityMinutes: 400 });
  assertEquals(slots.map((s) => s.step), ['concept_note', 'feynman', 'quiz']);
});

Deno.test('laboratuvar saati ders günü sayılmaz, yalnızca günü meşgul eder', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    // Laboratuvar pazartesi; ders çarşamba. Repository lab'ı courseClassDays'e koymaz.
    courseClassDays: { c1: [3] },
    classLoad: { 1: 240 },
    dailyCapacityMinutes: 120,
  });
  assertEquals(slots.some((s) => s.dueDate === MONDAY), false);
  assertEquals(slots[0]?.dueDate, WEDNESDAY);
});

Deno.test('quiz ve laboratuvar sınavları planlamayı etkilemez', () => {
  const quizWeek = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [exam({ kind: 'quiz', examDate: WEDNESDAY }), exam({ id: 'e2', kind: 'lab', examDate: FRIDAY })],
    courseClassDays: { c1: [3, 5] },
  });
  // Quiz günü boşaltılmaz, görevler yine çarşambadan başlar.
  assertEquals(quizWeek.slots[0]?.dueDate, WEDNESDAY);
  // Quiz baskısı 'exam' gerekçesi üretmez.
  assertEquals(quizWeek.slots.every((s) => s.reason !== 'exam'), true);
});

Deno.test('vize günü boş bırakılır ama deneme görevi üretilmez', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [exam({ examDate: WEDNESDAY, topicIds: ['a'] })],
    courseClassDays: { c1: [3, 5] },
  });
  assertEquals(slots.some((s) => s.dueDate === WEDNESDAY), false);
  assertEquals(slots.every((s) => ['concept_note', 'quiz', 'feynman', 'advanced_problems'].includes(s.step)), true);
  assertEquals(slots[0]?.reason, 'exam'); // yaklaşan vize önceliği yükseltir
});

Deno.test('tekrar zamanı gelen konu tek bir 5 soruluk tekrar görevi alır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      topic('a', { completedSteps: ['concept_note', 'quiz', 'feynman'], nextReviewOn: '2026-09-24' }),
    ],
    exams: [],
  });
  assertEquals(
    slots.map((s) => [s.type, s.targetCount, s.estimatedMinutes]),
    [['spaced_review', 5, 15]],
  );
  assertEquals(slots[0]?.title, 'Tekrar: Konu a — 5 soru');
});

Deno.test('bekleyen bir tekrar görevi varken ikincisi planlanmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      topic('a', { completedSteps: ['feynman', 'quiz'], nextReviewOn: MONDAY, hasOpenReview: true }),
    ],
    exams: [],
  });
  assertEquals(slots.length, 0);
});

Deno.test('döngüsü bitmemiş konuya tekrar tarihi gelse de tekrar görevi değil döngü adımı verilir', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    // Konsept ve Feynman bitti, sınav yapılmadı; takvim yine de bir tarih vermiş.
    topics: [topic('a', { completedSteps: ['concept_note', 'feynman'], nextReviewOn: MONDAY })],
    exams: [],
  });
  assertEquals(slots.map((s) => [s.type, s.reason]), [['quiz', 'cycle']]);
});

Deno.test('döngüsü bitmiş konu, tekrar günü gelmeden konsept sayfasını geri almaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    // Feynman ve sınav bitti, konsept sayfası hiç yapılmadı; tekrar ileride.
    topics: [topic('a', { completedSteps: ['feynman', 'quiz'], nextReviewOn: '2026-10-10' })],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.length, 0);
});

Deno.test('döngüsü bitmiş konuya yalnızca söz verilen zor sorular kalır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { completedSteps: ['feynman', 'quiz'], hasAdvancedMaterial: true })],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.map((s) => s.step), ['advanced_problems']);
});

Deno.test('açık görevi olan adım ikinci kez planlanmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    // Konsept bitti, sıradaki adım olan Feynman'ın açık görevi var: döngü durur.
    topics: [topic('a', { completedSteps: ['concept_note'], openSteps: ['feynman'] })],
    exams: [],
  });
  assertEquals(slots.length, 0);
});

Deno.test('ders günleri dolunca kalan adımlar diğer günlere taşınır ve bildirilir', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a'), topic('b'), topic('c')],
    exams: [],
    courseClassDays: { c1: [3] }, // yalnızca çarşamba
    dailyCapacityMinutes: 60,
  });
  assertEquals(slots.some((s) => s.dueDate !== WEDNESDAY), true);
  assertEquals(notes.some((n) => n.includes('diğer günlerine')), true);
});

Deno.test('gün bazlı kapasite kullanılır: yoğun güne az, boş güne çok iş düşer', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a'), topic('b'), topic('c')],
    exams: [],
    // Pazartesi neredeyse hiç çalışılmıyor, cumartesi bol vakit var.
    capacityByWeekday: { 1: 30, 2: 60, 3: 60, 4: 60, 5: 60, 6: 240, 7: 60 },
  });
  const minutesOn = (date: string) =>
    slots.filter((s) => s.dueDate === date).reduce((sum, s) => sum + s.estimatedMinutes, 0);
  assertEquals(minutesOn(MONDAY) <= 30, true);
  assertEquals(minutesOn(FRIDAY) <= 60, true);
  // Cumartesi (26 Eylül) boş gün: en çok iş oraya düşer.
  assertEquals(minutesOn('2026-09-26') > 60, true);
});

Deno.test('ödev haftanın kapasitesinden önce pay alır', () => {
  const topic = (id: string, courseId: string): PlanTopic => ({
    id,
    title: `Konu ${id}`,
    courseId,
    courseLabel: 'ME201',
    weekNumber: 1,
    position: 0,
    easeFactor: 2.5,
    repetitions: 0,
    nextReviewOn: null,
    lastReviewedAt: null,
    completedSteps: [],
    openSteps: [],
    recentFailures: 0,
    hasAdvancedMaterial: false,
    hasTeacherMaterial: false,
    hasOpenReview: false,
  });

  const input = {
    weekStart: '2026-09-28' as const,
    topics: [topic('t1', 'c1'), topic('t2', 'c1')],
    exams: [],
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
  };

  const withoutHomework = planWeek(input);
  const withHomework = planWeek({
    ...input,
    commitments: [{ id: 'odev', dueDate: '2026-09-30', startsOn: null, remainingMinutes: 120 }],
  });

  const minutesBeforeDeadline = (result: ReturnType<typeof planWeek>): number =>
    result.slots
      .filter((slot) => slot.dueDate <= '2026-09-30')
      .reduce((total, slot) => total + slot.estimatedMinutes, 0);

  // Ödevin payı ilk üç günden düşülür; döngü o günlere daha az iş koyar.
  assertEquals(minutesBeforeDeadline(withHomework) < minutesBeforeDeadline(withoutHomework), true);
  assertEquals(
    withHomework.notes.some((note) => note.includes('Ödevler için')),
    true,
  );
});

Deno.test('kapasite dolduğunda ödev döngü adımlarını haftaya sığmaz hale getirir', () => {
  const topic = (id: string): PlanTopic => ({
    id,
    title: `Konu ${id}`,
    courseId: 'c1',
    courseLabel: 'ME201',
    weekNumber: 1,
    position: 0,
    easeFactor: 2.5,
    repetitions: 0,
    nextReviewOn: null,
    lastReviewedAt: null,
    completedSteps: [],
    openSteps: [],
    recentFailures: 0,
    hasAdvancedMaterial: false,
    hasTeacherMaterial: false,
    hasOpenReview: false,
  });

  const input = {
    weekStart: '2026-09-28' as const,
    topics: [topic('t1'), topic('t2'), topic('t3'), topic('t4')],
    exams: [],
    capacityByWeekday: { 1: 40, 2: 40, 3: 40, 4: 40, 5: 40, 6: 40, 7: 40 },
  };

  const withoutHomework = planWeek(input);
  const withHomework = planWeek({
    ...input,
    commitments: [{ id: 'odev', dueDate: '2026-10-04', startsOn: null, remainingMinutes: 150 }],
  });

  assertEquals(withHomework.slots.length < withoutHomework.slots.length, true);
  assertEquals(
    withHomework.notes.some((note) => note.includes('sığmadı')),
    true,
  );
});

Deno.test('konsept ve Feynman aynı güne; yer varsa sınav da aynı güne düşer', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    dailyCapacityMinutes: 400,
  });

  const dayOf = (step: string) => slots.find((s) => s.step === step)?.dueDate;
  assertEquals(dayOf('concept_note'), dayOf('feynman'));
  assertEquals(dayOf('quiz'), dayOf('feynman'));
});

Deno.test('sınav Feynman gününe sığmazsa sonraki bir güne gider, asla önceye değil', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    // Konsept + Feynman 55 dakika: 60 dakikalık günde 25 dakikalık sınava yer kalmaz.
    dailyCapacityMinutes: 60,
  });

  const dayOf = (step: string) => slots.find((s) => s.step === step)?.dueDate;
  assertEquals(dayOf('concept_note'), dayOf('feynman'));
  assertEquals((dayOf('quiz') ?? '') > (dayOf('feynman') ?? ''), true);
});

Deno.test('ikisi bir güne sığmazsa ayrılır ve bu bildirilir', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    // Konsept 30, Feynman 25 dakika: 40 dakikalık gün ikisini birden kaldıramaz.
    dailyCapacityMinutes: 40,
  });

  const dayOf = (step: string) => slots.find((s) => s.step === step)?.dueDate;
  assertEquals(dayOf('concept_note') === dayOf('feynman'), false);
  assertEquals(notes.some((n) => n.includes('aynı güne sığmadı')), true);
});

Deno.test('kapalı güne hiç iş düşmez — kapasitesi sıfır olsa bile yarım saate yuvarlanmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: ['a', 'b', 'c', 'd'].map((id) => topic(id)),
    exams: [],
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 0 },
    blockedWeekdays: [7],
  });
  const SUNDAY = '2026-09-27';
  assertEquals(slots.length > 0, true);
  assertEquals(slots.some((s) => s.dueDate === SUNDAY), false);
});

Deno.test('tekrar, vadesi gelmeden önceki bir güne konmaz', () => {
  const THURSDAY = '2026-09-24';
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { completedSteps: ['concept_note', 'quiz', 'feynman'], nextReviewOn: THURSDAY })],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.map((s) => [s.type, s.dueDate >= THURSDAY]), [['spaced_review', true]]);
});

Deno.test('öğrenilmiş bütçeden ders saati ikinci kez düşülmez', () => {
  const mondaySteps = (source: 'learned' | 'default') =>
    planWeek({
      weekStart: MONDAY,
      topics: [topic('a')],
      exams: [],
      courseClassDays: { c1: [1] },
      // Pazartesi 6 saat ders; öğrenci pazartesileri gerçekten 100 dakika çalışıyor.
      classLoad: { 1: 360 },
      capacityByWeekday: { 1: 100, 2: 100, 3: 100, 4: 100, 5: 100, 6: 100, 7: 100 },
      capacitySources: { 1: source, 2: source, 3: source, 4: source, 5: source, 6: source, 7: source },
    })
      .slots.filter((s) => s.dueDate === MONDAY)
      .map((s) => s.step);

  // Ölçülmüş 100 dakika: konsept + Feynman (55) ve sınav (25) pazartesiye sığar.
  assertEquals(mondaySteps('learned'), ['concept_note', 'feynman', 'quiz']);
  // Tahmini bütçede 6 saatlik ders günü 60 dakikalık tabana iner: sınav başka güne kayar.
  assertEquals(mondaySteps('default'), ['concept_note', 'feynman']);
});

Deno.test('henüz işlenmemiş haftanın konusu plana girmez, işlenmiş olan girer', () => {
  // Dönem 14 Eylül'de başladı: 21 Eylül haftası 2. hafta.
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('w2', { weekNumber: 2 }), topic('w5', { weekNumber: 5 })],
    exams: [],
    termStartByCourse: { c1: '2026-09-14' },
    dailyCapacityMinutes: 400,
  });
  assertEquals([...new Set(slots.map((s) => s.topicId))], ['w2']);
  assertEquals(notes.some((note) => note.includes('henüz işlenmediği')), true);
});

Deno.test('ileri haftanın konusuna öğrenci zaten başladıysa geri tutulmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('w5', { weekNumber: 5, completedSteps: ['concept_note'] })],
    exams: [],
    termStartByCourse: { c1: '2026-09-14' },
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.length > 0, true);
});

Deno.test('bu hafta işlenecek konu dersin ilk gününden önceye konmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('w2', { weekNumber: 2 })],
    exams: [],
    courseClassDays: { c1: [3] }, // çarşamba
    termStartByCourse: { c1: '2026-09-14' },
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.every((s) => s.dueDate >= WEDNESDAY), true);
});
// ---------------------------------------------------------------------------
// Öğrenme görevi: konsept + Feynman tek görev
// ---------------------------------------------------------------------------
Deno.test('konsept ve Feynman aynı öğrenme görevinin adımları olur', () => {
  const { slots } = planWeek({ weekStart: MONDAY, topics: [topic('a')], exams: [] });

  const keyOf = (step: string) => slots.find((s) => s.step === step)?.learningGroupKey ?? null;
  assertEquals(keyOf('concept_note'), keyOf('feynman'));
  assertEquals(keyOf('concept_note') === null, false);
  // Sınav kendi başına bir görev: öğrenme görevine girmez.
  assertEquals(keyOf('quiz'), null);
});

Deno.test('çift ayrı günlere düşse bile tek öğrenme görevi kalır', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    // İkisini bir arada tutamayacak kadar dar günler.
    capacityByWeekday: { 1: 30, 2: 30, 3: 30, 4: 30, 5: 30, 6: 30, 7: 30 },
  });

  const concept = slots.find((s) => s.step === 'concept_note');
  const feynman = slots.find((s) => s.step === 'feynman');
  assertEquals(concept?.learningGroupKey === null, false);
  assertEquals(concept?.learningGroupKey, feynman?.learningGroupKey);
  assertEquals(concept?.dueDate === feynman?.dueDate, false);
  assertEquals(notes.some((note) => note.includes('aynı güne sığmadı')), true);
});

Deno.test('tekrar turunda öğrenme görevi açılmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { completedSteps: ['concept_note', 'feynman', 'quiz'], nextReviewOn: MONDAY })],
    exams: [],
  });

  assertEquals(slots.map((s) => s.type), ['spaced_review']);
  assertEquals(slots.every((s) => s.learningGroupKey === null), true);
});

Deno.test('eşit puanda konu seçimi izlence sırasıyla yapılır, alfabeyle değil', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      // Alfabetik sırada önde, izlencede geride.
      topic('capacitance', { title: 'Capacitance and dielectrics', weekNumber: 6, repetitions: 0, lastReviewedAt: null }),
      topic('charge', { title: 'Electric charge', weekNumber: 2, repetitions: 0, lastReviewedAt: null }),
      topic('gauss', { title: 'Gauss law', weekNumber: 2, position: 1, repetitions: 0, lastReviewedAt: null }),
    ],
    exams: [],
    // Tam döngünün sığdığı tek gün pazartesi: kim alır? Diğer günlerde tek adımlık yer var.
    capacityByWeekday: { 1: 80, 2: 30, 3: 30, 4: 30, 5: 30, 6: 30, 7: 30 },
  });

  // İzlencede ilk olan (2. hafta, ilk konu) pazartesiyi alır; alfabede önde
  // olan 6. hafta konusu en sona, artan yere kalır.
  assertEquals([...new Set(slots.filter((s) => s.dueDate === MONDAY).map((s) => s.topicId))], ['charge']);
  const firstDay = (id: string) => slots.filter((s) => s.topicId === id).map((s) => s.dueDate).sort()[0] ?? '';
  assertEquals(firstDay('charge') < firstDay('gauss') && firstDay('gauss') < firstDay('capacitance'), true);
});

Deno.test('ders dolu gün bile bir konsept + Feynman oturumu kadar yer tutar', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { repetitions: 0, lastReviewedAt: null })],
    exams: [],
    courseClassDays: { c1: [3] },
    // Çarşamba 440 dakika ders: bütçenin yarısından fazlası gider.
    classLoad: { 3: 440 },
    capacityByWeekday: { 1: 150, 2: 150, 3: 150, 4: 150, 5: 150, 6: 150, 7: 150 },
  });

  const dayOf = (step: string) => slots.find((s) => s.step === step)?.dueDate;
  // 30 dakikalık tabanla oturum çarşambaya sığmazdı; 60 ile ikisi birlikte orada.
  assertEquals([dayOf('concept_note'), dayOf('feynman')], [WEDNESDAY, WEDNESDAY]);
});

Deno.test('taban, günün kendi bütçesini aşmaz: kapalı gün kapalı kalır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { repetitions: 0, lastReviewedAt: null })],
    exams: [],
    classLoad: { 1: 300 },
    // Pazartesi öğrencinin kapattığı gün: bütçesi sıfır.
    capacityByWeekday: { 1: 0, 2: 150, 3: 150, 4: 150, 5: 150, 6: 150, 7: 150 },
  });

  assertEquals(slots.some((s) => s.dueDate === MONDAY), false);
});

Deno.test('hafta ortasında yapılan plan geçmiş günlere iş koymaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    today: WEDNESDAY,
    topics: [topic('a', { repetitions: 0, lastReviewedAt: null }), topic('b', { repetitions: 0, lastReviewedAt: null })],
    exams: [],
    dailyCapacityMinutes: 400,
  });

  assertEquals(slots.length > 0, true);
  assertEquals(slots.every((s) => s.dueDate >= WEDNESDAY), true);
});

Deno.test('haftanın günü kalmadıysa plan boş döner ve nedenini söyler', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    today: '2026-09-28',
    topics: [topic('a', { repetitions: 0, lastReviewedAt: null })],
    exams: [],
  });

  assertEquals([slots, notes], [[], ['Bu haftanın planlanacak günü kalmadı.']]);
});

Deno.test('vizesi yaklaşan ders on konunun hepsini alamaz: her ders sırasını alır', () => {
  const course = (courseId: string, courseLabel: string) => (id: string, over: Partial<PlanTopic> = {}) =>
    topic(id, { courseId, courseLabel, repetitions: 0, lastReviewedAt: null, ...over });
  const math = course('math', 'MATH 212');
  const chem = course('chem', 'CHEM-111');
  const eng = course('eng', 'ENG 102');
  const halfDone = { completedSteps: ['concept_note', 'feynman'] as const };

  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      // Yarım kalmış dört konu ve sekiz yeni konu: hepsi CHEM ve ENG'in her konusundan yüksek puanlı.
      ...['m1', 'm2', 'm3', 'm4'].map((id) => math(id, halfDone)),
      ...['m5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12'].map((id) => math(id)),
      chem('c1'),
      chem('c2', { position: 1 }),
      chem('c3', { position: 2 }),
      eng('e1'),
      eng('e2', { position: 1 }),
      eng('e3', { position: 2 }),
    ],
    // Vize üç hafta sonra: baskı var ama bu haftayı tek başına doldurmaya yetmez.
    exams: [exam({ courseId: 'math', examDate: '2026-10-11' })],
  });

  const topicsOf = (courseId: string) => new Set(slots.filter((s) => s.courseId === courseId).map((s) => s.topicId));
  assertEquals([topicsOf('math').size, topicsOf('chem').size, topicsOf('eng').size], [4, 3, 3]);
  // Turun içinde acil olan önce seçer: haftanın ilk işi yine vizesi olan dersin.
  assertEquals(slots[0]?.courseId, 'math');
});

Deno.test('kapasite dar olsa da ilk ders haftanın tüm vaktini yemez', () => {
  const course = (courseId: string) => (id: string, over: Partial<PlanTopic> = {}) =>
    topic(id, { courseId, repetitions: 0, lastReviewedAt: null, ...over });
  const math = course('math');
  const chem = course('chem');
  const eng = course('eng');
  const halfDone = { completedSteps: ['concept_note', 'feynman'] as const };

  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      ...['m1', 'm2', 'm3'].map((id) => math(id, halfDone)),
      ...['m4', 'm5', 'm6'].map((id) => math(id)),
      chem('c1'),
      eng('e1'),
    ],
    exams: [exam({ courseId: 'math', examDate: '2026-10-11' })],
    // Az tamamlanmış görevden öğrenilmiş, kısa günler.
    capacityByWeekday: { 1: 40, 2: 40, 3: 40, 4: 40, 5: 40, 6: 40, 7: 40 },
  });

  const courses = new Set(slots.map((s) => s.courseId));
  assertEquals([courses.has('math'), courses.has('chem'), courses.has('eng')], [true, true, true]);
});

Deno.test('hafta her dersin tam turuna yetmezse önce her ders oturumunu alır, sınav bekler', () => {
  const courses = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: courses.map((courseId) => topic(`${courseId}-t1`, { courseId, repetitions: 0, lastReviewedAt: null })),
    exams: [],
    // Günde bir saat: altı tam tur (6 × 80 dk) sığmaz, altı oturum (6 × 55 dk) sığar.
    capacityByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 60, 7: 60 },
  });

  const sat = (step: string) => new Set(slots.filter((s) => s.step === step).map((s) => s.courseId));
  assertEquals([sat('concept_note').size, sat('feynman').size], [6, 6]);
  // Sığmayan sınavlar gelecek haftaya kalır ve bu söylenir.
  assertEquals(sat('quiz').size < 6, true);
  assertEquals(notes.some((n) => n.includes('gelecek haftaya')), true);
});

Deno.test('MAS derin işi günün akademik bütçesinden düşer ve açıkça söylenir', () => {
  const input = {
    weekStart: MONDAY,
    topics: [topic('a'), topic('b'), topic('c'), topic('d')],
    exams: [],
    capacityByWeekday: { 1: 120, 2: 120, 3: 120, 4: 120, 5: 120, 6: 120, 7: 120 },
  };
  const minutesOn = (result: ReturnType<typeof planWeek>, date: string) =>
    result.slots.filter((s) => s.dueDate === date).reduce((sum, s) => sum + s.estimatedMinutes, 0);

  const plain = planWeek(input);
  // Perşembe 24 Eylül: yan projeye 90 dk ayrılmış, akademik iş için 30 dk kalır.
  const narrowed = planWeek({ ...input, sideReservedByDate: { '2026-09-24': 90 } });

  assertEquals(minutesOn(narrowed, '2026-09-24') <= 30, true);
  assertEquals(minutesOn(narrowed, '2026-09-24') <= minutesOn(plain, '2026-09-24'), true);
  assertEquals(narrowed.notes.includes('Perşembe: MAS proje görevleri nedeniyle 90 dk ayrıldı.'), true);
  assertEquals(plain.notes.some((note) => note.includes('MAS')), false);
});

Deno.test('öğrencinin o gün için verdiği süre MAS ayrımıyla küçülmez', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a'), topic('b')],
    exams: [],
    capacityByWeekday: { 1: 120, 2: 120, 3: 120, 4: 120, 5: 120, 6: 120, 7: 120 },
    // "Perşembe 120 dk çalışacağım": akademik süre olarak alınır.
    directives: { ...EMPTY_DIRECTIVES, dayBudgets: [{ weekday: 4, minutes: 120, scale: null }] },
    sideReservedByDate: { '2026-09-24': 90 },
  });
  assertEquals(notes.some((note) => note.includes('MAS')), false);
  assertEquals(slots.length > 0, true);
});

// H1: a step the student removed undone is left alone, but it is not done.
Deno.test('atlanan sınav yeniden planlanmaz, ama döngü bitmiş sayılıp tekrar da verilmez', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      topic('a', { completedSteps: ['concept_note', 'feynman'], skippedSteps: ['quiz'], nextReviewOn: MONDAY }),
    ],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.length, 0);
});

Deno.test('atlanan konseptten sonra döngünün geri kalanı sürer', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a', { skippedSteps: ['concept_note'] })],
    exams: [],
    dailyCapacityMinutes: 400,
  });
  assertEquals(slots.map((s) => s.step), ['feynman', 'quiz']);
});

// --- Konusuz planlanan dersler ------------------------------------------------

const general = (id: string) => ({ courseId: id, courseLabel: `D${id}`, courseName: `Ders ${id}`, topicId: `genel-${id}` });

const ALL_SET = { 1: 'override', 2: 'override', 3: 'override', 4: 'override', 5: 'override', 6: 'override', 7: 'override' } as const;

Deno.test('konusuz derse haftada tek çalışma konur, varsa ders gününe', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [],
    exams: [],
    generalCourses: [general('c1'), general('c2')],
    courseClassDays: { c1: [3] },
    capacityByWeekday: { 1: 60, 2: 90, 3: 60, 4: 60, 5: 60, 6: 0, 7: 0 },
    capacitySources: ALL_SET,
  });
  assertEquals(
    slots.map((slot) => [slot.topicId, slot.dueDate, slot.estimatedMinutes, slot.title]),
    [
      ['genel-c2', '2026-09-22', 60, 'Ders c2: haftalık çalışma'],
      ['genel-c1', WEDNESDAY, 60, 'Ders c1: haftalık çalışma'],
    ],
  );
  assertEquals(notes, []);
});

Deno.test('konusuz ders dolu haftada kısalır; dışarıda bırakılan ders plana girmez', () => {
  const tight = planWeek({
    weekStart: MONDAY,
    topics: [],
    exams: [],
    generalCourses: [general('c1')],
    dailyCapacityMinutes: 30,
    capacityByWeekday: { 1: 30, 2: 30, 3: 30, 4: 30, 5: 30, 6: 30, 7: 30 },
    capacitySources: ALL_SET,
  });
  assertEquals(tight.slots.map((slot) => slot.estimatedMinutes), [30]);
  const frozen = planWeek({
    weekStart: MONDAY,
    topics: [],
    exams: [],
    generalCourses: [general('c1')],
    directives: { ...EMPTY_DIRECTIVES, frozenCourseIds: ['c1'] },
  });
  assertEquals(frozen.slots, []);
});

Deno.test('konusuz ders, konulu derslerin ilk oturumundan sonra ve sınavlarından önce yer alır', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a')],
    exams: [],
    generalCourses: [general('c2')],
    capacityByWeekday: { 1: 55, 2: 60, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
    capacitySources: ALL_SET,
  });
  assertEquals(slots.map((slot) => slot.topicId), ['a', 'a', 'genel-c2']);
});

Deno.test('hiç konu yokken plan nedenini söyler', () => {
  const { slots, notes } = planWeek({ weekStart: MONDAY, topics: [], exams: [] });
  assertEquals(slots, []);
  assertEquals(notes, ['Derslerinde planlanacak konu yok. Ders sayfasından konularını ekle ya da dersi konusuz planla.']);
});

// ---------------------------------------------------------------------------
// Modül kapatma: Aralıklı tekrar kapalı
// ---------------------------------------------------------------------------
Deno.test('Aralıklı tekrar kapalıyken vakti gelen konuya tekrar planlanmaz, döngü işleri sürer', () => {
  const input = {
    weekStart: MONDAY,
    topics: [
      topic('biten', { completedSteps: ['concept_note', 'feynman', 'quiz'], nextReviewOn: MONDAY }),
      topic('yeni'),
    ],
    exams: [],
  };
  assertEquals(planWeek(input).slots.some((slot) => slot.type === 'spaced_review'), true);
  const { slots, notes } = planWeek({ ...input, reviewsOpen: false });
  assertEquals([...new Set(slots.map((slot) => slot.topicId))], ['yeni']);
  assertEquals(notes.some((note) => note.includes('Aralıklı tekrar')), false);
});

Deno.test('kapalıyken tekrar istenirse plan nedenini söyler', () => {
  const { slots, notes } = planWeek({
    weekStart: MONDAY,
    topics: [topic('biten', { completedSteps: ['concept_note', 'feynman', 'quiz'], nextReviewOn: MONDAY })],
    exams: [exam()],
    reviewsOpen: false,
    directives: { ...EMPTY_DIRECTIVES, reviews: 'prioritize', pinnedTopicIds: ['biten'], examFocusIds: ['e1'] },
  });
  assertEquals(slots, []);
  assertEquals(notes.some((note) => note.includes('“Aralıklı tekrar” bölümü kapalı')), true);
});

// ---------------------------------------------------------------------------
// Çalışma düzeni: which steps the week holds follows the student's own style
// ---------------------------------------------------------------------------
Deno.test('"Çalış ve soru çöz": konu çalışması ve 10 soru, konsept sayfası ve Feynman yok', () => {
  const { slots } = planWeek({ weekStart: MONDAY, topics: [topic('a')], exams: [], studyStyle: 'standard' });
  assertEquals(slots.map((s) => [s.step, s.title, s.estimatedMinutes, s.targetCount]), [
    ['concept_note', 'Konu a — konuyu çalış', 40, null],
    ['quiz', 'Konu a — 10 soru çöz', 30, 10],
  ]);
  // Two tasks of their own: nothing to put under one learning card.
  assertEquals(slots.map((s) => s.learningGroupKey), [null, null]);
});

Deno.test('"Tek oturum": konu başına tek görev, tekrarı da soru değil', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [topic('a'), topic('b', { completedSteps: ['concept_note'], nextReviewOn: WEDNESDAY })],
    exams: [],
    studyStyle: 'simple',
  });
  assertEquals(slots.map((s) => [s.topicId, s.type, s.title, s.targetCount]).sort(), [
    ['a', 'concept_note', 'Konu a — çalış, aklında kalanı yaz', null],
    ['b', 'spaced_review', 'Tekrar: Konu b — aklında kalanı yaz', null],
  ]);
});

Deno.test('düzen değişince yarım konunun yaptığı iş sayılır, eskisiyle bitmiş konu yeniden açılmaz', () => {
  const { slots } = planWeek({
    weekStart: MONDAY,
    topics: [
      topic('anlattı', { completedSteps: ['feynman'] }),
      topic('bitirdi', { completedSteps: ['concept_note'], loopStyle: 'simple' }),
      topic('bitirmedi', { completedSteps: ['concept_note'] }),
    ],
    exams: [],
    studyStyle: 'standard',
  });
  assertEquals(slots.map((s) => [s.topicId, s.step]).sort(), [
    ['anlattı', 'quiz'],
    ['bitirmedi', 'quiz'],
  ]);
});

Deno.test('plan yazan modele yalnızca öğrencinin kendi adımları anlatılır', () => {
  assertEquals(systemPrompt().includes('konsept sayfasına ekler'), true);
  for (const style of ['standard', 'simple'] as const) {
    const prompt = systemPrompt(style);
    assertEquals(prompt.includes('konsept sayfasına ekler'), false);
    assertEquals(prompt.includes('- feynman:'), false);
    assertEquals(prompt.includes('Never mention a konsept sayfası'), true);
  }
});

Deno.test('hocanın materyali yalnız gerçekten planlandığında söylenir', () => {
  const notes = (studyStyle: 'standard' | 'feynman' | 'simple') =>
    planWeek({ weekStart: MONDAY, topics: [topic('a', { hasTeacherMaterial: true })], exams: [], studyStyle }).notes.join(' ');
  assertEquals(notes('feynman').includes('otomasyon sınavı yerine o materyal'), true);
  assertEquals(notes('standard').includes('10 soru yerine o materyal'), true);
  // One sitting, no questions: no material is planned, so none is named.
  assertEquals(notes('simple').includes('materyal'), false);
});
