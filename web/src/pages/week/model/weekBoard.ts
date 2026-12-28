// Pure: which task sits on which day of a week, in what order, and how full
// each day is. No React, no Supabase.
import type { IsoDate } from '@contracts/enums.contract';
import type { StudyStyle } from '@domain/study-style';
import { courseLabel } from '@entities/course';
import {
  cardGroupsOf,
  isMixedSet,
  toTaskCardModel,
  workMinutes,
  type Task,
  type TaskCardModel,
  type TaskGroup,
} from '@entities/task';
import { workDayOf } from '@domain/day-work';
import { addDays, formatMinutes, localDateOf } from '@shared/lib/date';

/** One task on a day: its card, plus what a single line needs. */
export interface WeekItem {
  card: TaskCardModel;
  /** "MATH 102" (the code, else the name). */
  course: string;
  topic: string;
  /** "Sınav", "Ödev", "Öğrenme"… */
  kind: string;
  /** The day's work on it (its same-day steps' when they carry it). */
  minutes: number;
}

export interface WeekDay {
  date: IsoDate;
  isToday: boolean;
  isPast: boolean;
  /** Estimated minutes of the day's work, finished or not. */
  minutes: number;
  doneMinutes: number;
  /** Open work first (urgent at the top), then what is finished. */
  items: WeekItem[];
  doneCount: number;
}

export interface WeekBoard {
  days: WeekDay[];
  counts: Record<TaskGroup, number>;
  done: number;
  total: number;
}

const orderOf = (item: WeekItem): number => (item.card.isDone ? 2 : item.card.isUrgent ? 0 : 1);

/** Loop work in the loop's own order; a topic's review after its loop. */
const LOOP_RANK: Partial<Record<Task['type'], number>> = {
  learning: 0,
  concept_note: 0,
  feynman: 1,
  quiz: 2,
  advanced_problems: 3,
  spaced_review: 4,
};

/**
 * Within a band (urgent / open / done): loop work first, by the topic's place
 * in the syllabus (week, then position) and then by loop step; mixed sets
 * after it, then everything else (homework, readings…). Ties keep the plan's
 * own order. Bug report H8: a day used to read in the order rows were created.
 */
export function compareCards(a: Task, b: Task): number {
  const kind = (task: Task) => (isMixedSet(task) ? 1 : LOOP_RANK[task.type] !== undefined && task.source !== 'homework' ? 0 : 2);
  const week = (task: Task) => task.topic.weekNumber ?? Number.MAX_SAFE_INTEGER;
  const position = (task: Task) => task.topic.position ?? Number.MAX_SAFE_INTEGER;
  return (
    kind(a) - kind(b) ||
    week(a) - week(b) ||
    position(a) - position(b) ||
    (LOOP_RANK[a.type] ?? 9) - (LOOP_RANK[b.type] ?? 9)
  );
}

/** The day a task shows on: its due date while open, the local day it was finished once done. */
export function boardDayOf(task: Pick<Task, 'id' | 'dueDate' | 'status' | 'completedAt' | 'parentTaskId'>): IsoDate {
  const facts = {
    id: task.id,
    dueDate: task.dueDate,
    status: task.status,
    completedAt: task.completedAt,
    estimatedMinutes: null,
    parentTaskId: task.parentTaskId,
  };
  return workDayOf(facts, localDateOf) ?? task.dueDate;
}

/**
 * A step is shown inside its parent's card, but only on the day they share: a
 * learning task whose two halves fell on different days is still one task, and
 * the calendar still has to show Monday's half on Monday.
 */
