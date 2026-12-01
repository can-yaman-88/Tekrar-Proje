import type { Exam } from '@entities/exam';
import type { MasGoal, MasMilestone, MasProject, MasTask } from '@entities/mas';
import { describe, expect, it } from 'vitest';
import {
  freeDaysOf,
  goalCards,
  goalMonths,
  handlesOf,
  laterThisWeek,
  milestoneOptions,
  milestoneRows,
  monthFromParam,
  monthOverview,
  progressByMilestone,
  projectHandles,
  projectRows,
  weekBoard,
  weekLoads,
  weekSummary,
} from './mas-plan';
import { weekFromParam } from './useMasWeekly';

const TODAY = '2026-11-11'; // Çarşamba
const WEEK = '2026-11-09';

const task = (id: string, over: Partial<MasTask> = {}): MasTask => ({
  id,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  projectId: 'p1',
  title: id,
  note: null,
  scheduledDate: TODAY,
  dueDate: null,
  estimatedMinutes: 60,
  consumesCapacity: true,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  createdAt: '2026-11-01T08:00:00Z',
  ...over,
});

const week = (goalId: string, weekNumber: 1 | 2 | 3 | 4, weekStart: string, weekEnd: string, over: Partial<MasMilestone> = {}): MasMilestone => ({
  id: `${goalId}-w${weekNumber}`,
  goalId,
  weekNumber,
  weekStart,
  weekEnd,
  title: `Hafta ${weekNumber}`,
  focusNote: null,
  weightPercent: 25,
  allocatedMinutes: 90,
  isExamWeek: false,
  examSummary: null,
  status: 'pending',
  ...over,
});

const goal = (id: string, over: Partial<MasGoal> = {}): MasGoal => ({
  id,
  projectId: 'p1',
  monthDate: '2026-11-01',
  title: `Hedef ${id}`,
  description: null,
  targetTotalMinutes: 360,
  status: 'active',
  strategyNote: null,
  createdAt: '2026-10-30T08:00:00Z',
  milestones: [
    week(id, 1, '2026-11-01', '2026-11-08'),
    week(id, 2, '2026-11-09', '2026-11-15', { allocatedMinutes: 120 }),
    week(id, 3, '2026-11-16', '2026-11-22', { isExamWeek: true, examSummary: 'FIZ102 — Vize 1', allocatedMinutes: 30 }),
    week(id, 4, '2026-11-23', '2026-11-30', { allocatedMinutes: 120 }),
  ],
  ...over,
});

const project = (id: string, over: Partial<MasProject> = {}): MasProject => ({
  id,
  anchorLast: null,
  anchorNext: null,
  anchorUpdatedAt: null,
  pausedUntil: null,
  title: `Proje ${id}`,
  status: 'active',
  color: null,
  createdAt: '2026-10-01T08:00:00Z',
  ...over,
});

const exam = (id: string, examDate: string): Exam =>
  ({ id, kind: 'midterm', title: 'Vize 1', examDate, startTime: null, course: { id: 'c1', name: 'Fizik', code: 'FIZ102', colorHex: null }, topicCount: 0 }) as Exam;

describe('MAS planı: hangi aylar, hangi tutamaçlar', () => {
  it('sayfanın aylarına bu ay ve gelecek ay hep eklenir (tutamaçlar için)', () => {
    expect(goalMonths(TODAY)).toEqual({ from: '2026-11-01', to: '2026-12-01' });
    expect(goalMonths(TODAY, '2026-09-28', '2026-10-04')).toEqual({ from: '2026-09-01', to: '2026-12-01' });
    expect(goalMonths(TODAY, '2027-02-01', '2027-02-01')).toEqual({ from: '2026-11-01', to: '2027-02-01' });
  });

  it('haftalık hedef seçicisi: aktif hedeflerin bitmemiş haftaları, W tutamaçlarıyla', () => {
    const goals = [goal('a'), goal('b', { status: 'archived' })];
    const handles = handlesOf(goals, TODAY);
    const options = milestoneOptions(goals, TODAY, handles);
    expect(options.map((option) => `${option.handle} ${option.id}`)).toEqual(['W2 a-w2', 'W3 a-w3', 'W4 a-w4']);
    expect(options[0]).toMatchObject({ goalHandle: 'M1', projectId: 'p1', weekNumber: 2 });
  });
});

