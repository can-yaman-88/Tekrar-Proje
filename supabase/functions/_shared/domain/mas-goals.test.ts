import { assertEquals } from 'jsr:@std/assert@1';
import {
  addMonths,
  apportion,
  distributeMilestone,
  type FreeDay,
  goalProgress,
  milestoneProgress,
  milestonesOverlapping,
  monthEndOf,
  monthLabel,
  monthStanding,
  monthWeeks,
  nameSlots,
  nameWeeks,
  numberSuffix,
  planHandles,
  planMonthWeeks,
  rebalanceWeights,
} from './mas-goals.ts';

const weeksOf = (month: string) => monthWeeks(month).map((week) => `${week.weekStart}..${week.weekEnd}`);

Deno.test('ay dört haftaya pazartesilerden, olabildiğince eşit bölünür', () => {
  // Kasım 2026: 1'i pazar → 8 · 7 · 7 · 8 gün.
  assertEquals(weeksOf('2026-11-01'), ['2026-11-01..2026-11-08', '2026-11-09..2026-11-15', '2026-11-16..2026-11-22', '2026-11-23..2026-11-30']);
  // Ekim 2026: beş pazartesi; 11 · 7 · 7 · 6, 4 · 7 · 7 · 13'ten iyidir.
  assertEquals(weeksOf('2026-10-14'), ['2026-10-01..2026-10-11', '2026-10-12..2026-10-18', '2026-10-19..2026-10-25', '2026-10-26..2026-10-31']);
  // Aralık 2026: 6 · 7 · 7 · 11.
  assertEquals(weeksOf('2026-12-01'), ['2026-12-01..2026-12-06', '2026-12-07..2026-12-13', '2026-12-14..2026-12-20', '2026-12-21..2026-12-31']);
  // Şubat 2027 pazartesi başlar: dört tam hafta.
  assertEquals(monthWeeks('2027-02-01').map((week) => week.days), [7, 7, 7, 7]);
  for (const month of ['2026-01-01', '2026-03-01', '2026-06-01', '2026-08-01', '2027-02-01']) {
    const weeks = monthWeeks(month);
    assertEquals(weeks.reduce((sum, week) => sum + week.days, 0), Number(monthEndOf(month).slice(8)), month);
    for (const week of weeks.slice(1)) assertEquals(new Date(`${week.weekStart}T00:00:00Z`).getUTCDay(), 1, month);
  }
});

Deno.test('ay yardımcıları', () => {
  assertEquals(addMonths('2026-12-15', 1), '2027-01-01');
  assertEquals(addMonths('2026-01-31', -1), '2025-12-01');
  assertEquals(monthEndOf('2028-02-10'), '2028-02-29');
  assertEquals(monthLabel('2026-11-01'), 'Kasım 2026');
});

Deno.test('kalan payı en büyük kesir alır; toplam hep tutar', () => {
  assertEquals(apportion([1, 1, 1], 100), [34, 33, 33]);
  assertEquals(apportion([0, 2, 1], 10), [0, 7, 3]);
  assertEquals(apportion([0, 0], 100), [0, 0]);
});

Deno.test('sınav haftası koruma haftasıdır: payı düşer, toplam 100 ve hedef dakikası tutar', () => {
  const weeks = planMonthWeeks({
    monthDate: '2026-11-01',
    today: '2026-10-28',
    targetMinutes: 360,
    exams: [
      { date: '2026-11-19', label: 'ENG102 — AT 1' },
      { date: '2026-11-18', label: 'FIZ102 — Vize 1' },
    ],
  });
  assertEquals(weeks.map((week) => week.weightPercent), [31, 27, 11, 31]);
  assertEquals(weeks.map((week) => week.allocatedMinutes), [110, 100, 40, 110]);
  assertEquals(weeks.map((week) => week.isExamWeek), [false, false, true, false]);
  assertEquals(weeks[2]!.examSummary, 'FIZ102 — Vize 1, ENG102 — AT 1');
  assertEquals(weeks[0]!.examSummary, null);
});

