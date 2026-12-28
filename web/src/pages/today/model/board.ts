// Pure: what the day's board shows and in what order. No React, no Supabase.
import type { IsoDate } from '@contracts/enums.contract';
import { academicBudget } from '@domain/capacity';
import type { StudyStyle } from '@domain/study-style';
import { planDeadlineWork, type DayBudget, type DeadlineTask } from '@domain/workload';
import {
  cardGroupsOf,
  isDeadlineWork,
  isOpen,
  isOverdue,
  priorityScore,
  toTaskCardModel,
  type DailyShare,
  type Task,
  type TaskCardModel,
  type TaskGroup,
  workMinutes,
} from '@entities/task';
import { addDays, formatMinutes, formatShortDate, isoWeekday } from '@shared/lib/date';

/** Work with no estimate and no question count still has to cost something. */
const DEFAULT_HOMEWORK_MINUTES = 45;
const DEFAULT_MINUTES_PER_QUESTION = 6;

/** Minutes really spent per task, from either clock. */
export function measuredByTask(sessions: readonly { taskId: string; minutes: number | null }[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const session of sessions) {
    if (session.minutes === null) continue;
    result.set(session.taskId, (result.get(session.taskId) ?? 0) + session.minutes);
  }
  return result;
}

function toDeadlineTask(task: Task, measured: number): DeadlineTask {
  const estimated =
    task.estimatedMinutes ??
    (task.targetCount === null ? DEFAULT_HOMEWORK_MINUTES : task.targetCount * DEFAULT_MINUTES_PER_QUESTION);
  const remainingCount = task.targetCount === null ? null : Math.max(0, task.targetCount - task.completedCount);
  const minutesPerUnit = task.targetCount === null || task.targetCount === 0 ? null : estimated / task.targetCount;

  // Countable work knows exactly how much is left; for the rest the stopwatch
  // is the only honest measure of progress.
  const remainingMinutes =
    remainingCount !== null && task.targetCount !== null
      ? Math.round((estimated * remainingCount) / task.targetCount)
      : Math.max(0, estimated - measured);

  return {
    id: task.id,
    dueDate: task.dueDate,
    startsOn: task.startsOn,
    remainingMinutes,
    remainingCount,
    minutesPerUnit,
    // Days the student pinned themselves win over the automatic share.
    fixedByDate: task.dayAllocations ?? undefined,
  };
}

export interface Workload {
  /** Today's slice of each piece of homework, keyed by task id. */
  shares: Map<string, DailyShare>;
  /** One sentence about the deadline that will not fit; null when everything fits. */
  pressureMessage: string | null;
}

/**
 * Splits homework over the days before its deadline, out of what each day has
 * free once the loop work already due that day is counted.
 */
export function buildWorkload({
  today,
  horizonEnd,
  board,
  scheduled,
  measuredMinutes,
  capacityByWeekday,
  reservedByDate = {},
}: {
  today: IsoDate;
  horizonEnd: IsoDate;
  board: readonly Task[];
  scheduled: readonly Task[];
  measuredMinutes: ReadonlyMap<string, number>;
  capacityByWeekday: Readonly<Record<number, number>>;
  /** MAS deep work per day: it comes off the day's study budget. */
  reservedByDate?: Readonly<Record<IsoDate, number>>;
}): Workload {
  // A task with steps is a container: the steps carry the work, so they are
  // what gets split across the days, not their parent.
  const parentIds = new Set(board.flatMap((task) => (task.parentTaskId === null ? [] : [task.parentTaskId])));
  const deadlineWork = board.filter((task) => isDeadlineWork(task, today) && !parentIds.has(task.id));
  if (deadlineWork.length === 0) return { shares: new Map(), pressureMessage: null };

  const days: DayBudget[] = [];
  for (let date = today; date <= horizonEnd; date = addDays(date, 1)) {
    // Loop work already booked for that day; homework is what is being placed.
    const committed = workMinutes(
      scheduled.filter((task) => task.dueDate === date && !isDeadlineWork(task, today) && isOpen(task)),
    );
    days.push({
      date,
      capacityMinutes: academicBudget(capacityByWeekday[isoWeekday(date)] ?? 0, reservedByDate[date] ?? 0),
      committedMinutes: committed,
    });
  }

  const plan = planDeadlineWork({
    today,
    days,
    tasks: deadlineWork.map((task) => toDeadlineTask(task, measuredMinutes.get(task.id) ?? 0)),
  });

  const shares = new Map<string, DailyShare>();
  for (const share of plan.shares) {
    if (share.date === today) shares.set(share.taskId, { minutes: share.minutes, count: share.count });
  }
  return { shares, pressureMessage: pressureMessage(plan.pressure, board) };
}

/** One sentence about the deadline that will not fit, worst one first. */
export function pressureMessage(
  pressure: readonly { taskId: string; dueDate: IsoDate; remainingMinutes: number; freeMinutes: number; shortfallMinutes: number }[],
  tasks: readonly Pick<Task, 'id' | 'title'>[],
): string | null {
  const worst = [...pressure].sort((a, b) => b.shortfallMinutes - a.shortfallMinutes)[0];
  if (!worst) return null;
  const title = tasks.find((task) => task.id === worst.taskId)?.title ?? 'Ödev';
  const others = pressure.length > 1 ? ` (+${pressure.length - 1} teslim daha sıkışık)` : '';
  return (
    `${formatShortDate(worst.dueDate)} teslimli "${title}" için ${formatMinutes(worst.remainingMinutes)} iş var; ` +
    `o güne kadar boş kapasiten ${formatMinutes(worst.freeMinutes)}. ` +
    `${formatMinutes(worst.shortfallMinutes)} açık${others}.`
  );
}

