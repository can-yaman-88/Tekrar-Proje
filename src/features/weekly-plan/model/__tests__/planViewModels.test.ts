import type { WeeklyPlanResponse } from '@contracts/weekly-plan.contract';
import type { PlanRun } from '../../data/plan-runs.repository';
import { buildPreview, buildRunCard, laterOverlapping, recentRequests } from '../planViewModels';

const response = (over: Partial<WeeklyPlanResponse> = {}): WeeklyPlanResponse => ({
  runId: '00000000-0000-4000-8000-000000000001',
  status: 'preview',
  mode: 'replace',
  weekStart: '2026-10-05',
  weekEnd: '2026-10-11',
  day: null,
  created: 3,
  replaced: 1,
  tasks: [
    {
      title: 'Konsept: Laplace',
      type: 'concept_note',
      step: 'concept_note',
      dueDate: '2026-10-07',
      courseLabel: 'MAT 201',
      topicTitle: 'Laplace',
      estimatedMinutes: 30,
      reason: 'Dersi işlendi, henüz başlanmadı. İsteğin: bu derse ağırlık.',
    },
    {
      title: 'Sınav: Gauss',
      type: 'quiz',
      step: 'quiz',
      dueDate: '2026-10-06',
      courseLabel: 'FIZ 101',
      topicTitle: 'Gauss',
      estimatedMinutes: 25,
      reason: 'Yarım kalan döngüsünü tamamlıyor.',
    },
    {
      title: 'Feynman: Laplace',
      type: 'feynman',
      step: 'feynman',
      dueDate: '2026-10-07',
      courseLabel: 'MAT 201',
      topicTitle: 'Laplace',
      estimatedMinutes: 25,
      reason: 'Dersi işlendi, henüz başlanmadı. İsteğin: bu derse ağırlık.',
    },
  ],
  removed: [{ title: 'Eski görev', dueDate: '2026-10-06', courseLabel: 'KIM 101' }],
  kept: 2,
  existing: [
    { title: 'Diferansiyel: 20 soru', dueDate: '2026-10-06', courseLabel: 'MATH 212' },
    { title: 'Fizik ödevi', dueDate: '2026-10-08', courseLabel: 'PHYS 102' },
  ],
  courseMinutes: [
    { courseLabel: 'MAT 201', minutes: 55 },
    { courseLabel: 'FIZ 101', minutes: 25 },
  ],
  interpretation: { lines: ['Ağırlık verilen: MAT 201.'], standing: [], warnings: [] },
  notes: [],
  capacityByWeekday: {},
  learnedWeekdays: [],
  ...over,
});

const run = (over: Partial<PlanRun> = {}): PlanRun => ({
  id: 'r1',
  weekStart: '2026-10-05',
  weekEnd: '2026-10-11',
  day: null,
  source: 'manual',
  mode: 'replace',
  status: 'applied',
  requestText: 'diferansiyele ağırlık ver',
  interpretation: { lines: ['Ağırlık verilen: MAT 201.'], standing: [], warnings: [] },
  summary: { tasks: 12, removed: [], kept: 0, courseMinutes: [], notes: [] },
  appliedAt: '2026-10-05T08:00:00Z',
  revertedAt: null,
  ...over,
});

describe('buildPreview', () => {
  it('görevleri güne göre, günleri tarih sırasıyla dizer', () => {
    const model = buildPreview(response());
    expect(model.days.map((day) => day.date)).toEqual(['2026-10-06', '2026-10-07']);
    expect(model.days[1]?.tasks.map((task) => task.title)).toEqual(['Konsept: Laplace', 'Feynman: Laplace']);
    expect(model.days[1]?.minutesLabel).toBe('55 dk');
  });

  it('özet, yazılacak ve kalkacak görevleri sayar; haftada kalanları listeler', () => {
    const model = buildPreview(response());
    expect(model.headline).toBe('3 görev yazılacak · 1 eski görev kalkacak');
    expect(model.existing.map((task) => task.title)).toEqual(['Diferansiyel: 20 soru', 'Fizik ödevi']);
  });

  it('üstüne ekleme modunda hiçbir şeyin kalkmadığı söylenir', () => {
    const model = buildPreview(response({ mode: 'add', removed: [], replaced: 0 }));
    expect(model.headline).toBe('3 görev eklenecek · mevcut görevlere dokunulmuyor');
  });

  it('ders payları toplam dakikaya oranlanır', () => {
    const model = buildPreview(response());
    expect(model.courseMinutes[0]?.share).toBeCloseTo(55 / 80);
  });

  it('yalnızca eski görevi kaldıran bir önizleme de uygulanabilir; boş olan uygulanamaz', () => {
    expect(buildPreview(response({ tasks: [], courseMinutes: [] })).canApply).toBe(true);
    expect(buildPreview(response({ tasks: [], removed: [], courseMinutes: [] })).canApply).toBe(false);
    expect(buildPreview(response({ status: 'empty', runId: null })).canApply).toBe(false);
  });
});

describe('geçmiş', () => {
  it('aynı günlere sonradan uygulanan plan, geri almada önce gider', () => {
    const first = run();
    const later = run({ id: 'r2', appliedAt: '2026-10-06T08:00:00Z', day: '2026-10-08' });
    const otherWeek = run({ id: 'r3', weekStart: '2026-10-12', weekEnd: '2026-10-18', appliedAt: '2026-10-07T08:00:00Z' });
    const undone = run({ id: 'r4', status: 'reverted', appliedAt: '2026-10-06T09:00:00Z' });
    expect(laterOverlapping(first, [first, later, otherWeek, undone]).map((r) => r.id)).toEqual(['r2']);
    expect(buildRunCard(first, [first, later, otherWeek, undone]).laterRuns).toBe(1);
  });

  it('üstüne eklenen plan geçmişte öyle anılır', () => {
    expect(buildRunCard(run({ mode: 'add' }), []).title).toContain('üstüne eklendi');
  });

  it('otomatik plan isteği olmadan da tanınır', () => {
    expect(buildRunCard(run({ source: 'auto', requestText: null }), []).request).toBe('Pazartesi otomatik planı');
  });

  it('son istekler tekrarsız ve en yeniden eskiye', () => {
    const runs = [
      run({ id: 'a', requestText: 'Hafif geçsin' }),
      run({ id: 'b', requestText: 'hafif geçsin' }),
      run({ id: 'c', requestText: null }),
      run({ id: 'd', requestText: 'kimyayı koyma' }),
    ];
    expect(recentRequests(runs)).toEqual(['Hafif geçsin', 'kimyayı koyma']);
  });
});