describe('MAS · Günlük ve Haftalık', () => {
  it('bu haftanın kilometre taşları ilerlemeleriyle; odak şeridi bugünü içeren haftayı alır', () => {
    const goals = [goal('a')];
    const tasks = [
      task('t1', { milestoneId: 'a-w2', status: 'done', completedAt: '2026-11-10T10:00:00Z' }),
      task('t2', { milestoneId: 'a-w2' }),
      task('t3', { milestoneId: 'a-w2', status: 'skipped' }),
    ];
    const progress = progressByMilestone(goals, tasks);
    const rows = milestoneRows(goals, progress, handlesOf(goals, TODAY), TODAY, TODAY);
    expect(rows.map((row) => [row.handle, row.milestone.id, row.progress.percent, row.progress.totalTasks])).toEqual([['W2', 'a-w2', 50, 2]]);
  });

  it('haftanın cümlesi sayılarla konuşur', () => {
    const goals = [goal('a')];
    const tasks = [
      task('t1', { status: 'done', completedAt: '2026-11-10T10:00:00Z', milestoneId: 'a-w2', estimatedMinutes: 75 }),
      task('t2', { status: 'done', completedAt: '2026-11-10T10:00:00Z', consumesCapacity: false, estimatedMinutes: 15 }),
      task('t3', { status: 'done', completedAt: '2026-11-11T10:00:00Z', milestoneId: 'a-w2', estimatedMinutes: 30, scheduledDate: '2026-11-12' }),
      task('t4', { scheduledDate: '2026-11-13' }),
      task('t5', { scheduledDate: '2026-11-15' }),
      task('t6', { scheduledDate: '2026-11-14' }),
      task('atlandi', { status: 'skipped' }),
      task('gecen-hafta', { scheduledDate: '2026-11-06' }),
    ];
    const rows = milestoneRows(goals, progressByMilestone(goals, tasks), handlesOf(goals, TODAY), WEEK, '2026-11-15');
    const summary = weekSummary(tasks, rows, WEEK);
    // 105 of 120 minutes on W2 → 88%.
    expect(summary.sentence).toBe("Bu hafta 6 MAS görevinden 3'ü bitti (1 sa 45 dk derin iş). Haftalık kilometre taşlarında %88 seviyesindesin.");
    expect(weekSummary([], [], WEEK).sentence).toBe('Bu hafta için henüz MAS görevi yok. Bu haftaya düşen bir kilometre taşı yok.');
    expect(weekSummary([task('x')], [], WEEK).sentence).toBe('Bu hafta 1 MAS görevi var; henüz biri bitmedi. Bu haftaya düşen bir kilometre taşı yok.');
  });

  it('haftalık pano: günler pazartesiden pazara, günsüz açık işler havuzda; bugünden sonraki açık işler sayılır', () => {
    const tasks = [
      task('pzt', { scheduledDate: '2026-11-09' }),
      task('car-bitti', { status: 'done', completedAt: '2026-11-11T09:00:00Z', createdAt: '2026-11-01T07:00:00Z' }),
      task('car', { createdAt: '2026-11-02T08:00:00Z' }),
      task('havuz', { scheduledDate: null, projectId: null }),
      task('havuz-bitti', { scheduledDate: null, projectId: null, status: 'done', completedAt: '2026-11-02T09:00:00Z' }),
      task('proje-havuzu', { scheduledDate: null }),
      task('hafta-hedefi', { scheduledDate: null, milestoneId: 'w-bu-hafta' }),
      task('baska-hafta', { scheduledDate: null, milestoneId: 'w-baska' }),
      task('cuma', { scheduledDate: '2026-11-13' }),
      task('gelecek-hafta', { scheduledDate: '2026-11-17' }),
    ];
    const board = weekBoard(tasks, WEEK, new Set(['w-bu-hafta']));
    expect(board.days.map((day) => day.date)).toEqual([
      '2026-11-09',
      '2026-11-10',
      '2026-11-11',
      '2026-11-12',
      '2026-11-13',
      '2026-11-14',
      '2026-11-15',
    ]);
    expect(board.days[2]!.tasks.map((one) => one.id)).toEqual(['car', 'car-bitti']);
    // A project's own pool stays on its page; an everyday job and this week's milestone work show here.
    expect(board.pool.map((one) => one.id)).toEqual(['havuz', 'hafta-hedefi']);
    expect(laterThisWeek(tasks, TODAY, WEEK)).toBe(1);
  });

  it('günlerin yükü: bütçe − akademik − MAS derin iş; sınav günü işaretli; dağıtıcıya haftanın günleri gider', () => {
    const loads = weekLoads({
      weekStart: WEEK,
      budgetByWeekday: { 1: 120, 2: 120, 3: 120, 4: 120, 5: 120, 6: 240, 7: 240 },
      studyTasks: [],
      masTasks: [task('derin', { scheduledDate: '2026-11-12', estimatedMinutes: 90 })],
      exams: [exam('e1', '2026-11-13')],
    });
    expect(loads.map((day) => day.pulse.freeMinutes)).toEqual([120, 120, 120, 30, 120, 240, 240]);
    expect(loads[4]!.exams).toEqual(['FIZ102 — Vize 1']);
    expect(freeDaysOf(loads, { weekStart: '2026-11-12', weekEnd: '2026-11-13' })).toEqual([
      { date: '2026-11-12', freeMinutes: 30, hasExam: false },
      { date: '2026-11-13', freeMinutes: 120, hasExam: true },
    ]);
  });

  it('adresteki hafta pazartesiye, ay ayın birine yuvarlanır; bozuk değer bu haftayı/ayı açar', () => {
    expect(weekFromParam('2026-11-12', TODAY)).toBe('2026-11-09');
    expect(weekFromParam('çöp', TODAY)).toBe('2026-11-09');
    expect(weekFromParam(null, '2026-11-16')).toBe('2026-11-16');
    expect(monthFromParam('2027-01', TODAY)).toBe('2027-01-01');
    expect(monthFromParam('2027-13', TODAY)).toBe('2026-11-01');
  });
});

