// Pure: what the three MAS pages show of goals, milestones, weeks and months.
// No React, no Supabase — the numbers are the shared domain's (mas-goals.ts),
// the same the Edge Functions use.
import type { IsoDate } from '@contracts/enums.contract';
import {
  addMonths,
  goalProgress,
  type GoalProgress,
  handleMonths,
  milestoneProgress,
  type MilestoneProgress,
  milestonesOverlapping,
  monthEndOf,
  monthStanding,
  type MonthStanding,
  monthStartOf,
  monthWeeks,
  numberSuffix,
  planHandles,
} from '@domain/mas-goals';
import type { Exam } from '@entities/exam';
import type { MasGoal, MasMilestone, MasProject, MasProjectStats, MasTask } from '@entities/mas';
import type { MilestoneOption } from '@features/mas-task-form';
import { addDays, formatMinutes } from '@shared/lib/date';

// ---------------------------------------------------------------------------
// Which months to read, and the handles the command box shares.
// ---------------------------------------------------------------------------

/** First and last month (first days) a page reads goals for: its own range, and the handle months. */
export function goalMonths(today: IsoDate, from: IsoDate = today, to: IsoDate = today): { from: IsoDate; to: IsoDate } {
  const [current, next] = handleMonths(today);
  const first = monthStartOf(from) < current ? monthStartOf(from) : current;
  const last = monthStartOf(to) > next ? monthStartOf(to) : next;
  return { from: first, to: last };
}

export interface PlanHandles {
  goal: ReadonlyMap<string, string>;
  milestone: ReadonlyMap<string, string>;
}

export function handlesOf(goals: readonly MasGoal[], today: IsoDate): PlanHandles {
  const handles = planHandles(
    goals,
    goals.flatMap((goal) => goal.milestones.map((week) => ({ ...week, goalId: goal.id }))),
    today,
  );
  return { goal: handles.goalHandle, milestone: handles.milestoneHandle };
}

/** Progress of every milestone, from the MAS tasks linked to it. */
export function progressByMilestone(goals: readonly MasGoal[], tasks: readonly MasTask[]): Map<string, MilestoneProgress> {
  const linked = tasks.filter((task) => task.milestoneId !== null);
  const out = new Map<string, MilestoneProgress>();
  for (const goal of goals) for (const week of goal.milestones) out.set(week.id, milestoneProgress(week, linked));
  return out;
}

const EMPTY_PROGRESS = (allocatedMinutes: number): MilestoneProgress => ({
  totalTasks: 0,
  doneTasks: 0,
  plannedMinutes: 0,
  doneMinutes: 0,
  allocatedMinutes,
  percent: 0,
});

/**
 * The weeks a task can serve, for the "Haftalık hedef (W…)" picker: those of
 * active goals not over yet, nearest first.
 */
export function milestoneOptions(goals: readonly MasGoal[], today: IsoDate, handles: PlanHandles): MilestoneOption[] {
  return goals
    .filter((goal) => goal.status === 'active')
    .flatMap((goal) =>
      goal.milestones
        .filter((week) => week.weekEnd >= today && week.status !== 'completed' && week.allocatedMinutes > 0)
        .map((week) => ({
          id: week.id,
          handle: handles.milestone.get(week.id) ?? null,
          title: week.title,
          goalId: goal.id,
          goalTitle: goal.title,
          goalHandle: handles.goal.get(goal.id) ?? null,
          projectId: goal.projectId,
          weekNumber: week.weekNumber,
          weekStart: week.weekStart,
          weekEnd: week.weekEnd,
        })),
    )
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart) || (a.handle ?? '').localeCompare(b.handle ?? '', 'tr', { numeric: true }));
}

// ---------------------------------------------------------------------------
// Günlük: "Bu haftanın odak şeridi"
// ---------------------------------------------------------------------------

export interface MilestoneRow {
  milestone: MasMilestone;
  goal: MasGoal;
  handle: string | null;
  goalHandle: string | null;
  progress: MilestoneProgress;
}