Deno.test('ayın ortasında kurulan hedef: geçen haftalar pay almaz', () => {
  const weeks = planMonthWeeks({ monthDate: '2026-11-01', today: '2026-11-12', targetMinutes: 300, exams: [{ date: '2026-11-18', label: 'X' }] });
  assertEquals(weeks.map((week) => week.daysAhead), [0, 4, 7, 8]);
  assertEquals(weeks.map((week) => week.weightPercent), [0, 27, 19, 54]);
  assertEquals(weeks[0]!.allocatedMinutes, 0);
  assertEquals(weeks.reduce((sum, week) => sum + week.allocatedMinutes, 0), 300);
  // A month already over is planned as a whole.
  const past = planMonthWeeks({ monthDate: '2026-09-01', today: '2026-10-28', targetMinutes: 120, exams: [] });
  assertEquals(past.reduce((sum, week) => sum + week.weightPercent, 0), 100);
  assertEquals(past.every((week) => week.allocatedMinutes > 0), true);
});

Deno.test('dakikası elle değişen hafta: paylar yeniden, toplam yeni hedef', () => {
  assertEquals(rebalanceWeights([120, 120, 60, 0]), { weights: [40, 40, 20, 0], total: 300 });
  assertEquals(rebalanceWeights([0, 0, 0, 0]).total, 0);
});

Deno.test('model adları: hafta numarasıyla eşleşir, eksik ve boş olan takvimin sözüdür', () => {
  const weeks = planMonthWeeks({ monthDate: '2026-11-01', today: '2026-11-12', targetMinutes: 300, exams: [{ date: '2026-11-18', label: 'FIZ102 — Vize 1' }] });
  const named = nameWeeks(weeks, 'Portfolyo sitesi', {
    strategyNote: 'Vize haftasında yük hafif; ağırlık son haftada.',
    weeks: [
      { weekNumber: 2, title: 'Tasarım taslağı bitti', focusNote: 'Renkler ve yazı tipleri.' },
      { weekNumber: 2, title: 'İkinci kez', focusNote: 'x' },
      { weekNumber: 4, title: '  ', focusNote: '' },
      { weekNumber: 9, title: 'Yok böyle hafta', focusNote: 'x' },
      { weekNumber: 1, title: 'Geçmiş haftaya ad', focusNote: 'x' },
    ],
  });
  assertEquals(named.weeks.map((week) => week.title), [
    '1. hafta: geçti',
    'Tasarım taslağı bitti',
    'Hafif tempo: Portfolyo sitesi',
    'Toparlama: Portfolyo sitesi',
  ]);
  assertEquals(named.weeks[2]!.focusNote, 'Sınav haftası (FIZ102 — Vize 1): 55 dk, yalnızca küçük adımlar.');
  assertEquals(named.strategyNote, 'Vize haftasında yük hafif; ağırlık son haftada.');
  assertEquals(named.named, true);

  const plain = nameWeeks(weeks, 'Portfolyo sitesi', null);
  assertEquals(plain.named, false);
  assertEquals(plain.strategyNote, "1. hafta geride kaldığı için hedef ayın kalanına bölündü. 3. hafta sınav haftası (FIZ102 — Vize 1): payı %19'a indi. Ağırlık 2. ve 4. haftalarda.");
});

Deno.test('sayıdan sonra gelen ek son okunan kelimeye uyar', () => {
  const dative = [0, 1, 2, 6, 9, 10, 12, 16, 20, 30, 35, 40, 50, 60, 70, 80, 90, 100].map((n) => `${n}${numberSuffix(n, 'dative')}`);
  assertEquals(dative, ["0'a", "1'e", "2'ye", "6'ya", "9'a", "10'a", "12'ye", "16'ya", "20'ye", "30'a", "35'e", "40'a", "50'ye", "60'a", "70'e", "80'e", "90'a", "100'e"]);
  const possessive = [1, 2, 3, 4, 6, 9, 10, 40, 100].map((n) => `${n}${numberSuffix(n, 'possessive')}`);
  assertEquals(possessive, ["1'i", "2'si", "3'ü", "4'ü", "6'sı", "9'u", "10'u", "40'ı", "100'ü"]);
});

