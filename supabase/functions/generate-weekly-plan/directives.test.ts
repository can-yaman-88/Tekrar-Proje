import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { DirectiveParse, PlanDirectives } from '../_shared/contracts/weekly-plan.contract.ts';
import {
  buildDirectivesPrompt,
  type DirectiveRefs,
  describeDirectives,
  EMPTY_DIRECTIVES,
  isEmptyDirectives,
  mergeDirectives,
  nameRefs,
  readDirectives,
  resolveDirectives,
} from './directives.ts';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const T1 = '33333333-3333-4333-8333-333333333333';
const E1 = '44444444-4444-4444-8444-444444444444';

const refs: DirectiveRefs = {
  courses: [
    { id: C1, label: 'MAT 201', name: 'Diferansiyel Denklemler' },
    { id: C2, label: 'KIM 101', name: 'Genel Kimya' },
  ],
  topics: [{ id: T1, title: 'Laplace dönüşümü', courseId: C1, weekNumber: 4 }],
  exams: [{ id: E1, courseId: C1, title: 'Vize 1', examDate: '2026-10-20' }],
};

type Raw = DirectiveParse['thisWeek'];
const raw = (over: Partial<Raw> = {}): Raw => ({
  focusCourses: [],
  frozenCourses: [],
  onlyCourses: [],
  pinnedTopics: [],
  excludedTopics: [],
  examFocus: [],
  intensityPercent: null,
  dailyMaxMinutes: null,
  dailyMaxTasks: null,
  noNewTopics: false,
  noNewTopicBeforeExam: false,
  fill: 'spread',
  closedWeekdays: [],
  dayBudgets: [],
  ignoreClassDays: false,
  reviews: 'normal',
  skipSteps: [],
  courseShares: [],
  maxTopics: null,
  minTopics: null,
  ...over,
});

const d = (over: Partial<PlanDirectives>): PlanDirectives => ({ ...EMPTY_DIRECTIVES, ...over });

Deno.test('referanslar kimliklere çözülür, bilinmeyen referans uyarıyla düşer', () => {
  const { directives, warnings } = resolveDirectives(
    raw({ focusCourses: ['C1', 'C9'], pinnedTopics: ['t1'], examFocus: ['E1'] }),
    refs,
    'thisWeek',
  );
  assertEquals(directives.focusCourseIds, [C1]);
  assertEquals(directives.pinnedTopicIds, [T1]);
  assertEquals(directives.examFocusIds, [E1]);
  assertEquals(warnings.length, 1);
});

Deno.test('sayılar aralığa çekilir; yüzde, ölçeğe çevrilir', () => {
  const { directives } = resolveDirectives(
    raw({
      intensityPercent: 500,
      dailyMaxTasks: 0,
      closedWeekdays: [0, 3, 3, 8],
      dayBudgets: [
        { weekday: 5, minutes: null, percent: 50 },
        { weekday: 4, minutes: 180, percent: 20 },
      ],
    }),
    refs,
    'thisWeek',
  );
  assertEquals(directives.intensity, 2);
  assertEquals(directives.dailyMaxTasks, 1);
  assertEquals(directives.closedWeekdays, [3]);
  assertEquals(directives.dayBudgets, [
    { weekday: 4, minutes: 180, scale: null },
    { weekday: 5, minutes: null, scale: 0.5 },
  ]);
});

Deno.test('aynı ders hem dondurulup hem ağırlık alamaz: dondurmak kazanır', () => {
  const { directives } = resolveDirectives(raw({ focusCourses: ['C1'], frozenCourses: ['C1'] }), refs, 'thisWeek');
  assertEquals(directives.focusCourseIds, []);
  assertEquals(directives.frozenCourseIds, [C1]);
});

Deno.test('her hafta için konu sabitlenemez, sınav hazırlığı yapılamaz', () => {
  const { directives } = resolveDirectives(raw({ pinnedTopics: ['T1'], examFocus: ['E1'] }), refs, 'everyWeek');
  assertEquals(directives.pinnedTopicIds, []);
  assertEquals(directives.examFocusIds, []);
  assert(isEmptyDirectives(directives));
});

