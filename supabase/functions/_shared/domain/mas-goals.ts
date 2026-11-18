// MAS monthly goals and their four weekly milestones, minus the network.
//
// The same code runs in mas-manage and on the MAS pages, so the cut of a
// month, the shares of its weeks, a milestone's progress and the days a
// milestone is spread over never disagree between the two — and all of it
// works with no model at all. The model only names things (a week's
// milestone, a task); every number here is the calendar's and the student's.
//
//   · A month is cut into four weeks on Mondays, as even as the calendar
//     allows, so a week of the weekly page is (almost always) one milestone.
//   · A week with an exam is a "koruma haftası": it gets a smaller share.
//   · Weeks already behind the student get nothing: the month is planned
//     from today on.
import type { IsoDate } from '../contracts/enums.contract.ts';
import {
  MAS_EXAM_SUMMARY_MAX,
  MAS_MAX_MINUTES,
  MAS_MILESTONE_MAX_TASKS,
  MAS_MILESTONE_NOTE_MAX,
  MAS_MILESTONE_TITLE_MAX,
  MAS_STRATEGY_NOTE_MAX,
  MAS_TITLE_MAX,
  type MasBreakdownDraft,
  type MasMilestoneTasksDraft,
  type MasPlannedWeek,
} from '../contracts/mas.contract.ts';
import { addDays, diffInDays, isoWeekday } from './dates.ts';
import { oneLine } from './mas.ts';

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

/** "2026-11-17" → "2026-11-01". */
export const monthStartOf = (date: IsoDate): IsoDate => `${date.slice(0, 7)}-01`;

/** The first day of the month `months` after (or before) this one. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + months;
  const d = new Date(Date.UTC(year, month, 1));
  return d.toISOString().slice(0, 10);
}

export const monthEndOf = (date: IsoDate): IsoDate => addDays(addMonths(date, 1), -1);

export const daysInMonth = (date: IsoDate): number => diffInDays(monthStartOf(date), monthEndOf(date)) + 1;

/** The Monday of the week a day falls in. */
export const mondayOf = (date: IsoDate): IsoDate => addDays(date, 1 - isoWeekday(date));

const MONTH_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'] as const;

/** "Kasım 2026". */
export const monthLabel = (date: IsoDate): string => `${MONTH_TR[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

/** "45 dk", "2 sa", "1 sa 30 dk" — the app's own way of saying minutes. */
export function minutesLabel(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} dk`;
  return rest === 0 ? `${hours} sa` : `${hours} sa ${rest} dk`;
}

export type WeekNumber = 1 | 2 | 3 | 4;

export interface MonthWeek {
  weekNumber: WeekNumber;
  weekStart: IsoDate;
  weekEnd: IsoDate;
  /** Calendar days in the week (six to eleven). */
  days: number;
}

/**
 * The month cut into four weeks. Weeks two to four start on a Monday; of all
 * the ways to pick those three Mondays, the one whose weeks are most even
 * wins (the shortest longest week, then the smallest spread). A month has
 * four or five Mondays after its first day, so there are at most ten ways.
 */
export function monthWeeks(date: IsoDate): MonthWeek[] {
  const start = monthStartOf(date);
  const end = monthEndOf(date);
  const length = diffInDays(start, end) + 1;
  const mondays: number[] = [];
  for (let offset = 1; offset < length; offset++) if (isoWeekday(addDays(start, offset)) === 1) mondays.push(offset);

  let best: number[] = mondays.slice(0, 3);
  let bestScore: [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  for (let i = 0; i < mondays.length; i++) {
    for (let j = i + 1; j < mondays.length; j++) {
      for (let k = j + 1; k < mondays.length; k++) {
        const cuts = [0, mondays[i]!, mondays[j]!, mondays[k]!, length];
        const lengths = cuts.slice(1).map((cut, index) => cut - cuts[index]!);
        const mean = length / 4;
        const score: [number, number] = [Math.max(...lengths), lengths.reduce((sum, days) => sum + (days - mean) ** 2, 0)];
        if (score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1] - 1e-9)) {
          best = [mondays[i]!, mondays[j]!, mondays[k]!];
          bestScore = score;
        }
      }
    }
  }

  const cuts = [0, ...best, length];
  return ([1, 2, 3, 4] as const).map((weekNumber, index) => ({
    weekNumber,
    weekStart: addDays(start, cuts[index]!),
    weekEnd: addDays(start, cuts[index + 1]! - 1),
    days: cuts[index + 1]! - cuts[index]!,
  }));
}

