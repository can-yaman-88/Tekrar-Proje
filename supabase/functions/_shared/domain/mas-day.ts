// Günüm — MAS as a day planner: the rules of a day's tasks, their times,
// priorities and checklists, and of routines, without the network. The same
// on the web (/projects/day), in the MCP server's MAS tools and in the study
// side's read of MAS (mas-load.ts), so a routine's day never means two things.
import {
  MAS_CHECKLIST_MAX,
  MAS_CHECKLIST_TEXT_MAX,
  MAS_MAX_MINUTES,
  MAS_MIN_MINUTES,
  type MasChecklistItem,
  type MasPriority,
} from '../contracts/mas.contract.ts';
import type { IsoDate } from '../contracts/enums.contract.ts';
import { addDays, diffInDays, isoWeekday } from './dates.ts';

// ---------------------------------------------------------------------------
// Times of day
// ---------------------------------------------------------------------------

/**
 * A time as the student or the database writes it — "9", "9:5", "0930",
 * "9.30", "09:30:00" — as "HH:MM"; null when it is not a time of day.
 */
export function timeOfDay(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (!text) return null;
  let hours: number;
  let minutes: number;
  const parts = /^(\d{1,2})(?:[:.](\d{1,2}))?(?::\d{1,2}(?:\.\d+)?)?$/.exec(text);
  if (parts) {
    hours = Number(parts[1]);
    minutes = parts[2] === undefined ? 0 : Number(parts[2]);
    if (parts[2] !== undefined && parts[2].length === 1) minutes *= 10;
  } else {
    const packed = /^(\d{1,2})(\d{2})$/.exec(text);
    if (!packed) return null;
    hours = Number(packed[1]);
    minutes = Number(packed[2]);
  }
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** "09:30" → 570. */
export function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

/** 570 → "09:30"; past midnight it stays on the clock ("24:15" never: "00:15"). */
export function clockOf(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** "09:30–10:15" for a task of 45 minutes. */
export const timeRangeLabel = (start: string, minutes: number): string => `${start}–${clockOf(minutesOfDay(start) + minutes)}`;

// ---------------------------------------------------------------------------
// Priority and checklist
// ---------------------------------------------------------------------------

export const PRIORITY_LABEL: Record<MasPriority, string> = { 0: 'Yok', 1: 'Düşük', 2: 'Orta', 3: 'Yüksek' };

export function clampPriority(value: number | null | undefined): MasPriority {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.min(3, Math.max(0, Math.round(value))) as MasPriority;
}

/** A checklist as it can be stored: words trimmed, empty steps dropped, ids unique, at most 30. */
export function cleanChecklist(items: readonly Partial<MasChecklistItem>[] | null | undefined, makeId: () => string): MasChecklistItem[] {
  const out: MasChecklistItem[] = [];
  const ids = new Set<string>();
  for (const item of items ?? []) {
    const text = (item.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAS_CHECKLIST_TEXT_MAX);
    if (!text) continue;
    let id = (item.id ?? '').trim().slice(0, 40);
    if (!id || ids.has(id)) id = makeId().slice(0, 40);
    ids.add(id);
    out.push({ id, text, done: item.done === true });
    if (out.length === MAS_CHECKLIST_MAX) break;
  }
  return out;
}

/** A checklist read from the database: anything that is not a step is left out. */
export function readChecklist(value: unknown): MasChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const one = item as Partial<MasChecklistItem> | null;
    return one && typeof one.id === 'string' && typeof one.text === 'string' && typeof one.done === 'boolean'
      ? [{ id: one.id, text: one.text, done: one.done }]
      : [];
  });
}

export function checklistProgress(items: readonly MasChecklistItem[]): { done: number; total: number } {
  return { done: items.filter((item) => item.done).length, total: items.length };
}

// ---------------------------------------------------------------------------
// The day's tasks
// ---------------------------------------------------------------------------

export interface DayTask {
  id: string;
  title: string;
  scheduledDate: IsoDate | null;
  startTime: string | null;
  estimatedMinutes: number;
  priority: MasPriority;
  status: 'todo' | 'done' | 'skipped';
  createdAt: string;
}

