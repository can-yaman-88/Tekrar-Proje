import type { MasGoal } from '@entities/mas';
import { describe, expect, it } from 'vitest';
import { carriedForm, emptyGoalForm, hoursToMinutes, localBreakdown, plannedWeeksOf, reweighedWeeks, validateGoalForm, weeksWithMinutes } from './goal-plan';

const GOAL: MasGoal = {
  id: 'g1',
  projectId: null,
  monthDate: '2026-11-01',
  title: 'Siteyi yayına al',
  description: null,
  targetTotalMinutes: 360,
  status: 'active',
  strategyNote: null,
  createdAt: '2026-10-28T08:00:00Z',
  milestones: ([1, 2, 3, 4] as const).map((weekNumber) => ({
    id: `w${weekNumber}`,
    goalId: 'g1',
    weekNumber,
    weekStart: '2026-11-01',
    weekEnd: '2026-11-08',
    title: `Hafta ${weekNumber}`,
    focusNote: null,
    weightPercent: [31, 27, 11, 31][weekNumber - 1]!,
    allocatedMinutes: [110, 100, 40, 110][weekNumber - 1]!,
    isExamWeek: weekNumber === 3,
    examSummary: weekNumber === 3 ? 'FIZ102 — Vize 1' : null,
    status: 'pending' as const,
  })),
};

describe('aylık hedef formu', () => {
  it('saat virgüllü de yazılır, 5 dakikaya yuvarlanır', () => {
    expect(hoursToMinutes('6')).toBe(360);
    expect(hoursToMinutes('7,5')).toBe(450);
    expect(hoursToMinutes(' 1.33 ')).toBe(80);
    expect(hoursToMinutes('sıfır')).toBeNull();
    expect(hoursToMinutes('0')).toBeNull();
  });

  it('ad ve makul bir süre zorunlu', () => {
    expect(validateGoalForm({ ...emptyGoalForm('p1'), title: ' ' })).toBe('Hedefe bir ad ver.');
    expect(validateGoalForm({ ...emptyGoalForm(), title: 'Site' })).toMatch(/projeye bağla/);
    expect(validateGoalForm({ ...emptyGoalForm('p1'), title: 'x', hours: 'a' })).toMatch(/saat/);
    expect(validateGoalForm({ ...emptyGoalForm('p1'), title: 'x', hours: '500' })).toMatch(/en çok 200 saat/);
    expect(validateGoalForm({ ...emptyGoalForm('p1'), title: 'Site' })).toBeNull();
  });
});

describe('dört hafta', () => {
  it('sunucuya ulaşılamazsa aynı takvim kuralı burada çalışır', () => {
    const plan = localBreakdown({
      monthDate: '2026-11-17',
      today: '2026-10-28',
      title: 'Siteyi yayına al',
      targetMinutes: 360,
      exams: [{ date: '2026-11-18', label: 'FIZ102 — Vize 1' }],
    });
    expect(plan.source).toBe('deterministic');
    expect(plan.weeks.map((week) => week.weightPercent)).toEqual([31, 27, 11, 31]);
    expect(plan.weeks.map((week) => week.weekStart)).toEqual(['2026-11-01', '2026-11-09', '2026-11-16', '2026-11-23']);
    expect(plan.weeks[2]!.title).toBe('Hafif tempo: Siteyi yayına al');
  });

  it('bir haftanın dakikası değişince toplam ve paylar yeniden hesaplanır', () => {
    const next = weeksWithMinutes(GOAL, 3, 100);
    expect(next?.total).toBe(420);
    expect(next?.weeks.map((week) => [week.allocatedMinutes, week.weightPercent])).toEqual([
      [110, 26],
      [100, 24],
      [100, 24],
      [110, 26],
    ]);
    expect(next?.weeks.reduce((sum, week) => sum + week.weightPercent, 0)).toBe(100);
    expect(weeksWithMinutes({ ...GOAL, milestones: GOAL.milestones.slice(0, 3) }, 1, 50)).toBeNull();
    expect(weeksWithMinutes(GOAL, 1, -5)).toBeNull();
    expect(plannedWeeksOf(GOAL)[2]).toMatchObject({ weekNumber: 3, isExamWeek: true, examSummary: 'FIZ102 — Vize 1' });
  });
});

describe('proje ve ay', () => {
  it('dondurulan projenin ayı yeniden tartılır: haftalar adını korur, uykudaki hafta pay almaz', () => {
    const planned = localBreakdown({ monthDate: '2026-11-01', today: '2026-10-28', title: 'Okuma', targetMinutes: 600, exams: [] });
    const goal: MasGoal = {
      ...GOAL,
      monthDate: '2026-11-01',
      targetTotalMinutes: 600,
      milestones: planned.weeks.map((week, index) => ({
        id: `w${index + 1}`,
        goalId: GOAL.id,
        weekNumber: week.weekNumber as 1 | 2 | 3 | 4,
        weekStart: week.weekStart,
        weekEnd: week.weekEnd,
        title: `Hafta ${index + 1} adı`,
        focusNote: null,
        weightPercent: week.weightPercent,
        allocatedMinutes: week.allocatedMinutes,
        isExamWeek: false,
        examSummary: null,
        status: 'pending',
      })),
    };
    const weeks = reweighedWeeks(goal, { today: '2026-11-02', exams: [], pausedUntil: '2026-11-15' })!;
    expect(weeks.map((week) => week.title)).toEqual(['Hafta 1 adı', 'Hafta 2 adı', 'Hafta 3 adı', 'Hafta 4 adı']);
    expect(weeks.map((week) => week.allocatedMinutes > 0)).toEqual([false, false, true, true]);
    expect(weeks.reduce((sum, week) => sum + week.allocatedMinutes, 0)).toBe(600);
    expect(weeks.reduce((sum, week) => sum + week.weightPercent, 0)).toBe(100);
    expect(reweighedWeeks({ ...goal, milestones: [] }, { today: '2026-11-02', exams: [], pausedUntil: null })).toBeNull();
  });

  it('ay devri: geçen ayın hedefi bu ayın formu olur', () => {
    expect(carriedForm({ title: 'İki kitap', description: null, projectId: 'p1', targetTotalMinutes: 720 })).toEqual({
      title: 'İki kitap',
      description: '',
      projectId: 'p1',
      hours: '12',
    });
    expect(carriedForm({ title: 'x', description: 'd', projectId: 'p1', targetTotalMinutes: 450 }).hours).toBe('7,5');
  });
});