/** Days of [from, to] on or after `today`. */
const daysAheadIn = (from: IsoDate, to: IsoDate, today: IsoDate): number =>
  today > to ? 0 : diffInDays(today > from ? today : from, to) + 1;

// ---------------------------------------------------------------------------
// The four weeks' shares
// ---------------------------------------------------------------------------

/** A week with an exam carries this share of an ordinary week's work. */
export const EXAM_WEEK_FACTOR = 0.4;

export interface GoalExam {
  date: IsoDate;
  /** "FIZ102 — Vize 1" */
  label: string;
}

export interface WeekSlice extends MonthWeek {
  weightPercent: number;
  allocatedMinutes: number;
  isExamWeek: boolean;
  examSummary: string | null;
  /** The exams of the week, nearest first. */
  exams: string[];
  /** Days of the week from today on (and after a frozen project wakes); 0 for a week already behind or slept through. */
  daysAhead: number;
  /** Days of the week still ahead that the project sleeps through ("Dondur"); 0 when it is awake. */
  frozenDays: number;
}

/**
 * Whole numbers that add up to `total`, as close to `shares` as rounding
 * allows (largest remainder; a tie goes to the earlier week).
 */
export function apportion(shares: readonly number[], total: number): number[] {
  const sum = shares.reduce((acc, share) => acc + Math.max(0, share), 0);
  if (sum <= 0 || total <= 0) return shares.map(() => 0);
  const exact = shares.map((share) => (Math.max(0, share) / sum) * total);
  const floors = exact.map(Math.floor);
  let left = total - floors.reduce((acc, value) => acc + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .filter(({ index }) => shares[index]! > 0)
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index]! += 1;
    left -= 1;
  }
  return floors;
}

/** Minutes in 5-minute steps (the odd remainder to the largest week), adding up to `total`. */
function apportionMinutes(shares: readonly number[], total: number): number[] {
  const steps = apportion(shares, Math.floor(total / 5)).map((count) => count * 5);
  const rest = total - steps.reduce((sum, minutes) => sum + minutes, 0);
  if (rest > 0) {
    let largest = 0;
    for (let index = 1; index < shares.length; index++) if (shares[index]! > shares[largest]!) largest = index;
    steps[largest]! += rest;
  }
  return steps;
}

/**
 * The deterministic plan: the month's four weeks, which of them hold an exam,
 * and how the goal's minutes are shared. The share follows the days left in
 * a week, cut to {@link EXAM_WEEK_FACTOR} in an exam week; the four shares
 * add up to 100 and the minutes to the goal's total. A month already over is
 * planned as a whole, as if it had not started.
 */