const MILESTONE = { id: 'w1', allocatedMinutes: 120, status: 'active' as const };

Deno.test('kilometre taşı ilerlemesi: biten dakika / hedef; atlanan sayılmaz; bitti işaretli %100', () => {
  const tasks = [
    { milestoneId: 'w1', status: 'done' as const, estimatedMinutes: 45 },
    { milestoneId: 'w1', status: 'todo' as const, estimatedMinutes: 45 },
    { milestoneId: 'w1', status: 'skipped' as const, estimatedMinutes: 30 },
    { milestoneId: 'w2', status: 'done' as const, estimatedMinutes: 300 },
    { milestoneId: null, status: 'done' as const, estimatedMinutes: 60 },
  ];
  assertEquals(milestoneProgress(MILESTONE, tasks), {
    totalTasks: 2,
    doneTasks: 1,
    plannedMinutes: 90,
    doneMinutes: 45,
    allocatedMinutes: 120,
    percent: 38,
  });
  assertEquals(milestoneProgress({ ...MILESTONE, status: 'completed' }, tasks).percent, 100);
  assertEquals(milestoneProgress({ ...MILESTONE, allocatedMinutes: 0 }, tasks).percent, 50);
  assertEquals(milestoneProgress(MILESTONE, [{ milestoneId: 'w1', status: 'done', estimatedMinutes: 500 }]).percent, 100);
});

const progressOf = (doneMinutes: number, allocatedMinutes: number) => ({
  totalTasks: 1,
  doneTasks: doneMinutes > 0 ? 1 : 0,
  plannedMinutes: doneMinutes,
  doneMinutes,
  allocatedMinutes,
  percent: 0,
});

Deno.test('aylık ilerleme dakikayla ölçülür; plan sınav haftasını hafif sayar', () => {
  const goal = { status: 'active' as const, targetTotalMinutes: 360, monthDate: '2026-11-01' };
  const weeks = [
    { weekStart: '2026-11-01', weekEnd: '2026-11-08', weightPercent: 31, status: 'completed' as const, progress: progressOf(60, 110) },
    { weekStart: '2026-11-09', weekEnd: '2026-11-15', weightPercent: 27, status: 'active' as const, progress: progressOf(30, 100) },
    { weekStart: '2026-11-16', weekEnd: '2026-11-22', weightPercent: 11, status: 'pending' as const, progress: progressOf(0, 40) },
    { weekStart: '2026-11-23', weekEnd: '2026-11-30', weightPercent: 31, status: 'pending' as const, progress: progressOf(0, 110) },
  ];
  // 9 Kasım'ın sabahı: 1. hafta bitti (31), 2. hafta başlamadı.
  assertEquals(goalProgress(goal, weeks, '2026-11-09'), { targetMinutes: 360, creditedMinutes: 140, percent: 39, expectedPercent: 31 });
  assertEquals(goalProgress({ ...goal, status: 'completed' }, weeks, '2026-11-09').percent, 100);
  // No plan yet: the calendar alone.
  assertEquals(goalProgress(goal, [], '2026-11-16').expectedPercent, 50);
});

Deno.test('ayın hükmü: önde, başabaş, geride (+haftalık dakika), henüz başlamadı', () => {
  const progress = (credited: number, expected: number) => ({ targetMinutes: 360, creditedMinutes: credited, percent: 0, expectedPercent: expected });
  const at = (credited: number, expected: number, today = '2026-11-16') =>
    monthStanding('2026-11-01', [{ status: 'active', progress: progress(credited, expected) }], today);
  assertEquals(at(200, 50).verdict, 'ahead');
  assertEquals(at(160, 50).verdict, 'on_track');
  const behind = at(60, 50);
  assertEquals(behind.verdict, 'behind');
  // 180 expected − 60 done = 120 behind, over the 15 days (3 weeks) left: 40 a week.
  assertEquals(behind.weeklyExtraMinutes, 40);
  assertEquals(behind.elapsedPercent, 50);
  assertEquals(at(0, 0, '2026-10-28').verdict, 'upcoming');
  assertEquals(monthStanding('2026-11-01', [], '2026-11-16').verdict, 'none');
  assertEquals(at(100, 100, '2026-12-03'), {
    elapsedPercent: 100,
    progressPercent: 28,
    expectedPercent: 100,
    verdict: 'behind',
    weeklyExtraMinutes: 0,
    missingMinutes: 260,
  });
});

