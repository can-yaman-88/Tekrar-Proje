import type { MasGoal, MasMilestone, MasTask } from '@entities/mas';
import { describe, expect, it } from 'vitest';
import { carrySuggestion, goalOfMonth, pastGoals, projectMonthOf, sleepSuggestion, splitProjectTasks } from './projectMonth';

const week = (n: 1 | 2 | 3 | 4, start: string, end: string, over: Partial<MasMilestone> = {}): MasMilestone => ({
  id: `w${n}`,
  goalId: 'g-kasim',
  weekNumber: n,
  weekStart: start,
  weekEnd: end,
  title: `${n}. hafta`,
  focusNote: null,
  weightPercent: 25,
  allocatedMinutes: 180,
  isExamWeek: false,
  examSummary: null,
  status: 'pending',
  ...over,
});

const goal = (id: string, monthDate: string, over: Partial<MasGoal> = {}): MasGoal => ({
  id,
  projectId: 'okuma',
  monthDate,
  title: 'İki kitap',
  description: null,
  targetTotalMinutes: 720,
  status: 'active',
  strategyNote: null,
  createdAt: '2026-10-01T00:00:00Z',
  milestones: [],
  ...over,
});

const task = (id: string, over: Partial<MasTask> = {}): MasTask => ({
  id,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  projectId: 'okuma',
  title: id,
  note: null,
  scheduledDate: null,
  dueDate: null,
  estimatedMinutes: 60,
  consumesCapacity: true,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  createdAt: '2026-11-01T00:00:00Z',
  ...over,
});

describe('projenin ayı', () => {
  const kasim = goal('g-kasim', '2026-11-01', {
    milestones: [
      week(1, '2026-11-01', '2026-11-08'),
      week(2, '2026-11-09', '2026-11-15'),
      week(3, '2026-11-16', '2026-11-22'),
      week(4, '2026-11-23', '2026-11-30'),
    ],
  });
  const goals = [kasim, goal('g-ekim', '2026-10-01'), goal('g-eylul', '2026-09-01', { status: 'archived' }), goal('baska', '2026-11-01', { projectId: 'spor' })];

  it('bu ayın hedefi, haftaların ilerlemesi ve bu haftanın kilometre taşı', () => {
    expect(goalOfMonth(goals, 'okuma', '2026-11-20')?.id).toBe('g-kasim');
    const month = projectMonthOf(kasim, [task('a', { milestoneId: 'w2', status: 'done', completedAt: '2026-11-10T10:00:00Z', estimatedMinutes: 90 })], '2026-11-12');
    expect(month.current?.milestone.id).toBe('w2');
    expect(month.current?.progress.percent).toBe(50);
    expect(month.progress.creditedMinutes).toBe(90);
  });

  it('ay devri: bu ayın hedefi yoksa geçen ayınki önerilir; arşivdeki geçmiş sayılmaz', () => {
    expect(carrySuggestion(goals, 'okuma', '2026-11-03')).toBeNull();
    expect(carrySuggestion(goals, 'okuma', '2026-12-02')?.id).toBe('g-kasim');
    expect(carrySuggestion(goals, 'spor', '2026-12-02')?.id).toBe('baska');
    expect(pastGoals(goals, 'okuma', '2026-11-15').map((one) => one.id)).toEqual(['g-ekim']);
  });

  it('uyku önerisi: önümüzdeki dört haftanın son sınavının ertesi günü', () => {
    const exams = [
      { date: '2026-11-19', label: 'ENG102 — AT 1' },
      { date: '2026-11-18', label: 'FIZ102 — Vize 1' },
      { date: '2027-01-10', label: 'Final' },
    ];
    expect(sleepSuggestion(exams, '2026-11-02')).toEqual({ until: '2026-11-20', note: 'FIZ102 — Vize 1 (18 Kas), ENG102 — AT 1 (19 Kas)' });
    expect(sleepSuggestion(exams, '2026-12-01')).toBeNull();
  });

  it('takvimdekiler ve havuz ayrı; sayfa seçilince yalnız onun işleri', () => {
    const tasks = [
      task('gunlu', { scheduledDate: '2026-11-04' }),
      task('havuz'),
      task('sayfa-havuz', { pageId: 'kitap-1' }),
      task('baska-proje', { projectId: 'spor' }),
      task('bitti', { status: 'done', completedAt: '2026-11-03T08:00:00Z' }),
    ];
    const split = splitProjectTasks(tasks, 'okuma');
    expect(split.dated.map((one) => one.id)).toEqual(['gunlu']);
    expect(split.pool.map((one) => one.id)).toEqual(['havuz', 'sayfa-havuz']);
    expect(split.recentDone.map((one) => one.id)).toEqual(['bitti']);
    expect(splitProjectTasks(tasks, 'okuma', 'kitap-1').pool.map((one) => one.id)).toEqual(['sayfa-havuz']);
  });
});
