import type { TaskCardModel } from '@entities/task';
import type { TaskSection } from './board';

export interface DayPlan {
  /** The one job to do now: the one whose clock runs, else the first in line. */
  next: TaskCardModel | null;
  rest: TaskCardModel[];
  done: TaskCardModel[];
}

const holds = (card: TaskCardModel, taskId: string): boolean =>
  card.id === taskId || card.subtasks.some((step) => step.id === taskId);

/** The day in one line: urgent work, then late, then today's, each in the board's own order. */
export function arrangeDay(sections: readonly TaskSection[], runningTaskId: string | null): DayPlan {
  const of = (key: TaskSection['key']) => sections.find((section) => section.key === key)?.data ?? [];
  const line = [...of('overdue'), ...of('today')];
  const open = [...line.filter((card) => card.isUrgent), ...line.filter((card) => !card.isUrgent)];
  const next = (runningTaskId === null ? undefined : open.find((card) => holds(card, runningTaskId))) ?? open[0] ?? null;
  return { next, rest: open.filter((card) => card !== next), done: of('done') };
}