/** Timed tasks by their time, then the rest by priority (high first) and age; finished ones last. */
export function sortDayTasks<T extends DayTask>(tasks: readonly T[]): T[] {
  return [...tasks].sort(
    (a, b) =>
      Number(a.status !== 'todo') - Number(b.status !== 'todo') ||
      Number(a.startTime === null) - Number(b.startTime === null) ||
      (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
      b.priority - a.priority ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export interface DayLoad {
  /** Open and finished tasks of the day, skipped ones left out. */
  count: number;
  done: number;
  plannedMinutes: number;
  doneMinutes: number;
  openMinutes: number;
  timedMinutes: number;
}

export function dayLoad(tasks: readonly Pick<DayTask, 'status' | 'estimatedMinutes' | 'startTime'>[]): DayLoad {
  const load: DayLoad = { count: 0, done: 0, plannedMinutes: 0, doneMinutes: 0, openMinutes: 0, timedMinutes: 0 };
  for (const task of tasks) {
    if (task.status === 'skipped') continue;
    load.count += 1;
    load.plannedMinutes += task.estimatedMinutes;
    if (task.startTime !== null) load.timedMinutes += task.estimatedMinutes;
    if (task.status === 'done') {
      load.done += 1;
      load.doneMinutes += task.estimatedMinutes;
    } else load.openMinutes += task.estimatedMinutes;
  }
  return load;
}

export interface TimelineBlock {
  id: string;
  /** Minutes from midnight. */
  start: number;
  end: number;
  /** Side by side with the blocks it overlaps: its column, and how many columns its group has. */
  column: number;
  columns: number;
}

/**
 * The day's timed tasks as blocks on a timeline: overlapping blocks share the
 * width, each in the first free column of its group. A block shorter than 15
 * minutes is drawn as 15, and none runs past midnight.
 */
export function timelineLayout(tasks: readonly { id: string; startTime: string; estimatedMinutes: number }[]): TimelineBlock[] {
  const blocks = tasks
    .map((task) => {
      const start = minutesOfDay(task.startTime);
      return { id: task.id, start, end: Math.min(1440, start + Math.max(15, task.estimatedMinutes)), column: 0, columns: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  let group: TimelineBlock[] = [];
  let groupEnd = -1;
  const close = () => {
    const columns = Math.max(1, ...group.map((block) => block.column + 1));
    for (const block of group) block.columns = columns;
    group = [];
  };
  for (const block of blocks) {
    if (block.start >= groupEnd && group.length > 0) close();
    const taken = new Set(group.filter((other) => other.end > block.start).map((other) => other.column));
    let column = 0;
    while (taken.has(column)) column += 1;
    block.column = column;
    group.push(block);
    groupEnd = Math.max(groupEnd, block.end);
  }
  if (group.length > 0) close();
  return blocks;
}

/** The first free stretch of `minutes` from `from` on, between the day's timed tasks; null when the day is full. */
export function nextFreeStart(
  tasks: readonly { startTime: string | null; estimatedMinutes: number; status: string }[],
  minutes: number,
  from: string,
  until = '23:00',
): string | null {
  const busy = tasks
    .filter((task) => task.startTime !== null && task.status !== 'skipped')
    .map((task) => ({ start: minutesOfDay(task.startTime!), end: minutesOfDay(task.startTime!) + task.estimatedMinutes }))
    .sort((a, b) => a.start - b.start);
  // Five-minute steps, as the clock is read.
  let at = Math.ceil(minutesOfDay(from) / 5) * 5;
  const last = minutesOfDay(until);
  for (const slot of busy) {
    if (slot.end <= at) continue;
    if (slot.start >= at + minutes) break;
    at = Math.ceil(slot.end / 5) * 5;
  }
  return at + minutes <= Math.max(last, at) && at < last ? clockOf(at) : null;
}

export interface BusySpan {
  startTime: string;
  endTime?: string | null;
  minutes?: number | null;
}

/**
 * The free stretches of a day between its timed tasks (and any extra busy
 * blocks such as attending class schedule blocks or unwritten timed routines),
 * from `from` to `until`, at least `minimum` minutes each.
 *
 * Supports overnight windows when `until <= from` (e.g. `08:00`–`02:30`): the
 * window wraps past midnight and post-midnight busy spans inside `[00:00, until)`
 * are mapped onto the overnight tail.
 */
export function freeWindows(
  tasks: readonly { startTime: string | null; estimatedMinutes: number; status: string }[],
  from = '08:00',
  until = '22:00',
  minimum = 15,
  extraBusy: readonly BusySpan[] = [],
): { start: string; end: string; minutes: number }[] {
  const windowStart = minutesOfDay(from);
  const rawEnd = minutesOfDay(until);
  const last = rawEnd <= windowStart ? rawEnd + 1440 : rawEnd;
  const overnight = last > 1440;

  const toSlot = (startStr: string, endStr?: string | null, durationMinutes?: number | null): { start: number; end: number } | null => {
    const cleanStart = timeOfDay(startStr);
    if (!cleanStart) return null;
    let start = minutesOfDay(cleanStart);
    let end: number;
    if (endStr) {
      const cleanEnd = timeOfDay(endStr);
      if (!cleanEnd) return null;
      end = minutesOfDay(cleanEnd);
      if (end <= start) end += 1440;
    } else {
      const mins = Math.max(0, Math.round(durationMinutes ?? 0));
      if (mins <= 0) return null;
      end = start + mins;
    }
    if (overnight && start < windowStart && start < last - 1440) {
      start += 1440;
      end += 1440;
    }
    return end > start ? { start, end } : null;
  };

  const busy: { start: number; end: number }[] = [];
  for (const task of tasks) {
    if (task.startTime === null || task.status === 'skipped') continue;
    const slot = toSlot(task.startTime, null, task.estimatedMinutes);
    if (slot) busy.push(slot);
  }
  for (const span of extraBusy) {
    const slot = toSlot(span.startTime, span.endTime, span.minutes);
    if (slot) busy.push(slot);
  }
  busy.sort((a, b) => a.start - b.start || a.end - b.end);

  const out: { start: string; end: string; minutes: number }[] = [];
  let at = windowStart;
  const push = (end: number) => {
    const stop = Math.min(end, last);
    if (stop - at >= minimum) out.push({ start: clockOf(at), end: clockOf(stop), minutes: stop - at });
  };
  for (const slot of busy) {
    if (slot.end <= at) continue;
    if (slot.start > at) push(slot.start);
    at = Math.max(at, slot.end);
    if (at >= last) break;
  }
  if (at < last) push(last);
  return out;
}

// ---------------------------------------------------------------------------
// Quick add: "Market 18:30 45dk !! #ev yarın"
// ---------------------------------------------------------------------------

/** Turkish letters and case aside, as the student types a name. */
export const foldName = (text: string): string =>
  text
    .toLocaleLowerCase('tr-TR')
    .replace(/[ıi̇]/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export interface QuickTask {
  title: string;
  startTime: string | null;
  minutes: number | null;
  priority: MasPriority;
  projectId: string | null;
  /** 0 today, 1 tomorrow — only when the line said so. */
  dayOffset: number | null;
}

/**
 * One line of quick add read into a task: a time ("18:30", "@9"), minutes
 * ("45dk", "1,5sa"), a priority ("!", "!!", "!!!"), a project ("#port" — the
 * first project whose name starts with it) and "bugün" / "yarın". What is
 * left is the title; a line with nothing left keeps its words as they were.
 */
export function parseQuickTask(line: string, projects: readonly { id: string; title: string; status?: string }[] = []): QuickTask {
  let rest = ` ${line.replace(/\s+/g, ' ').trim()} `;
  let startTime: string | null = null;
  let minutes: number | null = null;
  let priority: MasPriority = 0;
  let projectId: string | null = null;
  let dayOffset: number | null = null;

  rest = rest.replace(/\s@?(\d{1,2})[:.](\d{2})(?=\s)/, (match, h: string, m: string) => {
    const time = timeOfDay(`${h}:${m}`);
    if (!time || startTime) return match;
    startTime = time;
    return ' ';
  });
  if (!startTime) {
    rest = rest.replace(/\s@(\d{1,2})(?=\s)/, (match, h: string) => {
      const time = timeOfDay(h);
      if (!time) return match;
      startTime = time;
      return ' ';
    });
  }
  rest = rest.replace(/\s(\d{1,2}(?:[.,]\d)?)\s?(?:sa|saat|h)(?=\s)/i, (match, value: string) => {
    const hours = Number(value.replace(',', '.'));
    if (!Number.isFinite(hours) || hours <= 0) return match;
    minutes = Math.round(hours * 60);
    return ' ';
  });
  if (minutes === null) {
    rest = rest.replace(/\s(\d{1,3})\s?(?:dk|dakika|min|m)(?=\s)/i, (match, value: string) => {
      const count = Number(value);
      if (!Number.isFinite(count) || count <= 0) return match;
      minutes = count;
      return ' ';
    });
  }
  rest = rest.replace(/\s(!{1,3})(?=\s)/, (_match, marks: string) => {
    priority = marks.length as MasPriority;
    return ' ';
  });
  rest = rest.replace(/\s#([\p{L}\p{N}_-]{2,40})(?=\s)/u, (match, word: string) => {
    const key = foldName(word).replace(/[-_]/g, '');
    const open = projects.filter((project) => project.status !== 'completed');
    const found =
      open.find((project) => foldName(project.title).replace(/\s+/g, '') === key) ??
      open.find((project) => foldName(project.title).replace(/\s+/g, '').startsWith(key)) ??
      open.find((project) => foldName(project.title).split(/\s+/).some((part) => part.startsWith(key)));
    if (!found) return match;
    projectId = found.id;
    return ' ';
  });
  rest = rest.replace(/\s(bugün|bugun|yarın|yarin)(?=\s)/i, (_match, word: string) => {
    dayOffset = /^bug/i.test(word) ? 0 : 1;
    return ' ';
  });

  const title = rest.replace(/\s+/g, ' ').trim();
  const clamped = minutes === null ? null : Math.min(MAS_MAX_MINUTES, Math.max(MAS_MIN_MINUTES, Math.round(minutes as number)));
  return title
    ? { title, startTime, minutes: clamped, priority, projectId, dayOffset }
    : { title: line.trim(), startTime: null, minutes: null, priority: 0, projectId: null, dayOffset: null };
}

// ---------------------------------------------------------------------------
// Routines
// ---------------------------------------------------------------------------

export interface RoutineRule {
  weekdays: readonly number[];
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  active: boolean;
}

/** Whether a routine comes on a day. */
export const routineOccurs = (routine: RoutineRule, date: IsoDate): boolean =>
  routine.active &&
  date >= routine.startsOn &&
  (routine.endsOn === null || date <= routine.endsOn) &&
  routine.weekdays.includes(isoWeekday(date));

/** The days from `from` to `to` (inclusive) a routine comes on. */
export function routineDays(routine: RoutineRule, from: IsoDate, to: IsoDate): IsoDate[] {
  const days: IsoDate[] = [];
  const span = diffInDays(from, to);
  for (let offset = 0; offset <= span && offset <= 400; offset += 1) {
    const day = addDays(from, offset);
    if (routineOccurs(routine, day)) days.push(day);
  }
  return days;
}

const WEEKDAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

/** "Her gün", "Hafta içi", "Hafta sonu", or the days: "Pzt · Çar · Cum". */
export function weekdaysLabel(weekdays: readonly number[]): string {
  const days = [...new Set(weekdays)].filter((day) => day >= 1 && day <= 7).sort((a, b) => a - b);
  if (days.length === 7) return 'Her gün';
  if (days.join() === '1,2,3,4,5') return 'Hafta içi';
  if (days.join() === '6,7') return 'Hafta sonu';
  return days.map((day) => WEEKDAY_SHORT[day - 1]).join(' · ');
}

/** "pzt, çar" or "hafta içi" read as weekdays (the MCP tools and quick forms take words too). */
export function weekdaysOf(words: string): number[] {
  const text = foldName(words);
  if (/her gun|hergun|daily|everyday/.test(text)) return [1, 2, 3, 4, 5, 6, 7];
  if (/hafta ici|weekdays/.test(text)) return [1, 2, 3, 4, 5];
  if (/hafta sonu|weekend/.test(text)) return [6, 7];
  const days = new Set<number>();
  for (const word of text.split(/[^a-z]+/).filter(Boolean)) {
    if (word.startsWith('pazartesi') || word === 'pzt' || word.startsWith('mon')) days.add(1);
    else if (word.startsWith('sal') || word.startsWith('tue')) days.add(2);
    else if (word.startsWith('car') || word.startsWith('wed')) days.add(3);
    else if (word.startsWith('per') || word.startsWith('thu')) days.add(4);
    else if (word.startsWith('cumartesi') || word === 'cmt' || word.startsWith('sat')) days.add(6);
    else if (word.startsWith('cum') || word.startsWith('fri')) days.add(5);
    else if (word.startsWith('paz') || word.startsWith('sun')) days.add(7);
  }
  return [...days].sort((a, b) => a - b);
}

export interface RoutineLoadRule extends RoutineRule {
  id: string;
  title: string;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  /** The project's status; a routine of a frozen or finished project comes on no day. */
  projectStatus: string | null;
}

/**
 * The routine days not written as tasks yet, from `from` (never before
 * `today`) to `to`: the study side counts their deep work as it counts a
 * written task's, so a habit planned next week is not a free hour there.
 */
export function unwrittenRoutineDays(
  routines: readonly RoutineLoadRule[],
  written: ReadonlySet<string>,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
): { routineId: string; title: string; date: IsoDate; estimatedMinutes: number; consumesCapacity: boolean }[] {
  const start = from > today ? from : today;
  if (start > to) return [];
  return routines.flatMap((routine) =>
    routine.projectStatus !== null && routine.projectStatus !== 'active'
      ? []
      : routineDays(routine, start, to)
          .filter((date) => !written.has(`${routine.id}:${date}`))
          .map((date) => ({
            routineId: routine.id,
            title: routine.title,
            date,
            estimatedMinutes: routine.estimatedMinutes,
            consumesCapacity: routine.consumesCapacity,
          })),
  );
}
