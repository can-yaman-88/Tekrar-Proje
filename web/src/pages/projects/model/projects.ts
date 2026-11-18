// Pure: the Projeler page's cards — each project's anchor, this month's goal
// and week, and the time it took — grouped as active, frozen and finished.
import type { IsoDate } from '@contracts/enums.contract';
import {
  effortBetween,
  lastWorkedLabel,
  totalEffort,
  type MasGoal,
  type MasProject,
  type MasProjectStats,
  type MasTask,
  type MasWorkSession,
} from '@entities/mas';
import { carrySuggestion, goalOfMonth, projectMonthOf, type ProjectMonth } from '@features/mas-project-room';
import { addDays, weekStartOf } from '@shared/lib/date';

export interface ProjectCard {
  project: MasProject;
  handle: string | null;
  stats: MasProjectStats;
  month: ProjectMonth | null;
  /** Last month's goal, when this month has none: "Aralık'ı planla". */
  carry: MasGoal | null;
  weekMinutes: number;
  totalMinutes: number;
  /** "5 gün önce" */
  lastWorked: string | null;
  /** Frozen and its day has come. */
  wakeDue: boolean;
}

export interface ProjectGroups {
  active: ProjectCard[];
  paused: ProjectCard[];
  completed: ProjectCard[];
}

const EMPTY = (projectId: string): MasProjectStats => ({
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

export function projectCards({
  projects,
  stats,
  goals,
  tasks,
  sessions,
  handles,
  today,
  localDate,
}: {
  projects: readonly MasProject[];
  stats: readonly MasProjectStats[];
  goals: readonly MasGoal[];
  tasks: readonly MasTask[];
  sessions: readonly MasWorkSession[];
  handles: ReadonlyMap<string, string>;
  today: IsoDate;
  localDate: (timestamp: string) => IsoDate;
}): ProjectGroups {
  const byProject = new Map(stats.map((row) => [row.projectId, row]));
  const weekStart = weekStartOf(today);
  const cards = projects.map((project): ProjectCard => {
    const own = byProject.get(project.id) ?? EMPTY(project.id);
    const goal = goalOfMonth(goals, project.id, today);
    return {
      project,
      handle: handles.get(project.id) ?? null,
      stats: own,
      month: goal ? projectMonthOf(goal, tasks, today) : null,
      carry: project.status === 'completed' ? null : carrySuggestion(goals, project.id, today),
      weekMinutes: effortBetween({ projectId: project.id, tasks, sessions, from: weekStart, to: addDays(weekStart, 6), localDate }).total,
      totalMinutes: totalEffort(own),
      lastWorked: lastWorkedLabel(own.lastWorkedAt, today, localDate),
      wakeDue: project.status === 'paused' && project.pausedUntil !== null && project.pausedUntil < today,
    };
  });
  // Most recently worked first; never worked, newest first.
  const order = (a: ProjectCard, b: ProjectCard) =>
    (b.stats.lastWorkedAt ?? '').localeCompare(a.stats.lastWorkedAt ?? '') || b.project.createdAt.localeCompare(a.project.createdAt);
  return {
    active: cards.filter((card) => card.project.status === 'active').sort(order),
    paused: cards.filter((card) => card.project.status === 'paused').sort((a, b) => Number(b.wakeDue) - Number(a.wakeDue) || order(a, b)),
    completed: cards.filter((card) => card.project.status === 'completed').sort(order),
  };
}
