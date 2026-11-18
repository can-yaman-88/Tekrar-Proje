// Pure: a monthly goal's form, its four weeks as the plan RPC takes them, and
// the plan made here when the server cannot be reached.
import type { IsoDate } from '@contracts/enums.contract';
import {
  MAS_GOAL_DEFAULT_MINUTES,
  MAS_GOAL_MAX_MINUTES,
  MAS_GOAL_MIN_MINUTES,
  MAS_GOAL_TITLE_MAX,
  type MasBreakdownResponse,
  type MasPlannedWeek,
} from '@contracts/mas.contract';
import { type GoalExam, monthStartOf, nameWeeks, planMonthWeeks, rebalanceWeights, toPlannedWeek } from '@domain/mas-goals';
import type { MasGoal } from '@entities/mas';

export interface GoalForm {
  title: string;
  description: string;
  projectId: string | null;
  /** Hours as the student types them: "6", "7,5". */
  hours: string;
}

export const emptyGoalForm = (projectId: string | null = null): GoalForm => ({
  title: '',
  description: '',
  projectId,
  hours: String(MAS_GOAL_DEFAULT_MINUTES / 60),
});

/** "7,5" → 450; anything that is not a number of hours → null. */
export function hoursToMinutes(hours: string): number | null {
  const value = Number(hours.replace(',', '.').trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round((value * 60) / 5) * 5;
}

export function validateGoalForm(form: GoalForm): string | null {
  const title = form.title.trim();
  if (!title) return 'Hedefe bir ad ver.';
  if (!form.projectId) return 'Hedefi bir projeye bağla: aylık hedef, projenin o ayki adımıdır.';
  if (title.length > MAS_GOAL_TITLE_MAX) return `Ad en çok ${MAS_GOAL_TITLE_MAX} karakter olabilir.`;
  const minutes = hoursToMinutes(form.hours);
  if (minutes === null || minutes < MAS_GOAL_MIN_MINUTES) return 'Aylık süreyi saat olarak yaz (ör. 6 ya da 7,5).';
  if (minutes > MAS_GOAL_MAX_MINUTES) return `Bir ay için en çok ${MAS_GOAL_MAX_MINUTES / 60} saat.`;
  return null;
}

/** "4 haftaya böl" without the server: the same calendar and exam rule, the calendar's own words. */
export function localBreakdown(input: {
  monthDate: IsoDate;
  today: IsoDate;
  title: string;
  targetMinutes: number;
  exams: readonly GoalExam[];
}): MasBreakdownResponse {
  const weeks = planMonthWeeks({ monthDate: monthStartOf(input.monthDate), today: input.today, targetMinutes: input.targetMinutes, exams: input.exams });
  const named = nameWeeks(weeks, input.title, null);
  return { weeks: named.weeks.map(toPlannedWeek), strategyNote: named.strategyNote, source: 'deterministic' };
}

/**
 * The month cut again by the calendar alone — the weeks keep their names and
 * notes, their minutes follow the exams and the days the project sleeps
 * through ("Dondur"). Null when the goal has no weeks yet.
 */
export function reweighedWeeks(
  goal: MasGoal,
  input: { today: IsoDate; exams: readonly GoalExam[]; pausedUntil: IsoDate | null },
): MasPlannedWeek[] | null {
  if (goal.milestones.length !== 4) return null;
  const cut = planMonthWeeks({ monthDate: goal.monthDate, today: input.today, targetMinutes: goal.targetTotalMinutes, exams: input.exams, pausedUntil: input.pausedUntil });
  return cut.map((week) => {
    const old = goal.milestones.find((one) => one.weekNumber === week.weekNumber);
    return {
      weekNumber: week.weekNumber,
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      weightPercent: week.weightPercent,
      allocatedMinutes: week.allocatedMinutes,
      isExamWeek: week.isExamWeek,
      examSummary: week.examSummary,
      title: old?.title ?? `${week.weekNumber}. hafta`,
      focusNote: old?.focusNote ?? null,
    };
  });
}

/** "Aralık'ı planla": last month's goal as this month's form — the same words and hours. */
export function carriedForm(goal: Pick<MasGoal, 'title' | 'description' | 'projectId' | 'targetTotalMinutes'>): GoalForm {
  const hours = goal.targetTotalMinutes / 60;
  return {
    title: goal.title,
    description: goal.description ?? '',
    projectId: goal.projectId,
    hours: Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace('.', ','),
  };
}

/** A saved goal's weeks, as the plan RPC takes them back. */
export const plannedWeeksOf = (goal: MasGoal): MasPlannedWeek[] =>
  goal.milestones.map((week) => ({
    weekNumber: week.weekNumber,
    weekStart: week.weekStart,
    weekEnd: week.weekEnd,
    weightPercent: week.weightPercent,
    allocatedMinutes: week.allocatedMinutes,
    isExamWeek: week.isExamWeek,
    examSummary: week.examSummary,
    title: week.title,
    focusNote: week.focusNote,
  }));

/**
 * A week's minutes changed by hand: the goal's total becomes the four weeks'
 * sum and every share is drawn again from the minutes. Null when the change
 * would leave the goal with no minutes at all, or out of bounds.
 */
export function weeksWithMinutes(goal: MasGoal, weekNumber: number, minutes: number): { weeks: MasPlannedWeek[]; total: number } | null {
  if (goal.milestones.length !== 4 || !Number.isFinite(minutes) || minutes < 0) return null;
  const weeks = plannedWeeksOf(goal).map((week) => (week.weekNumber === weekNumber ? { ...week, allocatedMinutes: Math.round(minutes) } : week));
  const { weights, total } = rebalanceWeights(weeks.map((week) => week.allocatedMinutes));
  if (total < MAS_GOAL_MIN_MINUTES || total > MAS_GOAL_MAX_MINUTES) return null;
  return { weeks: weeks.map((week, index) => ({ ...week, weightPercent: weights[index] ?? 0 })), total };
}
