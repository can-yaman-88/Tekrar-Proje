import { WeeklyPlanResponseSchema } from '@contracts/weekly-plan.contract';
import { describe, expect, it } from 'vitest';
import { buildWeekPreview, weekToPlan } from './weekPreview';

const task = (title: string, dueDate: string, estimatedMinutes: number | null) => ({
  title,
  type: 'concept_note' as const,
  step: 'concept_note' as const,
  dueDate,
  courseLabel: 'ME 201',
  topicTitle: 'Denge',
  estimatedMinutes,
  reason: 'Dersi işlendi, henüz başlanmadı.',
});

const plan = (over = {}) =>
  WeeklyPlanResponseSchema.parse({
    runId: '00000000-0000-4000-8000-000000000001',
    status: 'preview',
    weekStart: '2026-12-28',
    weekEnd: '2027-01-03',
    created: 3,
    replaced: 0,
    tasks: [task('Feynman', '2026-12-30', 25), task('Konsept', '2026-12-29', 30), task('Sınav', '2026-12-30', null)],
    notes: ['Ödevler için 60 dakika ayrıldı; plan kalan boşluğa kuruldu.'],
    capacityByWeekday: {},
    learnedWeekdays: [],
    ...over,
  });

describe('buildWeekPreview', () => {
  it('işleri günlere göre sıralar ve toplar', () => {
    const view = buildWeekPreview(plan());
    expect(view.days.map((day) => [day.date, day.totalLabel, day.items.map((item) => item.title)])).toEqual([
      ['2026-12-29', '30 dk', ['Konsept']],
      ['2026-12-30', '25 dk', ['Feynman', 'Sınav']],
    ]);
    expect(view.summary).toBe('3 görev, 55 dk');
    expect(view.replacedLabel).toBeNull();
    expect(view.keptLabel).toBeNull();
    expect(view.notes).toHaveLength(1);
  });

  it('kalkacak ve kalacak işleri söyler', () => {
    const view = buildWeekPreview(plan({ replaced: 1, kept: 2, removed: [{ title: 'Eski', dueDate: '2026-12-31', courseLabel: 'ME 201' }] }));
    expect(view.replacedLabel).toContain('1 görev kalkar');
    expect(view.removed).toEqual([expect.stringContaining('Eski')]);
    expect(view.keptLabel).toContain('2 iş');
  });
});

describe('weekToPlan', () => {
  it('pazar günü gelecek haftayı önerir', () => {
    expect(weekToPlan('2026-12-27')).toBe('next');
    expect(weekToPlan('2026-12-28')).toBe('this');
    expect(weekToPlan('2027-01-02')).toBe('this');
  });
});
