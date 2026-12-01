// Pure: what Günüm shows for a day, from the rows it read. No React, no Supabase.
import type { IsoDate } from '@contracts/enums.contract';
import { dayLoad, type DayLoad, sortDayTasks, timelineLayout, type TimelineBlock } from '@domain/mas-day';
import type { MasTask } from '@entities/mas';
import { isOpen, workMinutes, type Task } from '@entities/task';
import { addDays, weekStartOf } from '@shared/lib/date';

export interface DayStripItem {
  date: IsoDate;
  load: DayLoad;
  isToday: boolean;
  isSelected: boolean;
  /** The day was closed with "Günü kapat". */
  closed: boolean;
}

/** The week around the day (Monday to Sunday), each with what it holds. */
export function weekStrip(tasks: readonly MasTask[], day: IsoDate, today: IsoDate, closedDays: ReadonlySet<IsoDate>): DayStripItem[] {
  const start = weekStartOf(day);
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    return {
      date,
      load: dayLoad(tasks.filter((task) => task.scheduledDate === date)),
      isToday: date === today,
      isSelected: date === day,
      closed: closedDays.has(date),
    };
  });
}

export interface DayView {
  /** Every task of the day, timed ones by time, then by priority; finished ones last. */
  tasks: MasTask[];
  timed: MasTask[];
  untimed: MasTask[];
  blocks: TimelineBlock[];
  load: DayLoad;
  /** Open tasks of earlier days (shown on today only). */
  overdue: MasTask[];
  /** Everyday jobs with no day and no project: Gelen kutusu. */
  inbox: MasTask[];
  /** The first and last hour the timeline shows. */
  hours: { from: number; to: number };
}

/** Before 7 and after 22 the timeline grows only when a task is there. */
const DAY_START = 7;
const DAY_END = 23;

export function dayView(tasks: readonly MasTask[], day: IsoDate, today: IsoDate): DayView {
  const onDay = sortDayTasks(tasks.filter((task) => task.scheduledDate === day));
  const timed = onDay.filter((task) => task.startTime !== null && task.status !== 'skipped');
  const blocks = timelineLayout(
    timed.flatMap((task) => (task.startTime ? [{ id: task.id, startTime: task.startTime, estimatedMinutes: task.estimatedMinutes }] : [])),
  );
  const earliest = blocks.reduce((hour, block) => Math.min(hour, Math.floor(block.start / 60)), DAY_START);
  const latest = blocks.reduce((hour, block) => Math.max(hour, Math.ceil(block.end / 60)), DAY_END);
  return {
    tasks: onDay,
    timed,
    untimed: onDay.filter((task) => task.startTime === null || task.status === 'skipped'),
    blocks,
    load: dayLoad(onDay),
    overdue:
      day === today
        ? sortDayTasks(tasks.filter((task) => task.status === 'todo' && task.scheduledDate !== null && task.scheduledDate < today))
        : [],
    inbox: tasks
      .filter((task) => task.status === 'todo' && task.scheduledDate === null && task.projectId === null)
      .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt)),
    hours: { from: Math.max(0, Math.min(DAY_START, earliest)), to: Math.min(24, Math.max(DAY_END, latest)) },
  };
}

/** The study side of the day, read only: open and finished study work due that day. */
export function studyDay(studyTasks: readonly Task[], day: IsoDate): { count: number; minutes: number; done: number } {
  const onDay = studyTasks.filter((task) => task.dueDate === day && task.parentTaskId === null && (isOpen(task) || task.status === 'completed'));
  return { count: onDay.length, minutes: workMinutes(onDay), done: onDay.filter((task) => task.status === 'completed').length };
}

/** "?date=2026-11-21" read back; anything else is today. */
export function dayFromSearch(value: string | null, today: IsoDate): IsoDate {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : today;
}