const day = (date: string, freeMinutes: number, hasExam = false): FreeDay => ({ date, freeMinutes, hasExam });
const WEEK = { weekStart: '2026-11-09', weekEnd: '2026-11-15' };

Deno.test('dağıtım: en boş güne, önce yeni bir güne; sınav günü en sona kalır', () => {
  const days = [day('2026-11-09', 60), day('2026-11-10', 30), day('2026-11-11', 120), day('2026-11-12', 0), day('2026-11-13', 90), day('2026-11-14', 200), day('2026-11-15', 400, true)];
  const plan = distributeMilestone({ ...WEEK, allocatedMinutes: 240, linkedMinutes: 0, today: '2026-11-10', days });
  assertEquals(plan, {
    slots: [
      { date: '2026-11-11', minutes: 120 },
      { date: '2026-11-14', minutes: 120 },
    ],
    reason: null,
    remainingMinutes: 240,
    overCapacityMinutes: 0,
  });

  // What linked tasks already hold is not given twice; four tasks at most.
  const big = distributeMilestone({ ...WEEK, allocatedMinutes: 700, linkedMinutes: 100, today: '2026-11-09', days });
  assertEquals(big.remainingMinutes, 600);
  assertEquals(big.slots.map((slot) => slot.minutes), [150, 150, 150, 150]);
  assertEquals(new Set(big.slots.map((slot) => slot.date)).size, 4);
  assertEquals(big.slots.some((slot) => slot.date === '2026-11-15'), false);
});

Deno.test('dağıtım: yer yoksa yine de dağıtır ve aşımı söyler; çok az kaldıysa tek görev', () => {
  const full = [day('2026-11-13', 0), day('2026-11-14', 0), day('2026-11-15', 0)];
  const plan = distributeMilestone({ ...WEEK, allocatedMinutes: 300, linkedMinutes: 0, today: '2026-11-13', days: full });
  assertEquals(plan.slots, [
    { date: '2026-11-13', minutes: 100 },
    { date: '2026-11-14', minutes: 100 },
    { date: '2026-11-15', minutes: 100 },
  ]);
  assertEquals(plan.overCapacityMinutes, 300);
  assertEquals(distributeMilestone({ ...WEEK, allocatedMinutes: 40, linkedMinutes: 15, today: '2026-11-13', days: full }).slots, [
    { date: '2026-11-13', minutes: 25 },
  ]);
  // Only exam days left: they are used.
  const exams = distributeMilestone({ ...WEEK, allocatedMinutes: 60, linkedMinutes: 0, today: '2026-11-15', days: [day('2026-11-15', 50, true)] });
  assertEquals(exams.slots, [
    { date: '2026-11-15', minutes: 30 },
    { date: '2026-11-15', minutes: 30 },
  ]);
});

Deno.test('dağıtım yapılmaz: hafta geçti ya da görevler zaten karşılıyor', () => {
  const days = [day('2026-11-15', 100)];
  assertEquals(distributeMilestone({ ...WEEK, allocatedMinutes: 120, linkedMinutes: 0, today: '2026-11-16', days }).reason, 'past');
  assertEquals(distributeMilestone({ ...WEEK, allocatedMinutes: 120, linkedMinutes: 110, today: '2026-11-15', days }).reason, 'covered');
});

