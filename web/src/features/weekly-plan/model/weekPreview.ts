import type { IsoDate } from '@contracts/enums.contract';
import type { WeeklyPlanResponse } from '@contracts/weekly-plan.contract';
import { formatDayShort, formatMinutes, isoWeekday } from '@shared/lib/date';

export interface PreviewItem {
  key: string;
  title: string;
  courseLabel: string;
  minutesLabel: string | null;
  reason: string;
}

export interface PreviewDay {
  date: IsoDate;
  label: string;
  totalLabel: string;
  items: PreviewItem[];
}

export interface WeekPreviewView {
  days: PreviewDay[];
  /** "9 görev, 5 sa 20 dk" */
  summary: string;
  /** What applying takes off the board, in words; null when nothing goes. */
  replacedLabel: string | null;
  removed: string[];
  /** Work already in the week that the plan leaves alone; null when there is none. */
  keptLabel: string | null;
  notes: string[];
}

/** On a Sunday the week that is left is one evening: the plan people want is next week's. */
export const weekToPlan = (today: IsoDate): 'this' | 'next' => (isoWeekday(today) === 7 ? 'next' : 'this');

/** The planner's answer as the dialog reads it: day by day, only the days that hold work. */
export function buildWeekPreview(plan: WeeklyPlanResponse): WeekPreviewView {
  const byDay = new Map<IsoDate, WeeklyPlanResponse['tasks']>();
  for (const task of plan.tasks) byDay.set(task.dueDate, [...(byDay.get(task.dueDate) ?? []), task]);
  const minutesOf = (tasks: WeeklyPlanResponse['tasks']) => tasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);

  return {
    days: [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, tasks]) => ({
        date,
        label: formatDayShort(date),
        totalLabel: formatMinutes(minutesOf(tasks)),
        items: tasks.map((task, index) => ({
          key: `${date}:${index}`,
          title: task.title,
          courseLabel: task.courseLabel,
          minutesLabel: task.estimatedMinutes === null ? null : formatMinutes(task.estimatedMinutes),
          reason: task.reason,
        })),
      })),
    summary: `${plan.tasks.length} görev, ${formatMinutes(minutesOf(plan.tasks))}`,
    replacedLabel: plan.removed.length === 0 ? null : `Önceki plandan dokunmadığın ${plan.removed.length} görev kalkar.`,
    removed: plan.removed.map((task) => `${formatDayShort(task.dueDate)} · ${task.title}`),
    keptLabel: plan.kept === 0 ? null : `Haftada duran ${plan.kept} iş yerinde kalır; plan onlara göre kuruldu.`,
    notes: plan.notes,
  };
}