/** The milestones of active goals whose week holds `from`…`to`, earliest first. */
export function milestoneRows(
  goals: readonly MasGoal[],
  progress: ReadonlyMap<string, MilestoneProgress>,
  handles: PlanHandles,
  from: IsoDate,
  to: IsoDate,
): MilestoneRow[] {
  const rows: MilestoneRow[] = [];
  for (const goal of goals) {
    if (goal.status !== 'active') continue;
    for (const milestone of milestonesOverlapping(goal.milestones, from, to)) {
      rows.push({
        milestone,
        goal,
        handle: handles.milestone.get(milestone.id) ?? null,
        goalHandle: handles.goal.get(goal.id) ?? null,
        progress: progress.get(milestone.id) ?? EMPTY_PROGRESS(milestone.allocatedMinutes),
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.milestone.weekStart.localeCompare(b.milestone.weekStart) || (a.handle ?? '').localeCompare(b.handle ?? '', 'tr', { numeric: true }),
  );
}

// ---------------------------------------------------------------------------
// Haftalık: the seven days, the sentence, the board.
// ---------------------------------------------------------------------------

// The days' loads are shared with a project's pool ("Gün seç"): features/mas-week-load.
export { freeDaysOf, weekLoads, type WeekDayLoad } from '@features/mas-week-load';

export interface WeekSummary {
  total: number;
  done: number;
  deepDoneMinutes: number;
  /** Weighted by the weeks' minutes; null when no milestone falls in the week. */
  milestonePercent: number | null;
  sentence: string;
}

/**
 * "Bu hafta 6 MAS görevinden 4'ü bitti (3 sa 15 dk derin iş). Haftalık
 * kilometre taşlarında %65 seviyesindesin." — the week in numbers only.
 */
export function weekSummary(tasks: readonly MasTask[], rows: readonly MilestoneRow[], weekStart: IsoDate): WeekSummary {
  const weekEnd = addDays(weekStart, 6);
  const inWeek = tasks.filter((task) => task.scheduledDate !== null && task.scheduledDate >= weekStart && task.scheduledDate <= weekEnd && task.status !== 'skipped');
  const done = inWeek.filter((task) => task.status === 'done');
  const deepDoneMinutes = done.filter((task) => task.consumesCapacity).reduce((sum, task) => sum + task.estimatedMinutes, 0);

  const weighted = rows.filter((row) => row.milestone.allocatedMinutes > 0);
  const weight = weighted.reduce((sum, row) => sum + row.milestone.allocatedMinutes, 0);
  const milestonePercent = weight === 0 ? null : Math.round(weighted.reduce((sum, row) => sum + row.progress.percent * row.milestone.allocatedMinutes, 0) / weight);

  let first: string;
  if (inWeek.length === 0) first = 'Bu hafta için henüz MAS görevi yok.';
  else if (done.length === 0) first = `Bu hafta ${inWeek.length} MAS görevi var; henüz biri bitmedi.`;
  else {
    const deep = deepDoneMinutes > 0 ? ` (${formatMinutes(deepDoneMinutes)} derin iş)` : '';
    first =
      done.length === inWeek.length
        ? `Bu haftanın ${inWeek.length} MAS görevinin hepsi bitti${deep}.`
        : `Bu hafta ${inWeek.length} MAS görevinden ${done.length}${numberSuffix(done.length, 'possessive')} bitti${deep}.`;
  }
  const second =
    milestonePercent === null ? 'Bu haftaya düşen bir kilometre taşı yok.' : `Haftalık kilometre taşlarında %${milestonePercent} seviyesindesin.`;
  return { total: inWeek.length, done: done.length, deepDoneMinutes, milestonePercent, sentence: `${first} ${second}` };
}

export interface WeekBoardDay {
  date: IsoDate;
  tasks: MasTask[];
}

/**
 * The week's tasks day by day (finished and skipped ones too), and the open
 * tasks with no day that belong to the week: everyday jobs, and work for one
 * of the week's milestones. A project's own pool (its undated tasks) stays on
 * the project's page, so it never crowds the cockpit.
 */
export function weekBoard(
  tasks: readonly MasTask[],
  weekStart: IsoDate,
  weekMilestones: ReadonlySet<string> = new Set(),
): { days: WeekBoardDay[]; pool: MasTask[] } {
  const order = (a: MasTask, b: MasTask) =>
    Number(a.status !== 'todo') - Number(b.status !== 'todo') || a.createdAt.localeCompare(b.createdAt);
  const days: WeekBoardDay[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const date = addDays(weekStart, offset);
    days.push({ date, tasks: tasks.filter((task) => task.scheduledDate === date).sort(order) });
  }
  const inWeek = (task: MasTask) => task.projectId === null || (task.milestoneId !== null && weekMilestones.has(task.milestoneId));
  return { days, pool: tasks.filter((task) => task.scheduledDate === null && task.status === 'todo' && inWeek(task)).sort(order) };
}

/** Open tasks from tomorrow to Sunday: "Bu haftanın diğer N görevi". */
export function laterThisWeek(tasks: readonly MasTask[], today: IsoDate, weekStart: IsoDate): number {
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(weekStart, 6);
  return tasks.filter((task) => task.status === 'todo' && task.scheduledDate !== null && task.scheduledDate >= tomorrow && task.scheduledDate <= weekEnd).length;
}

// ---------------------------------------------------------------------------
// Aylık: the month at a glance, the goals and their four weeks, the projects.
// ---------------------------------------------------------------------------

export interface GoalCard {
  goal: MasGoal;
  handle: string | null;
  project: MasProject | null;
  progress: GoalProgress;
  weeks: { milestone: MasMilestone; handle: string | null; progress: MilestoneProgress }[];
}

export function goalCards(
  goals: readonly MasGoal[],
  progress: ReadonlyMap<string, MilestoneProgress>,
  handles: PlanHandles,
  projects: ReadonlyMap<string, MasProject>,
  today: IsoDate,
): GoalCard[] {
  return goals.map((goal) => {
    const weeks = goal.milestones.map((milestone) => ({
      milestone,
      handle: handles.milestone.get(milestone.id) ?? null,
      progress: progress.get(milestone.id) ?? EMPTY_PROGRESS(milestone.allocatedMinutes),
    }));
    return {
      goal,
      handle: handles.goal.get(goal.id) ?? null,
      project: goal.projectId ? (projects.get(goal.projectId) ?? null) : null,
      progress: goalProgress(
        goal,
        weeks.map((week) => ({ ...week.milestone, progress: week.progress })),
        today,
      ),
      weeks,
    };
  });
}

export interface MonthOverview {
  standing: MonthStanding;
  /** Finished MAS deep work in the month. */
  deepMinutes: number;
  /** MAS tasks finished in the month. */
  doneTasks: number;
  activeProjects: number;
  /** The month's exams, by the week of the month they fall in. */
  examWeeks: { weekNumber: number; weekStart: IsoDate; weekEnd: IsoDate; exams: string[] }[];
  goalCount: number;
}

/** Finished on the student's own calendar day. */
const finishedOn = (task: MasTask, localDate: (timestamp: string) => IsoDate): IsoDate | null =>
  task.status === 'done' && task.completedAt ? localDate(task.completedAt) : null;

export function monthOverview({
  monthDate,
  today,
  cards,
  tasks,
  projects,
  exams,
  localDate,
}: {
  monthDate: IsoDate;
  today: IsoDate;
  cards: readonly GoalCard[];
  tasks: readonly MasTask[];
  projects: readonly MasProject[];
  exams: readonly Exam[];
  localDate: (timestamp: string) => IsoDate;
}): MonthOverview {
  const start = monthStartOf(monthDate);
  const end = monthEndOf(monthDate);
  const doneInMonth = tasks.filter((task) => {
    const day = finishedOn(task, localDate);
    return day !== null && day >= start && day <= end;
  });
  return {
    standing: monthStanding(
      start,
      cards.map((card) => ({ status: card.goal.status, progress: card.progress })),
      today,
    ),
    deepMinutes: doneInMonth.filter((task) => task.consumesCapacity).reduce((sum, task) => sum + task.estimatedMinutes, 0),
    doneTasks: doneInMonth.length,
    activeProjects: projects.filter((project) => project.status === 'active').length,
    examWeeks: monthWeeks(start)
      .map((week) => ({
        weekNumber: week.weekNumber,
        weekStart: week.weekStart,
        weekEnd: week.weekEnd,
        exams: exams
          .filter((exam) => exam.examDate >= week.weekStart && exam.examDate <= week.weekEnd)
          .map((exam) => `${exam.course.code ?? exam.course.name} — ${exam.title}`),
      }))
      .filter((week) => week.exams.length > 0),
    goalCount: cards.filter((card) => card.goal.status !== 'archived').length,
  };
}

/** ◀ / ▶ between months, from a "YYYY-MM" in the address. */
export function monthFromParam(param: string | null, today: IsoDate): IsoDate {
  return param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? `${param}-01` : monthStartOf(today);
}

export const shiftMonth = (monthDate: IsoDate, months: number): IsoDate => addMonths(monthDate, months);

/** A project the stats view has not counted yet (just made): all zeros. */
export const emptyProjectStats = (projectId: string): MasProjectStats => ({
  projectId,
  openCount: 0,
  doneCount: 0,
  openMinutes: 0,
  doneMinutes: 0,
  goalCount: 0,
  measuredMinutes: 0,
  unmeasuredDoneMinutes: 0,
  poolCount: 0,
  pageCount: 0,
  lastWorkedAt: null,
});

export interface ProjectRow {
  project: MasProject;
  handle: string | null;
  stats: MasProjectStats;
  /** Monthly goals of the project (archived ones left out). */
  goalCount: number;
}

/** The side projects, active first, with their totals of all time. */
export function projectRows(projects: readonly MasProject[], stats: readonly MasProjectStats[], handles: ReadonlyMap<string, string>): ProjectRow[] {
  const byProject = new Map(stats.map((row) => [row.projectId, row]));
  const rank = { active: 0, paused: 1, completed: 2 } as const;
  return [...projects]
    .sort((a, b) => rank[a.status] - rank[b.status] || a.createdAt.localeCompare(b.createdAt))
    .map((project) => {
      const own = byProject.get(project.id) ?? emptyProjectStats(project.id);
      return { project, handle: handles.get(project.id) ?? null, stats: own, goalCount: own.goalCount };
    });
}

// P1… is the projects' own numbering (entities/mas), shared with the Projeler pages.
export { projectHandles } from '@entities/mas';