export function buildWeekBoard(
  tasks: readonly Task[],
  weekStart: IsoDate,
  today: IsoDate,
  filter: TaskGroup | 'all',
  studyStyle?: StudyStyle,
): WeekBoard {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  // Open work sits on its due date, finished work on the day it was finished
  // (@domain/day-work): one rule with get_state, the planner and the telemetry.
  const boardDay = new Map(tasks.map((task) => [task.id, boardDayOf(task)]));
  const dayOfTask = (task: Task): IsoDate => boardDay.get(task.id) ?? task.dueDate;
  const stepsByParent = new Map<string, Task[]>();
  for (const task of tasks) {
    const parent = task.parentTaskId === null ? undefined : byId.get(task.parentTaskId);
    if (!parent || dayOfTask(parent) !== dayOfTask(task)) continue;
    stepsByParent.set(parent.id, [...(stepsByParent.get(parent.id) ?? []), task]);
  }
  const isOwnCard = (task: Task): boolean => {
    if (task.parentTaskId === null) return true;
    const parent = byId.get(task.parentTaskId);
    return parent === undefined || dayOfTask(parent) !== dayOfTask(task);
  };
  const stepsOf = (card: Task) => stepsByParent.get(card.id) ?? [];
  const groupsOf = (card: Task) => cardGroupsOf(card, stepsOf(card));

  // Only what falls on this week's days: a task due this week but finished last
  // week belongs to last week's board.
  const weekEnd = addDays(weekStart, 6);
  const inWeek = (card: Task) => dayOfTask(card) >= weekStart && dayOfTask(card) <= weekEnd;
  const cards = tasks.filter(isOwnCard).filter(inWeek);
  const counts: Record<TaskGroup, number> = { concepts: 0, quiz: 0, feynman: 0, homework: 0 };
  for (const card of cards) for (const group of groupsOf(card)) counts[group]++;

  const shown = filter === 'all' ? cards : cards.filter((card) => groupsOf(card).has(filter));
  const toItem = (card: Task): WeekItem => {
    const model = toTaskCardModel(card, today, undefined, stepsOf(card), studyStyle);
    return {
      card: model,
      course: courseLabel(card.course),
      topic: card.topic.title,
      kind: model.meta[0] ?? '',
      // Each card's work counted once: on its steps when they carry it.
      minutes: workMinutes([card, ...stepsOf(card)]),
    };
  };

  const days = Array.from({ length: 7 }, (_, index): WeekDay => {
    const date = addDays(weekStart, index);
    // A stable sort: within a band the plan's own order stays.
    const items = shown
      .filter((card) => dayOfTask(card) === date)
      .sort(compareCards)
      .map(toItem)
      .sort((a, b) => orderOf(a) - orderOf(b));
    const done = items.filter((item) => item.card.isDone);
    return {
      date,
      isToday: date === today,
      isPast: date < today,
      minutes: items.reduce((sum, item) => sum + item.minutes, 0),
      doneMinutes: done.reduce((sum, item) => sum + item.minutes, 0),
      items,
      doneCount: done.length,
    };
  });

  return {
    days,
    counts,
    done: cards.filter((card) => card.status === 'completed').length,
    total: cards.length,
  };
}

/** How full a day is: finished and open work against what the day can hold. */
export interface DayLoad {
  /** Shares of the bar, 0–1: finished work, then open work. */
  doneShare: number;
  openShare: number;
  /** Where the day's budget ends on the bar when the work runs past it; else null. */
  budgetAt: number | null;
  /** A day's column: its work ("2 sa 45 dk")… */
  planned: string | null;
  /** …and what to know about it ("+55 dk" past the budget, "45 dk boş", "3 sa yer var", "dinlenme günü"). */
  note: string | null;
  /** The list: all of it on one line ("2 sa 45 dk / 3 sa"); null when there is nothing to say. */
  label: string | null;
  tone: 'muted' | 'warning';
}

/**
 * The bar under a day's name. `budget` is the minutes the planner may fill
 * that day (class hours and side-project time already taken off; 0 = a day
 * off; null = not known yet, or not comparable while a label filter is on).
 */
export function dayLoad(day: Pick<WeekDay, 'minutes' | 'doneMinutes' | 'isPast'>, budget: number | null): DayLoad {
  const planned = day.minutes;
  const done = Math.min(day.doneMinutes, planned);
  const scale = Math.max(planned, budget ?? 0, 1);
  const over = budget !== null && planned > budget;
  const bar = { doneShare: done / scale, openShare: (planned - done) / scale, budgetAt: over && budget > 0 ? budget / scale : null };

  const work = planned > 0 ? formatMinutes(planned) : null;
  const only = (note: string | null) => ({ ...bar, planned: null, note, label: note, tone: 'muted' as const });

  if (budget === null) return { ...bar, planned: work, note: null, label: work, tone: 'muted' };
  if (budget === 0) {
    if (work) return { ...bar, planned: work, note: 'dinlenme günü', label: `${work} · dinlenme günü`, tone: 'warning' };
    return only(day.isPast ? null : 'dinlenme günü');
  }
  if (!work) return only(day.isPast ? null : `${formatMinutes(budget)} yer var`);
  const total = `${work} / ${formatMinutes(budget)}`;
  if (over) {
    const extra = `+${formatMinutes(planned - budget)}`;
    return { ...bar, planned: work, note: extra, label: `${total} · ${extra}`, tone: 'warning' };
  }
  const free = budget - planned;
  return { ...bar, planned: work, note: day.isPast || free === 0 ? null : `${formatMinutes(free)} boş`, label: total, tone: 'muted' };
}