const stepsByParentOf = (tasks: readonly Task[]): Map<string, Task[]> => {
  const map = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.parentTaskId === null) continue;
    map.set(task.parentTaskId, [...(map.get(task.parentTaskId) ?? []), task]);
  }
  return map;
};

/**
 * The cards on today's board. Homework with no share today is work for
 * another day; a step is shown inside its parent rather than beside it.
 *
 * A container is the exception to the first rule: its steps carry the work, so
 * the split never gives the container a share of its own — it earns its place
 * through a step that has one (or is due).
 */
export function boardTasksOf(tasks: readonly Task[], today: IsoDate, shares: ReadonlyMap<string, DailyShare>): Task[] {
  const visibleIds = new Set(tasks.map((task) => task.id));
  const stepsByParent = stepsByParentOf(tasks);
  const earnsItsPlace = (task: Task): boolean => {
    const steps = stepsByParent.get(task.id);
    if (steps !== undefined) return steps.some((step) => shares.has(step.id) || step.dueDate <= today);
    return !isDeadlineWork(task, today) || shares.has(task.id);
  };
  return tasks.filter(
    (task) => (task.parentTaskId === null || !visibleIds.has(task.parentTaskId)) && earnsItsPlace(task),
  );
}

/**
 * The cards a label chip leaves on the board, each with the steps it carries.
 *
 * A step rides inside its card, so it goes when the chip hides that card.
 * Passing every step along made the steps of a hidden card stand alone: under
 * "Ödev", a learning card's concept and Feynman pages turned up as cards of
 * their own. A step with no card on the board is already one of `cards`.
 */
export function withTheirSteps(cards: readonly Task[], tasks: readonly Task[]): Task[] {
  const shown = new Set(cards.map((task) => task.id));
  return [...cards, ...tasks.filter((task) => task.parentTaskId !== null && shown.has(task.parentTaskId))];
}

/** Every label a card answers to: its own and each of its steps'. */
export function groupsResolver(tasks: readonly Task[]): (card: Task) => Set<TaskGroup> {
  const stepsByParent = stepsByParentOf(tasks);
  return (card) => cardGroupsOf(card, stepsByParent.get(card.id) ?? []);
}

/** How many cards each chip finds: one card, once per label it carries. */
export function countGroups(cards: readonly Task[], groupsOf: (card: Task) => Set<TaskGroup>): Record<TaskGroup, number> {
  const counts: Record<TaskGroup, number> = { concepts: 0, quiz: 0, feynman: 0, homework: 0 };
  for (const card of cards) for (const group of groupsOf(card)) counts[group]++;
  return counts;
}

export interface TaskSection {
  key: 'overdue' | 'today' | 'done';
  data: TaskCardModel[];
}

export interface BoardSummary {
  sections: TaskSection[];
  done: number;
  total: number;
  overdue: number;
}

/** Groups and orders the day's cards; steps ride inside their parent's card. */
export function buildSections(
  all: readonly Task[],
  today: IsoDate,
  nextExamDays: ReadonlyMap<string, number>,
  shares: ReadonlyMap<string, DailyShare> = new Map(),
  studyStyle?: StudyStyle,
): BoardSummary {
  const score = (task: Task) => priorityScore(task, today, nextExamDays.get(task.course.id) ?? null);
  const byPriority = (a: Task, b: Task) => score(b) - score(a);

  // A step whose parent is out of view keeps its own card, which is better than vanishing.
  const ids = new Set(all.map((task) => task.id));
  const byParent = new Map<string, Task[]>();
  for (const task of all) {
    if (task.parentTaskId === null || !ids.has(task.parentTaskId)) continue;
    byParent.set(task.parentTaskId, [...(byParent.get(task.parentTaskId) ?? []), task]);
  }
  const cards = all.filter((task) => task.parentTaskId === null || !ids.has(task.parentTaskId));

  const overdue = cards.filter((task) => isOverdue(task, today)).sort(byPriority);
  const open = cards.filter((task) => !isOverdue(task, today) && isOpen(task)).sort(byPriority);
  const closed = cards.filter((task) => task.status === 'completed' || task.status === 'failed');

  const sections: TaskSection[] = [
    { key: 'overdue' as const, data: overdue },
    { key: 'today' as const, data: open },
    { key: 'done' as const, data: closed },
  ]
    .filter((section) => section.data.length > 0)
    .map((section) => ({
      ...section,
      data: section.data.map((task) => toTaskCardModel(task, today, shares.get(task.id), byParent.get(task.id) ?? [], studyStyle)),
    }));

  const todayCards = cards.filter((task) => task.dueDate === today);
  return {
    sections,
    done: todayCards.filter((task) => task.status === 'completed').length,
    total: todayCards.length,
    overdue: overdue.length,
  };
}

/**
 * What today can still take: the day's budget, less the open work due by
 * today and today's homework slices. Negative when the day is overbooked.
 */
export function freeTodayMinutes({
  today,
  tasks,
  shares,
  capacityByWeekday,
  reservedByDate = {},
}: {
  today: IsoDate;
  tasks: readonly Task[];
  shares: ReadonlyMap<string, DailyShare>;
  capacityByWeekday: Readonly<Record<number, number>>;
  /** MAS deep work per day: it comes off the day's study budget. */
  reservedByDate?: Readonly<Record<IsoDate, number>>;
}): { budget: number; booked: number; free: number } {
  const loop = workMinutes(tasks.filter((task) => task.dueDate <= today && isOpen(task) && !isDeadlineWork(task, today)));
  const homework = [...shares.values()].reduce((total, share) => total + share.minutes, 0);
  const budget = academicBudget(capacityByWeekday[isoWeekday(today)] ?? 0, reservedByDate[today] ?? 0);
  return { budget, booked: loop + homework, free: budget - loop - homework };
}