Deno.test('bu haftanın sözü kalıcı talimatın önüne geçer', () => {
  const standing = d({ frozenCourseIds: [C2], closedWeekdays: [7], intensity: 0.6, fill: 'back' });
  const merged = mergeDirectives(
    [standing],
    d({ focusCourseIds: [C2], dayBudgets: [{ weekday: 7, minutes: 90, scale: null }], intensity: 1.2 }),
  );
  assertEquals(merged.frozenCourseIds, []);
  assertEquals(merged.focusCourseIds, [C2]);
  assertEquals(merged.closedWeekdays, []);
  assertEquals(merged.intensity, 1.2);
  // Not said this week: the standing value stays.
  assertEquals(merged.fill, 'back');
});

Deno.test('kalıcı talimatların listeleri birleşir', () => {
  const merged = mergeDirectives([d({ closedWeekdays: [6] }), d({ closedWeekdays: [7] })], EMPTY_DIRECTIVES);
  assertEquals(merged.closedWeekdays, [6, 7]);
});

Deno.test('ayarlar öğrencinin diliyle geri anlatılır', () => {
  const lines = describeDirectives(
    d({
      focusCourseIds: [C1],
      frozenCourseIds: [C2],
      pinnedTopicIds: [T1],
      examFocusIds: [E1],
      intensity: 0.6,
      closedWeekdays: [3],
      dayBudgets: [{ weekday: 5, minutes: null, scale: 0.5 }],
      skipSteps: ['quiz'],
    }),
    refs,
  );
  assertEquals(lines, [
    'Ağırlık verilen: MAT 201.',
    'Bu hafta yok: KIM 101.',
    'Mutlaka bitecek: Laplace dönüşümü.',
    'Sınav hazırlığı: MAT 201 Vize 1.',
    "Haftanın yükü: normalin %60'i (hafif).",
    'Çalışılmayacak günler: Çarşamba.',
    "Cuma: normalin %50'i (hafif).",
    'Bu hafta atlanan adımlar: sınav (quiz) (sonraki adımlar da bekler).',
  ]);
});

Deno.test('istem referans listelerini ve isteği taşır', () => {
  const prompt = buildDirectivesPrompt('bu hafta diferansiyele ağırlık ver', refs, {
    weekStart: '2026-10-05',
    weekEnd: '2026-10-11',
    today: '2026-10-05',
  });
  assert(prompt.includes('C1 | MAT 201 | Diferansiyel Denklemler'));
  assert(prompt.includes('T1 | C1 | hafta 4 | Laplace dönüşümü'));
  assert(prompt.includes('E1 | C1 | Vize 1 | 2026-10-20'));
  assert(prompt.includes('bu hafta diferansiyele ağırlık ver'));
  assert(prompt.includes('Pazartesi'));
});

Deno.test('kayıtlı talimat okunamıyorsa güvenilmez', () => {
  assertEquals(readDirectives({ intensity: 'çok' }), null);
  assertEquals(readDirectives({ intensity: 0.5 })?.intensity, 0.5);
  assertEquals(readDirectives(null), EMPTY_DIRECTIVES);
});

Deno.test('okuyucunun yazdığı uyarılardaki C/T/E kodları öğrencinin bildiği adlara döner', () => {
  const refs = {
    courses: [{ id: 'c1', label: 'MATH 212', name: 'Differential Equations' }],
    topics: [{ id: 't1', title: 'Reduction of Order', courseId: 'c1', weekNumber: 3 }],
    exams: [{ id: 'e1', courseId: 'c1', title: 'Vize 1', examDate: '2026-11-02' }],
  };
  assertEquals(
    nameRefs("C1'in T1 konusunu E1 öncesi bitir; T9 yok", refs),
    '"MATH 212"\'in "Reduction of Order" konusunu "Vize 1" öncesi bitir; T9 yok',
  );
});

Deno.test('sınav arifesi kuralı kalıcı kurallarda korunur ve okunur hâle gelir', () => {
  const { directives } = resolveDirectives(raw({ noNewTopicBeforeExam: true }), refs, 'everyWeek');
  assertEquals(directives.noNewTopicBeforeExam, true);
  assertEquals(mergeDirectives([directives], EMPTY_DIRECTIVES).noNewTopicBeforeExam, true);
  assertEquals(describeDirectives(directives, refs), ['Sınavdan önceki gün o dersin yeni konusu planlanmaz.']);
  // Kural eklenmeden önce kaydedilmiş satırlar da okunur.
  assertEquals(readDirectives({ noNewTopics: true })?.noNewTopicBeforeExam, false);
});