Deno.test('görev adları: parça numarasıyla; eksik olan "· 2/3"', () => {
  const slots = [
    { date: '2026-11-11', minutes: 60 },
    { date: '2026-11-13', minutes: 60 },
    { date: '2026-11-14', minutes: 60 },
  ];
  const named = nameSlots(slots, 'Ana sayfa yayında', {
    tasks: [
      { part: 1, title: 'Ana sayfa iskeleti' },
      { part: 3, title: 'Yayına al' },
      { part: 3, title: 'Tekrar' },
      { part: 7, title: 'Yok' },
    ],
  });
  assertEquals(named.tasks.map((task) => task.title), ['Ana sayfa iskeleti', 'Ana sayfa yayında · 2/3', 'Yayına al']);
  assertEquals(nameSlots(slots.slice(0, 1), 'Ana sayfa yayında', null).tasks[0]!.title, 'Ana sayfa yayında');
});

Deno.test('M ve W tutamaçları: bu ay ve gelecek ay, oluşturma sırasıyla; arşiv dışarıda', () => {
  const goals = [
    { id: 'g-kasim-2', monthDate: '2026-11-01', createdAt: '2026-10-27T10:00:00Z', status: 'active' as const },
    { id: 'g-ekim', monthDate: '2026-10-01', createdAt: '2026-10-02T10:00:00Z', status: 'completed' as const },
    { id: 'g-kasim-1', monthDate: '2026-11-01', createdAt: '2026-10-20T10:00:00Z', status: 'active' as const },
    { id: 'g-arsiv', monthDate: '2026-10-01', createdAt: '2026-10-01T10:00:00Z', status: 'archived' as const },
    { id: 'g-aralik', monthDate: '2026-12-01', createdAt: '2026-10-01T10:00:00Z', status: 'active' as const },
  ];
  const milestones = [
    { id: 'm-k1-2', goalId: 'g-kasim-1', weekNumber: 2 },
    { id: 'm-k1-1', goalId: 'g-kasim-1', weekNumber: 1 },
    { id: 'm-e-4', goalId: 'g-ekim', weekNumber: 4 },
    { id: 'm-a-1', goalId: 'g-aralik', weekNumber: 1 },
  ];
  const handles = planHandles(goals, milestones, '2026-10-28');
  assertEquals(handles.goals.map((goal) => `${goal.handle}=${goal.id}`), ['M1=g-ekim', 'M2=g-kasim-1', 'M3=g-kasim-2']);
  assertEquals(handles.milestones.map((week) => `${week.handle}=${week.id}<${week.goalHandle}`), ['W1=m-e-4<M1', 'W2=m-k1-1<M2', 'W3=m-k1-2<M2']);
  assertEquals(handles.milestoneHandle.get('m-a-1'), undefined);
});

Deno.test('haftayla kesişen kilometre taşları', () => {
  const weeks = [
    { id: 'b', weekStart: '2026-11-01', weekEnd: '2026-11-08' },
    { id: 'a', weekStart: '2026-10-26', weekEnd: '2026-10-31' },
    { id: 'c', weekStart: '2026-11-09', weekEnd: '2026-11-15' },
  ];
  assertEquals(milestonesOverlapping(weeks, '2026-10-26', '2026-11-01').map((week) => week.id), ['a', 'b']);
});

Deno.test('dondurulmuş proje: uyuduğu günler pay almaz, uyandığı gün sayılır', () => {
  const weeks = planMonthWeeks({ monthDate: '2026-11-01', today: '2026-11-03', targetMinutes: 300, exams: [], pausedUntil: '2026-11-11' });
  // Weeks: 1–8, 9–15, 16–22, 23–30. Awake from the 12th.
  assertEquals(weeks.map((week) => week.daysAhead), [0, 4, 7, 8]);
  assertEquals(weeks.map((week) => week.frozenDays), [6, 3, 0, 0]);
  assertEquals(weeks[0]!.allocatedMinutes, 0);
  assertEquals(weeks.reduce((sum, week) => sum + week.allocatedMinutes, 0), 300);
  // A sleep date already behind changes nothing.
  const awake = planMonthWeeks({ monthDate: '2026-11-01', today: '2026-11-03', targetMinutes: 300, exams: [], pausedUntil: '2026-11-01' });
  assertEquals(awake.map((week) => week.frozenDays), [0, 0, 0, 0]);
  assertEquals(awake[0]!.allocatedMinutes > 0, true);
});