describe('MAS · Aylık', () => {
  it('ayın özeti: derin iş, biten görev, aktif proje, sınav haftaları; hüküm planla kıyaslanır', () => {
    const goals = [goal('a', { milestones: goal('a').milestones.map((one) => ({ ...one, weightPercent: one.weekNumber === 3 ? 10 : 30 })) })];
    const tasks = [
      task('t1', { status: 'done', completedAt: '2026-11-03T10:00:00Z', milestoneId: 'a-w1', estimatedMinutes: 90 }),
      task('rutin', { status: 'done', completedAt: '2026-11-04T10:00:00Z', consumesCapacity: false, estimatedMinutes: 20 }),
      task('ekim', { status: 'done', completedAt: '2026-10-30T10:00:00Z', estimatedMinutes: 300 }),
    ];
    const progress = progressByMilestone(goals, tasks);
    const projects = new Map([['p1', project('p1')]]);
    const cards = goalCards(goals, progress, handlesOf(goals, TODAY), projects, TODAY);
    expect(cards[0]!.handle).toBe('M1');
    expect(cards[0]!.progress).toEqual({ targetMinutes: 360, creditedMinutes: 90, percent: 25, expectedPercent: 39 });
    const overview = monthOverview({
      monthDate: '2026-11-01',
      today: TODAY,
      cards,
      tasks,
      projects: [project('p1'), project('p2', { status: 'paused' })],
      exams: [exam('e1', '2026-11-18'), exam('e2', '2026-12-02')],
      localDate: (timestamp) => timestamp.slice(0, 10),
    });
    expect(overview.deepMinutes).toBe(90);
    expect(overview.doneTasks).toBe(2);
    expect(overview.activeProjects).toBe(1);
    expect(overview.examWeeks).toEqual([{ weekNumber: 3, weekStart: '2026-11-16', weekEnd: '2026-11-22', exams: ['FIZ102 — Vize 1'] }]);
    // 25% done against 39% planned: behind; 50 minutes short, over the 20 days (3 weeks) left.
    expect(overview.standing).toMatchObject({ verdict: 'behind', elapsedPercent: 33, progressPercent: 25, expectedPercent: 39, weeklyExtraMinutes: 20 });
  });

  it('yan projeler: aktif olan önde, tutamaçlar komut kutusundaki gibi', () => {
    const projects = [project('bitti', { status: 'completed', createdAt: '2026-09-01T00:00:00Z' }), project('b', { createdAt: '2026-10-05T00:00:00Z' }), project('a')];
    const handles = projectHandles(projects);
    expect([...handles.entries()]).toEqual([
      ['a', 'P1'],
      ['b', 'P2'],
    ]);
    const rows = projectRows(projects, [{ projectId: 'a', openCount: 2, doneCount: 3, openMinutes: 60, doneMinutes: 240, goalCount: 1, measuredMinutes: 0, unmeasuredDoneMinutes: 240, poolCount: 0, pageCount: 0, lastWorkedAt: null }], handles);
    expect(rows.map((row) => [row.project.id, row.handle, row.stats.doneMinutes, row.goalCount])).toEqual([
      ['a', 'P1', 240, 1],
      ['b', 'P2', 0, 0],
      ['bitti', null, 0, 0],
    ]);
  });
});
