// Pure: a project's month — its goal, the four weeks and where it stands —
// and the small decisions around it: last month's goal to carry forward,
// the day to sleep until before exams, the days its pool can be pulled to.
import type { IsoDate } from '@contracts/enums.contract';
import {
  addMonths,
  goalProgress,
  type GoalProgress,
  milestoneProgress,
  type MilestoneProgress,
  monthStartOf,
} from '@domain/mas-goals';
import type { MasGoal, MasMilestone, MasTask } from '@entities/mas';
import { addDays, diffInDays, formatShortDate } from '@shared/lib/date';

export interface ProjectMonth {
  goal: MasGoal;
  progress: GoalProgress;
  weeks: { milestone: MasMilestone; progress: MilestoneProgress; isNow: boolean }[];
  /** This week's milestone, when the month holds today. */
  current: { milestone: MasMilestone; progress: MilestoneProgress } | null;
}

/** The project's live goal of a month (an archived one is not its goal any more). */
export function goalOfMonth(goals: readonly MasGoal[], projectId: string, monthDate: IsoDate): MasGoal | null {
  const month = monthStartOf(monthDate);
  return goals.find((goal) => goal.projectId === projectId && goal.monthDate === month && goal.status !== 'archived') ?? null;
}

/** A goal with its weeks' progress, from the MAS tasks linked to them. */
export function projectMonthOf(goal: MasGoal, tasks: readonly MasTask[], today: IsoDate): ProjectMonth {
  const linked = tasks.filter((task) => task.milestoneId !== null);
  const weeks = goal.milestones.map((milestone) => ({
    milestone,
    progress: milestoneProgress(milestone, linked),
    isNow: milestone.weekStart <= today && today <= milestone.weekEnd,
  }));
  const progress = goalProgress(
    goal,
    weeks.map((week) => ({ ...week.milestone, progress: week.progress })),
    today,
  );
  const now = weeks.find((week) => week.isNow) ?? null;
  return { goal, progress, weeks, current: now ? { milestone: now.milestone, progress: now.progress } : null };
}

/**
 * "Aralık'ı planla — aynısı mı?": last month's goal of the project, when
 * this month has none yet (an ongoing project — reading, training — goes on
 * month after month).
 */
export function carrySuggestion(goals: readonly MasGoal[], projectId: string, monthDate: IsoDate): MasGoal | null {
  if (goalOfMonth(goals, projectId, monthDate)) return null;
  return goalOfMonth(goals, projectId, addMonths(monthStartOf(monthDate), -1));
}

/** The project's goals before this month, newest first: the month strip's history. */
export function pastGoals(goals: readonly MasGoal[], projectId: string, monthDate: IsoDate): MasGoal[] {
  const month = monthStartOf(monthDate);
  return goals
    .filter((goal) => goal.projectId === projectId && goal.monthDate < month && goal.status !== 'archived')
    .sort((a, b) => b.monthDate.localeCompare(a.monthDate));
}

export interface SleepSuggestion {
  /** The day after the last exam ahead. */
  until: IsoDate;
  /** "FIZ102 — Vize 1 (18 Kas), ENG102 — AT 1 (19 Kas)" */
  note: string;
}

/**
 * Until when to freeze before exams: the day after the last exam of the
 * coming weeks (up to `horizonDays`). Null when no exam is near.
 */
export function sleepSuggestion(
  exams: readonly { date: IsoDate; label: string }[],
  today: IsoDate,
  horizonDays = 28,
): SleepSuggestion | null {
  const ahead = exams
    .filter((exam) => exam.date >= today && diffInDays(today, exam.date) <= horizonDays)
    .sort((a, b) => a.date.localeCompare(b.date));
  const last = ahead.at(-1);
  if (!last) return null;
  const shown = ahead.slice(0, 3).map((exam) => `${exam.label} (${formatShortDate(exam.date)})`);
  return { until: addDays(last.date, 1), note: ahead.length > 3 ? `${shown.join(', ')} ve ${ahead.length - 3} sınav daha` : shown.join(', ') };
}

/** The project's open tasks split as the room shows them: on a day (the cockpit's) and in the pool. */
export function splitProjectTasks(tasks: readonly MasTask[], projectId: string, pageId: string | null = null) {
  const mine = tasks.filter((task) => task.projectId === projectId && (pageId === null || task.pageId === pageId));
  const byDay = (a: MasTask, b: MasTask) =>
    (a.scheduledDate ?? '').localeCompare(b.scheduledDate ?? '') || a.createdAt.localeCompare(b.createdAt);
  return {
    dated: mine.filter((task) => task.status === 'todo' && task.scheduledDate !== null).sort(byDay),
    pool: mine.filter((task) => task.status === 'todo' && task.scheduledDate === null).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    /** Finished in the last week, newest first. */
    recentDone: mine
      .filter((task) => task.status === 'done' && task.completedAt !== null)
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
      .slice(0, 8),
  };
}