export function planMonthWeeks(input: {
  monthDate: IsoDate;
  today: IsoDate;
  targetMinutes: number;
  exams: readonly GoalExam[];
  /** The project is frozen until this day (inclusive): the days before it wakes get no share. */
  pausedUntil?: IsoDate | null;
}): WeekSlice[] {
  const weeks = monthWeeks(input.monthDate);
  const wakes = input.pausedUntil && input.pausedUntil >= input.today ? addDays(input.pausedUntil, 1) : null;
  const open = weeks.map((week) => daysAheadIn(week.weekStart, week.weekEnd, input.today));
  const ahead = weeks.map((week, index) => (wakes ? daysAheadIn(week.weekStart, week.weekEnd, wakes) : open[index]!));
  const frozen = weeks.map((_week, index) => open[index]! - ahead[index]!);
  // A month already over — or slept through to its end — is planned as a whole.
  const days = ahead.some((count) => count > 0) ? ahead : weeks.map((week) => week.days);
  const exams = [...input.exams].sort((a, b) => a.date.localeCompare(b.date));

  const withExams = weeks.map((week, index) => {
    const own = exams.filter((exam) => exam.date >= week.weekStart && exam.date <= week.weekEnd).map((exam) => exam.label);
    return { week, exams: own, daysAhead: ahead[index]!, units: (days[index]! / 7) * (own.length > 0 ? EXAM_WEEK_FACTOR : 1) };
  });
  const units = withExams.map((week) => week.units);
  const weights = apportion(units, 100);
  const minutes = apportionMinutes(units, Math.max(0, Math.round(input.targetMinutes)));

  return withExams.map(({ week, exams: own, daysAhead }, index) => ({
    ...week,
    weightPercent: weights[index]!,
    allocatedMinutes: minutes[index]!,
    isExamWeek: own.length > 0,
    examSummary: own.length > 0 ? oneLine(own.join(', '), MAS_EXAM_SUMMARY_MAX) : null,
    exams: own,
    daysAhead,
    frozenDays: frozen[index]!,
  }));
}

/** New shares after the student changed a week's minutes: the goal's total becomes their sum. */
export function rebalanceWeights(minutes: readonly number[]): { weights: number[]; total: number } {
  const clean = minutes.map((value) => Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
  const total = clean.reduce((sum, value) => sum + value, 0);
  return { weights: total > 0 ? apportion(clean, 100) : clean.map(() => 25), total };
}

// ---------------------------------------------------------------------------
// Naming the weeks: the model's draft, or the calendar's words.
// ---------------------------------------------------------------------------

const PHASES = ['Başlangıç', 'Ana iş', 'Derinleştirme', 'Toparlama'] as const;

/** The week's milestone when no model named it. */
export function fallbackWeekTitle(
  week: Pick<WeekSlice, 'weekNumber' | 'isExamWeek' | 'allocatedMinutes'> & { frozenDays?: number },
  goalTitle: string,
): string {
  const goal = oneLine(goalTitle, 120);
  if (week.allocatedMinutes === 0) return (week.frozenDays ?? 0) > 0 ? `${week.weekNumber}. hafta: proje uykuda` : `${week.weekNumber}. hafta: geçti`;
  if (week.isExamWeek) return oneLine(`Hafif tempo: ${goal}`, MAS_MILESTONE_TITLE_MAX);
  return oneLine(`${PHASES[week.weekNumber - 1]}: ${goal}`, MAS_MILESTONE_TITLE_MAX);
}

export function fallbackFocusNote(week: Pick<WeekSlice, 'isExamWeek' | 'allocatedMinutes' | 'examSummary'>): string | null {
  if (week.allocatedMinutes === 0) return null;
  if (week.isExamWeek) return oneLine(`Sınav haftası (${week.examSummary ?? 'sınav'}): ${minutesLabel(week.allocatedMinutes)}, yalnızca küçük adımlar.`, MAS_MILESTONE_NOTE_MAX);
  return `Bu hafta ${minutesLabel(week.allocatedMinutes)} derin iş.`;
}

/** "2. hafta sınav haftası (…): payı %12'ye indi. Ağırlık 1., 3. ve 4. haftada." */
export function fallbackStrategyNote(weeks: readonly WeekSlice[]): string {
  const sentences: string[] = [];
  const past = weeks.filter((week) => week.daysAhead === 0 && week.allocatedMinutes === 0 && week.frozenDays === 0);
  if (past.length > 0) sentences.push(`${ordinals(past)} geride kaldığı için hedef ayın kalanına bölündü.`);
  const asleep = weeks.filter((week) => week.frozenDays > 0);
  if (asleep.length > 0) sentences.push(`Proje dondurulduğu için ${ordinals(asleep)} ${asleep.length > 1 ? 'hafif ya da boş' : 'hafif'} tutuldu.`);
  for (const week of weeks.filter((one) => one.isExamWeek && one.allocatedMinutes > 0)) {
    sentences.push(`${week.weekNumber}. hafta sınav haftası (${week.examSummary}): payı %${week.weightPercent}${percentSuffix(week.weightPercent)} indi.`);
  }
  const heavy = weeks.filter((week) => !week.isExamWeek && week.allocatedMinutes > 0);
  if (heavy.length > 0 && heavy.length < weeks.length) sentences.push(`Ağırlık ${ordinals(heavy)}${heavy.length > 1 ? 'larda' : 'da'}.`);
  if (sentences.length === 0) sentences.push('Sınav yok: hedef dört haftaya eşit bölündü.');
  return oneLine(sentences.join(' '), MAS_STRATEGY_NOTE_MAX);
}

/** "1., 3. ve 4. hafta" */
function ordinals(weeks: readonly Pick<WeekSlice, 'weekNumber'>[]): string {
  const numbers = weeks.map((week) => `${week.weekNumber}.`);
  const list = numbers.length > 1 ? `${numbers.slice(0, -1).join(', ')} ve ${numbers.at(-1)}` : numbers[0];
  return `${list} hafta`;
}

// The suffix after a number follows its last spoken word: on iki → 12'ye, kırk → 40'a.
const UNIT_SUFFIX = {
  dative: ['', "'e", "'ye", "'e", "'e", "'e", "'ya", "'ye", "'e", "'a"],
  possessive: ['', "'i", "'si", "'ü", "'ü", "'i", "'sı", "'si", "'i", "'u"],
} as const;
const TEN_SUFFIX = {
  dative: ['', "'a", "'ye", "'a", "'a", "'ye", "'a", "'e", "'e", "'a"],
  possessive: ['', "'u", "'si", "'u", "'ı", "'si", "'ı", "'i", "'i", "'ı"],
} as const;

/** 12 → "'ye" (dative) / "'si" (possessive); 40 → "'a" / "'ı"; 100 → "'e" / "'ü". */
export function numberSuffix(value: number, kind: 'dative' | 'possessive'): string {
  const n = Math.round(Math.abs(value));
  if (n === 0) return kind === 'dative' ? "'a" : "'ı"; // sıfır
  if (n % 10 !== 0) return UNIT_SUFFIX[kind][n % 10]!;
  if (Math.floor(n / 10) % 10 !== 0) return TEN_SUFFIX[kind][Math.floor(n / 10) % 10]!;
  if (n % 1000 === 0) return kind === 'dative' ? "'e" : "'i"; // bin
  return kind === 'dative' ? "'e" : "'ü"; // yüz
}

export const percentSuffix = (value: number): string => numberSuffix(value, 'dative');

export interface NamedWeek extends WeekSlice {
  title: string;
  focusNote: string | null;
}

/**
 * What is kept of the model's names: one entry per week number, a title of
 * three characters or more; anything missing or empty is the calendar's word.
 */
export function nameWeeks(
  weeks: readonly WeekSlice[],
  goalTitle: string,
  draft: MasBreakdownDraft | null,
): { weeks: NamedWeek[]; strategyNote: string; named: boolean } {
  const byNumber = new Map<number, { title: string; focusNote: string }>();
  for (const entry of draft?.weeks ?? []) {
    const number = Math.round(entry.weekNumber);
    if (!Number.isFinite(number) || number < 1 || number > 4 || byNumber.has(number)) continue;
    byNumber.set(number, { title: oneLine(entry.title, MAS_MILESTONE_TITLE_MAX), focusNote: oneLine(entry.focusNote, MAS_MILESTONE_NOTE_MAX) });
  }
  let named = false;
  const out = weeks.map((week) => {
    const own = byNumber.get(week.weekNumber);
    // A week already behind keeps its plain name: the model is not asked to fill it.
    const title = week.allocatedMinutes > 0 && own && own.title.length >= 3 ? own.title : fallbackWeekTitle(week, goalTitle);
    if (title === own?.title) named = true;
    const focusNote = week.allocatedMinutes > 0 && own && own.focusNote.length >= 3 ? own.focusNote : fallbackFocusNote(week);
    return { ...week, title, focusNote };
  });
  const note = draft ? oneLine(draft.strategyNote, MAS_STRATEGY_NOTE_MAX) : '';
  return { weeks: out, strategyNote: note.length >= 10 ? note : fallbackStrategyNote(weeks), named };
}

/** The wire shape of a named week. */
export const toPlannedWeek = (week: NamedWeek): MasPlannedWeek => ({
  weekNumber: week.weekNumber,
  weekStart: week.weekStart,
  weekEnd: week.weekEnd,
  weightPercent: week.weightPercent,
  allocatedMinutes: week.allocatedMinutes,
  isExamWeek: week.isExamWeek,
  examSummary: week.examSummary,
  title: week.title,
  focusNote: week.focusNote,
});

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

export interface LinkedTask {
  milestoneId: string | null;
  status: 'todo' | 'done' | 'skipped';
  estimatedMinutes: number;
}

export interface MilestoneProgress {
  /** Tasks linked to the week, skipped ones left out. */
  totalTasks: number;
  doneTasks: number;
  /** Minutes of the linked tasks, done or not. */
  plannedMinutes: number;
  doneMinutes: number;
  allocatedMinutes: number;
  /** 0–100: finished minutes against the week's target; a week marked done is 100. */
  percent: number;
}

export function milestoneProgress(
  milestone: { id: string; allocatedMinutes: number; status: 'pending' | 'active' | 'completed' },
  tasks: readonly LinkedTask[],
): MilestoneProgress {
  let totalTasks = 0;
  let doneTasks = 0;
  let plannedMinutes = 0;
  let doneMinutes = 0;
  for (const task of tasks) {
    if (task.milestoneId !== milestone.id || task.status === 'skipped') continue;
    totalTasks += 1;
    plannedMinutes += task.estimatedMinutes;
    if (task.status === 'done') {
      doneTasks += 1;
      doneMinutes += task.estimatedMinutes;
    }
  }
  let percent: number;
  if (milestone.status === 'completed') percent = 100;
  else if (milestone.allocatedMinutes > 0) percent = Math.min(100, Math.round((doneMinutes / milestone.allocatedMinutes) * 100));
  else percent = totalTasks === 0 ? 0 : Math.round((doneTasks / totalTasks) * 100);
  return { totalTasks, doneTasks, plannedMinutes, doneMinutes, allocatedMinutes: milestone.allocatedMinutes, percent };
}

export interface GoalProgress {
  targetMinutes: number;
  /** Finished minutes, a week marked done counting at least its target. */
  creditedMinutes: number;
  /** 0–100 */
  percent: number;
  /** 0–100: where the plan says the goal should be by the start of `today`. */
  expectedPercent: number;
}

/** Days of a week before `today`, as a share of the week. */
const elapsedShare = (week: { weekStart: IsoDate; weekEnd: IsoDate }, today: IsoDate): number => {
  const days = diffInDays(week.weekStart, week.weekEnd) + 1;
  if (today <= week.weekStart) return 0;
  if (today > week.weekEnd) return 1;
  return diffInDays(week.weekStart, today) / days;
};

export function goalProgress(
  goal: { status: 'active' | 'completed' | 'archived'; targetTotalMinutes: number; monthDate: IsoDate },
  weeks: readonly { weekStart: IsoDate; weekEnd: IsoDate; weightPercent: number; status: 'pending' | 'active' | 'completed'; progress: MilestoneProgress }[],
  today: IsoDate,
): GoalProgress {
  const target = Math.max(0, goal.targetTotalMinutes);
  let credited = 0;
  for (const week of weeks) {
    credited += week.status === 'completed' ? Math.max(week.progress.doneMinutes, week.progress.allocatedMinutes) : week.progress.doneMinutes;
  }
  if (goal.status === 'completed') credited = Math.max(credited, target);

  let expected: number;
  if (weeks.length > 0) expected = weeks.reduce((sum, week) => sum + week.weightPercent * elapsedShare(week, today), 0);
  else expected = elapsedShare({ weekStart: monthStartOf(goal.monthDate), weekEnd: monthEndOf(goal.monthDate) }, today) * 100;

  return {
    targetMinutes: target,
    creditedMinutes: credited,
    percent: goal.status === 'completed' ? 100 : target === 0 ? 0 : Math.min(100, Math.round((credited / target) * 100)),
    expectedPercent: Math.round(expected),
  };
}

export type MonthVerdict = 'none' | 'upcoming' | 'ahead' | 'on_track' | 'behind';

export interface MonthStanding {
  /** Share of the month's days already behind the student (0–100). */
  elapsedPercent: number;
  /** Finished share of the month's goals, by minutes (0–100). */
  progressPercent: number;
  /** Where the plans (exam weeks lighter) say the goals should be by today (0–100). */
  expectedPercent: number;
  verdict: MonthVerdict;
  /** Behind: the extra minutes a week, for the weeks left, that would catch up. */
  weeklyExtraMinutes: number;
  /** Behind on a month already over: what was missing at the end. */
  missingMinutes: number;
}

/** Ahead by this much is "takvimin önündesin"; behind by more than this is "geride". */
const AHEAD_MARGIN = 5;
const BEHIND_MARGIN = 10;

/**
 * The month at a glance: how much of it is gone, how far the goals are, and a
 * verdict against the plan — not against the bare calendar, so a lighter exam
 * week does not read as falling behind.
 */
export function monthStanding(
  monthDate: IsoDate,
  goals: readonly { status: 'active' | 'completed' | 'archived'; progress: GoalProgress }[],
  today: IsoDate,
): MonthStanding {
  const start = monthStartOf(monthDate);
  const end = monthEndOf(monthDate);
  const elapsedPercent = Math.round(elapsedShare({ weekStart: start, weekEnd: end }, today) * 100);
  const counted = goals.filter((goal) => goal.status !== 'archived' && goal.progress.targetMinutes > 0);
  const target = counted.reduce((sum, goal) => sum + goal.progress.targetMinutes, 0);
  const credited = counted.reduce((sum, goal) => sum + Math.min(goal.progress.creditedMinutes, goal.progress.targetMinutes), 0);
  const expectedMinutes = counted.reduce((sum, goal) => sum + (goal.progress.expectedPercent / 100) * goal.progress.targetMinutes, 0);
  const progressPercent = target === 0 ? 0 : Math.round((credited / target) * 100);
  const expectedPercent = target === 0 ? elapsedPercent : Math.round((expectedMinutes / target) * 100);

  const base = { elapsedPercent, progressPercent, expectedPercent, weeklyExtraMinutes: 0, missingMinutes: 0 };
  if (counted.length === 0) return { ...base, verdict: 'none' };
  if (today < start && credited === 0) return { ...base, verdict: 'upcoming' };
  const gap = progressPercent - expectedPercent;
  if (gap >= AHEAD_MARGIN || progressPercent >= 100) return { ...base, verdict: 'ahead' };
  if (gap > -BEHIND_MARGIN) return { ...base, verdict: 'on_track' };

  const deficit = Math.max(0, Math.round(expectedMinutes - credited));
  if (today > end) return { ...base, verdict: 'behind', missingMinutes: Math.max(0, target - credited) };
  const weeksLeft = Math.max(1, Math.ceil((diffInDays(today, end) + 1) / 7));
  return { ...base, verdict: 'behind', weeklyExtraMinutes: Math.ceil(deficit / weeksLeft / 5) * 5 };
}

// ---------------------------------------------------------------------------
// "Günlere görev olarak dağıt"
// ---------------------------------------------------------------------------

export interface FreeDay {
  date: IsoDate;
  /** What the day's study budget leaves once study work and MAS deep work are off it. */
  freeMinutes: number;
  /** An exam that day: a milestone task goes elsewhere when it can. */
  hasExam: boolean;
}

export interface DistributionSlot {
  date: IsoDate;
  minutes: number;
}

export interface Distribution {
  slots: DistributionSlot[];
  /** Why nothing was made: the week is over, or its tasks already cover it. */
  reason: 'past' | 'covered' | null;
  /** The week's target minus what its tasks already hold. */
  remainingMinutes: number;
  /** Minutes the slots put past the days' free capacity. */
  overCapacityMinutes: number;
}

/** Below this, there is nothing worth a task. */
const MIN_REMAINDER = 15;
/** Roughly one task per this many minutes, two to four of them. */
const MINUTES_PER_TASK = 120;

/**
 * Spreads what is left of a milestone's minutes over the days of its week
 * still ahead: two to four tasks (one if very little is left), as even as
 * five-minute steps allow, each on the day with the most free capacity —
 * a fresh day before a second task on the same day, an exam day only when
 * nothing else is left.
 */
export function distributeMilestone(input: {
  allocatedMinutes: number;
  /** Minutes of the tasks already linked to the milestone, skipped ones left out. */
  linkedMinutes: number;
  weekStart: IsoDate;
  weekEnd: IsoDate;
  today: IsoDate;
  days: readonly FreeDay[];
}): Distribution {
  const from = input.today > input.weekStart ? input.today : input.weekStart;
  const remaining = Math.max(0, Math.round(input.allocatedMinutes - input.linkedMinutes));
  const eligible = input.days
    .filter((day) => day.date >= from && day.date <= input.weekEnd)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (input.today > input.weekEnd || eligible.length === 0) {
    return { slots: [], reason: 'past', remainingMinutes: remaining, overCapacityMinutes: 0 };
  }
  if (remaining < MIN_REMAINDER) return { slots: [], reason: 'covered', remainingMinutes: remaining, overCapacityMinutes: 0 };

  const budget = Math.min(MAS_MILESTONE_MAX_TASKS * MAS_MAX_MINUTES, Math.max(MIN_REMAINDER, Math.round(remaining / 5) * 5));
  const count = budget < 2 * MIN_REMAINDER ? 1 : Math.min(MAS_MILESTONE_MAX_TASKS, Math.max(2, Math.ceil(budget / MINUTES_PER_TASK)));
  const parts = apportion(new Array(count).fill(1), budget / 5).map((steps) => Math.min(MAS_MAX_MINUTES, steps * 5));

  const pool = eligible.some((day) => !day.hasExam) ? eligible.filter((day) => !day.hasExam) : eligible;
  const left = new Map(pool.map((day) => [day.date, Math.max(0, Math.round(day.freeMinutes))]));
  const used = new Map<IsoDate, number>();
  const slots: DistributionSlot[] = [];
  for (const minutes of [...parts].sort((a, b) => b - a)) {
    const pick = [...pool].sort((a, b) => {
      const fitsA = (left.get(a.date) ?? 0) >= minutes;
      const fitsB = (left.get(b.date) ?? 0) >= minutes;
      if (fitsA !== fitsB) return fitsA ? -1 : 1;
      const usedA = used.get(a.date) ?? 0;
      const usedB = used.get(b.date) ?? 0;
      if (usedA !== usedB) return usedA - usedB;
      return (left.get(b.date) ?? 0) - (left.get(a.date) ?? 0) || a.date.localeCompare(b.date);
    })[0]!;
    slots.push({ date: pick.date, minutes });
    left.set(pick.date, (left.get(pick.date) ?? 0) - minutes);
    used.set(pick.date, (used.get(pick.date) ?? 0) + 1);
  }

  const overCapacityMinutes = [...left.values()].reduce((sum, value) => sum + Math.max(0, -value), 0);
  slots.sort((a, b) => a.date.localeCompare(b.date) || b.minutes - a.minutes);
  return { slots, reason: null, remainingMinutes: remaining, overCapacityMinutes };
}

/** A task's name when no model named it: "Ana sayfa yayında · 1/3". */
export const fallbackTaskTitle = (milestoneTitle: string, part: number, count: number): string =>
  count === 1 ? oneLine(milestoneTitle, MAS_TITLE_MAX) : `${oneLine(milestoneTitle, MAS_TITLE_MAX - 8)} · ${part}/${count}`;

/** What is kept of the model's task names: one per part, in order; the rest by the calendar's rule. */
export function nameSlots(
  slots: readonly DistributionSlot[],
  milestoneTitle: string,
  draft: MasMilestoneTasksDraft | null,
): { tasks: (DistributionSlot & { title: string })[]; named: boolean } {
  const byPart = new Map<number, string>();
  for (const entry of draft?.tasks ?? []) {
    const part = Math.round(entry.part);
    const title = oneLine(entry.title, MAS_TITLE_MAX);
    if (!Number.isFinite(part) || part < 1 || part > slots.length || byPart.has(part) || title.length < 3) continue;
    byPart.set(part, title);
  }
  const tasks = slots.map((slot, index) => ({ ...slot, title: byPart.get(index + 1) ?? fallbackTaskTitle(milestoneTitle, index + 1, slots.length) }));
  return { tasks, named: byPart.size > 0 };
}

// ---------------------------------------------------------------------------
// M1… and W1…: the same handles on the page and in the command box.
// ---------------------------------------------------------------------------

export interface HandleGoal {
  id: string;
  monthDate: IsoDate;
  createdAt: string;
  status: 'active' | 'completed' | 'archived';
}

export interface HandleMilestone {
  id: string;
  goalId: string;
  weekNumber: number;
}

/** At most this many goals get a handle: two months' worth, and then some. */
export const MAX_HANDLE_GOALS = 12;

/** The months whose goals carry handles: this one and the next. */
export const handleMonths = (today: IsoDate): [IsoDate, IsoDate] => [monthStartOf(today), addMonths(today, 1)];

/**
 * M1… for the goals of this month and the next (archived ones left out), by
 * month and then by when they were made; W1… for their milestones, goal by
 * goal and week by week. The page and mas-manage both number with this, so
 * "W2'yi günlere dağıt" means the same week on the screen and to the model.
 */
export function planHandles<G extends HandleGoal, W extends HandleMilestone>(
  goals: readonly G[],
  milestones: readonly W[],
  today: IsoDate,
): {
  goals: (G & { handle: string })[];
  milestones: (W & { handle: string; goalHandle: string })[];
  goalHandle: Map<string, string>;
  milestoneHandle: Map<string, string>;
} {
  const months = new Set(handleMonths(today));
  const ordered = goals
    .filter((goal) => goal.status !== 'archived' && months.has(monthStartOf(goal.monthDate)))
    .sort((a, b) => a.monthDate.localeCompare(b.monthDate) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .slice(0, MAX_HANDLE_GOALS)
    .map((goal, index) => ({ ...goal, handle: `M${index + 1}` }));
  const goalHandle = new Map(ordered.map((goal) => [goal.id, goal.handle]));
  const order = new Map(ordered.map((goal, index) => [goal.id, index]));
  const weeks = milestones
    .filter((milestone) => order.has(milestone.goalId))
    .sort((a, b) => order.get(a.goalId)! - order.get(b.goalId)! || a.weekNumber - b.weekNumber)
    .map((milestone, index) => ({ ...milestone, handle: `W${index + 1}`, goalHandle: goalHandle.get(milestone.goalId)! }));
  return { goals: ordered, milestones: weeks, goalHandle, milestoneHandle: new Map(weeks.map((week) => [week.id, week.handle])) };
}

/** Milestones whose week shares a day with [from, to], earliest first. */
export function milestonesOverlapping<W extends { weekStart: IsoDate; weekEnd: IsoDate }>(milestones: readonly W[], from: IsoDate, to: IsoDate): W[] {
  return milestones.filter((week) => week.weekStart <= to && week.weekEnd >= from).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}
