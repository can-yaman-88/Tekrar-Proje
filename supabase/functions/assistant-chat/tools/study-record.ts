// What the student actually did, measured — the numbers behind every
// telemetry card. Pure functions over rows already read: capacity against
// time really studied, estimates against real minutes, pace towards an exam,
// weak spots, and work against the time left. The planners' own domain code
// decides what a day can hold and when a topic is ready; nothing here is a
// second opinion on that.
import type {
  TelemetryDay,
  TelemetryEstimate,
  WeakSpotReason,
} from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate, StudyStep, TaskStatus, TaskType } from '../../_shared/contracts/enums.contract.ts';
import { ASSUMED_TASK_MINUTES, type CapacityProfile, localDateIn } from '../../_shared/domain/capacity.ts';
import { plannedMinutesByDay } from '../../_shared/domain/day-work.ts';
import { addDays, diffInDays, isoWeekday } from '../../_shared/domain/dates.ts';
import { type AppModuleId, isModuleOpen } from '../../_shared/domain/modules.ts';
import { buildCourseProgress, type CourseProgress, type ProgressTopic } from '../../_shared/domain/progress.ts';
import { WEAK_ACCURACY } from '../../_shared/domain/spaced-repetition.ts';
import { effectiveLoopSteps, isLoopFinished, loopFinishedOn, loopStepsOf } from '../../_shared/domain/study-loop.ts';
import type { StudyStyle } from '../../_shared/domain/study-style.ts';

/** A task as the record reads it: every status, every day. */
export interface RecordTask {
  id: string;
  topicId: string;
  parentTaskId: string | null;
  type: TaskType;
  status: TaskStatus;
  title: string;
  dueDate: IsoDate;
  estimatedMinutes: number | null;
  completedAt: string | null;
  completedCount: number;
  correctCount: number | null;
  scorePassed?: boolean | null;
  source: string;
  /** Extra work counts for no loop step. */
  isExtra?: boolean;
}

/** A stopwatch reading: the app's task timer or the Focus Timer. */
export interface RecordSession {
  taskId: string | null;
  courseId: string | null;
  topicId: string | null;
  startedAt: string;
  minutes: number;
  origin: 'task' | 'focus';
}

export interface RecordTopic {
  id: string;
  courseId: string;
  title: string;
  weekNumber: number | null;
  position: number;
  easeFactor: number;
  repetitions: number;
  nextReviewOn: IsoDate | null;
  /** Steps kept from finished tasks the student removed (keepLoop): done. Skipped steps are not. */
  loopPreservedSteps?: readonly string[] | null;
  /** topics.loop_style: the study style it was finished under, when the student has changed style since. */
  loopStyle?: string | null;
}

export interface RecordExam {
  id: string;
  courseId: string;
  title: string;
  examDate: IsoDate;
  topicIds: readonly string[];
}

export interface StudyRecord {
  today: IsoDate;
  timeZone: string;
  capacity: CapacityProfile;
  tasks: readonly RecordTask[];
  sessions: readonly RecordSession[];
  topics: readonly RecordTopic[];
  courses: readonly { id: string; label: string; rubricMd?: string | null; rubricUpdatedAt?: string | null }[];
  exams: readonly RecordExam[];
  openMistakes: readonly { id: string; topicId: string; body: string }[];
  /**
   * Per course: topics left out of `topics` (out of the study loop), and how
   * many of them have no week. Said out loud so "0/0 konu" never reads as
   * "nothing left" (bug report H9).
   */
  uncountedTopics?: Readonly<Record<string, { count: number; weekless: number }>>;
  /** Days with a budget of their own ("17–20 Aralık 60 dk"), standing (H6). */
  dateBudgets?: Readonly<Record<IsoDate, number>>;
  /** How the student studies a topic (profiles.study_style): when a loop counts as finished. */
  studyStyle?: StudyStyle;
  /** The parts the student turned off: the views leave out what belongs to them. */
  hiddenModules?: readonly AppModuleId[];
}

/** "6 konu sayılmadı (6 tanesinin haftası yok, döngü dışında)." — or null when every topic counts. */
export function uncountedNote(record: StudyRecord, courseId: string): string | null {
  const left = record.uncountedTopics?.[courseId];
  if (!left || left.count === 0) return null;
  const weekless = left.weekless > 0 ? `${left.weekless} tanesinin haftası yok, ` : '';
  return `${left.count} konu sayılmadı (${weekless}çalışma döngüsünde değil).`;
}

const OPEN: ReadonlySet<TaskStatus> = new Set(['pending', 'in_progress']);
/** The web's own line for a topic that keeps slipping (entities/topic: WEAK_EASE). */
export const WEAK_EASE = 2.2;
/** A finished topic whose review comes this soon is fading. */
const FADING_DAYS = 3;
const RECENT_FAILURE_DAYS = 30;

/** Containers carry no work of their own: their steps do. */
export function containerIds(tasks: readonly RecordTask[]): Set<string> {
  return new Set(tasks.flatMap((task) => (task.parentTaskId === null ? [] : [task.parentTaskId])));
}

/**
 * A day's budget as the planners see it: the day's own number when the
 * student gave one (H6), otherwise its weekday's; a closed day is worth nothing.
 */
export function budgetOn(capacity: CapacityProfile, date: IsoDate, dateBudgets?: Readonly<Record<IsoDate, number>>): number {
  return dateBudgets?.[date] ?? capacity.minutesByWeekday[isoWeekday(date)] ?? 0;
}

/**
 * Minutes really studied on each day: every stopwatch reading on the day it
 * started, and each finished task nobody timed at its estimate, on the day it
 * was finished — the same reading the capacity is learned from.
 */
export function studiedByDay(record: StudyRecord): Map<IsoDate, number> {
  const byDay = new Map<IsoDate, number>();
  const add = (day: IsoDate, minutes: number) => byDay.set(day, (byDay.get(day) ?? 0) + minutes);
  const timed = new Set(record.sessions.flatMap((session) => (session.taskId === null ? [] : [session.taskId])));
  for (const session of record.sessions) add(localDateIn(session.startedAt, record.timeZone), session.minutes);
  const containers = containerIds(record.tasks);
  for (const task of record.tasks) {
    if (task.status !== 'completed' || task.completedAt === null) continue;
    if (containers.has(task.id) || timed.has(task.id)) continue;
    add(localDateIn(task.completedAt, record.timeZone), task.estimatedMinutes ?? ASSUMED_TASK_MINUTES);
  }
  return byDay;
}

/**
 * Minutes each day holds (_shared/domain/day-work.ts): open work on its due
 * date, finished work on the day it was finished; containers, rescheduled and
 * skipped work count nowhere. The same rule as get_state's DAYS and the board.
 */
export function plannedByDay(record: StudyRecord): Map<IsoDate, number> {
  // No assumed minutes here: get_state and the board count an unestimated task
  // as 0 too, so all three screens show the same number for a day.
  return plannedMinutesByDay(record.tasks, (timestamp) => localDateIn(timestamp, record.timeZone));
}

/** Capacity, plan and real minutes for each day from `from` to `to`. */
export function capacityDays(record: StudyRecord, from: IsoDate, to: IsoDate): TelemetryDay[] {
  const studied = studiedByDay(record);
  const planned = plannedByDay(record);
  const days: TelemetryDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    days.push({
      date,
      capacityMinutes: budgetOn(record.capacity, date, record.dateBudgets),
      plannedMinutes: planned.get(date) ?? 0,
      actualMinutes: date > record.today ? 0 : (studied.get(date) ?? 0),
    });
  }
  return days;
}

/** Where the capacity numbers came from, in one sentence. */
export function capacityNote(capacity: CapacityProfile): string {
  const names = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const by = (source: string) => capacity.days.filter((day) => day.source === source).map((day) => names[day.weekday - 1]);
  const parts: string[] = [];
  if (by('learned').length > 0) parts.push(`${by('learned').join(', ')} senin geçmişinden öğrenildi`);
  if (by('override').length > 0) parts.push(`${by('override').join(', ')} senin girdiğin değer`);
  if (by('general').length > 0) parts.push(`${by('general').join(', ')} genel ortalaman`);
  if (by('default').length > 0) parts.push(`${by('default').join(', ')} varsayılan`);
  if (by('blocked').length > 0) parts.push(`${by('blocked').join(', ')} kapalı`);
  const history =
    capacity.historyDays > 0
      ? `Son ${capacity.historyDays} günün ${capacity.activeDays} aktif günü okundu; eski haftalar 0,85 katsayıyla azalır. `
      : 'Henüz geçmiş yok; günler varsayılanla planlanıyor. ';
  return `${history}${parts.join('; ')}.`;
}

/**
 * Estimate against the stopwatch, per kind of task: only finished tasks that
 * were both estimated and timed say anything about how good the estimates are.
 */
export function estimateAccuracy(
  record: StudyRecord,
  since: IsoDate,
  label: (type: TaskType) => string,
): TelemetryEstimate[] {
  const timed = new Map<string, number>();
  for (const session of record.sessions) {
    if (session.taskId !== null) timed.set(session.taskId, (timed.get(session.taskId) ?? 0) + session.minutes);
  }
  const byType = new Map<TaskType, { estimated: number; actual: number; samples: number }>();
  for (const task of record.tasks) {
    if (task.status !== 'completed' || task.completedAt === null || task.estimatedMinutes === null) continue;
    if (localDateIn(task.completedAt, record.timeZone) < since) continue;
    const actual = timed.get(task.id);
    if (actual === undefined || actual <= 0) continue;
    const entry = byType.get(task.type) ?? { estimated: 0, actual: 0, samples: 0 };
    entry.estimated += task.estimatedMinutes;
    entry.actual += actual;
    entry.samples++;
    byType.set(task.type, entry);
  }
  return [...byType]
    .map(([taskType, entry]) => ({
      taskType,
      label: label(taskType),
      estimatedMinutes: Math.round(entry.estimated / entry.samples),
      actualMinutes: Math.round(entry.actual / entry.samples),
      samples: entry.samples,
    }))
    .sort((a, b) => b.samples - a.samples);
}

/** Each topic as the progress screen reads it: loop steps, first finish, scores, failures, open mistakes. */
export function progressTopics(record: StudyRecord): Map<string, ProgressTopic & { accuracyCorrect: number; accuracyAttempted: number }> {
  const steps = new Map<string, Set<StudyStep>>();
  const firstDone = new Map<string, Map<StudyStep, IsoDate>>();
  const failures = new Map<string, number>();
  const latest = new Map<string, { at: string; accuracy: number }>();
  const scored = new Map<string, { correct: number; attempted: number }>();
  const recentFrom = addDays(record.today, -RECENT_FAILURE_DAYS);
  for (const task of record.tasks) {
    if (task.status === 'failed') {
      if (task.dueDate >= recentFrom) failures.set(task.topicId, (failures.get(task.topicId) ?? 0) + 1);
      continue;
    }
    if (task.status !== 'completed') continue;
    if (task.scorePassed === false && task.dueDate >= recentFrom) {
      failures.set(task.topicId, (failures.get(task.topicId) ?? 0) + 1);
    }
    if (task.correctCount !== null && task.completedCount > 0) {
      const sum = scored.get(task.topicId) ?? { correct: 0, attempted: 0 };
      sum.correct += task.correctCount;
      sum.attempted += task.completedCount;
      scored.set(task.topicId, sum);
      const current = latest.get(task.topicId);
      if (task.completedAt !== null && (!current || task.completedAt > current.at)) {
        latest.set(task.topicId, { at: task.completedAt, accuracy: Math.min(1, task.correctCount / task.completedCount) });
      }
    }
    const done = loopStepsOf(task);
    if (done.length === 0) continue;
    const set = steps.get(task.topicId) ?? new Set<StudyStep>();
    const first = firstDone.get(task.topicId) ?? new Map<StudyStep, IsoDate>();
    const day = task.completedAt ? localDateIn(task.completedAt, record.timeZone) : null;
    for (const step of done) {
      set.add(step);
      const earlier = first.get(step);
      if (day !== null && (earlier === undefined || day < earlier)) first.set(step, day);
    }
    steps.set(task.topicId, set);
    firstDone.set(task.topicId, first);
  }
  const mistakes = new Map<string, number>();
  for (const mistake of record.openMistakes) mistakes.set(mistake.topicId, (mistakes.get(mistake.topicId) ?? 0) + 1);

  return new Map(
    record.topics.map((topic) => [
      topic.id,
      {
        id: topic.id,
        completedSteps: [...effectiveLoopSteps(steps.get(topic.id) ?? [], topic.loopPreservedSteps)],
        loopStyle: topic.loopStyle,
        finishedOn: loopFinishedOn(firstDone.get(topic.id) ?? new Map(), record.studyStyle, topic.loopStyle),
        easeFactor: topic.easeFactor,
        repetitions: topic.repetitions,
        nextReviewOn: topic.nextReviewOn,
        recentFailures: failures.get(topic.id) ?? 0,
        lastAccuracy: latest.get(topic.id)?.accuracy ?? null,
        openMistakes: mistakes.get(topic.id) ?? 0,
        accuracyCorrect: scored.get(topic.id)?.correct ?? 0,
        accuracyAttempted: scored.get(topic.id)?.attempted ?? 0,
      },
    ]),
  );
}

/** Every course against its next exam — the progress screen's verdicts. */
export function courseProgress(record: StudyRecord): CourseProgress[] {
  const topics = progressTopics(record);
  return record.courses.map((course) => {
    const own = record.topics.filter((topic) => topic.courseId === course.id);
    const next = record.exams
      .filter((exam) => exam.courseId === course.id && exam.examDate >= record.today)
      .sort((a, b) => a.examDate.localeCompare(b.examDate))[0];
    let correct = 0;
    let attempted = 0;
    for (const topic of own) {
      correct += topics.get(topic.id)?.accuracyCorrect ?? 0;
      attempted += topics.get(topic.id)?.accuracyAttempted ?? 0;
    }
    return buildCourseProgress(
      {
        courseId: course.id,
        courseLabel: course.label,
        topics: own.flatMap((topic) => {
          const progress = topics.get(topic.id);
          return progress ? [progress] : [];
        }),
        nextExam: next ? { title: next.title, date: next.examDate, topicIds: next.topicIds } : null,
        accuracy: attempted > 0 ? { correct, attempted } : null,
      },
      record.today,
      record.studyStyle,
    );
  });
}

/** What a finished topic has cost this student, on average: the "+X dk" simulator's unit. */
export function minutesPerFinishedTopic(record: StudyRecord, courseId: string | null): number | null {
  const topics = progressTopics(record);
  const finished = new Set(
    record.topics
      .filter(
        (topic) =>
          (courseId === null || topic.courseId === courseId) &&
          isLoopFinished(topics.get(topic.id)?.completedSteps ?? [], record.studyStyle, topic.loopStyle),
      )
      .map((topic) => topic.id),
  );
  if (finished.size === 0) return null;
  const timed = new Map<string, number>();
  for (const session of record.sessions) {
    if (session.taskId !== null) timed.set(session.taskId, (timed.get(session.taskId) ?? 0) + session.minutes);
  }
  const containers = containerIds(record.tasks);
  let minutes = 0;
  for (const task of record.tasks) {
    if (task.status !== 'completed' || !finished.has(task.topicId) || containers.has(task.id)) continue;
    // Reviews and mixed sets come after the loop; they are not what learning the topic took.
    if (loopStepsOf(task).length === 0) continue;
    minutes += timed.get(task.id) ?? task.estimatedMinutes ?? ASSUMED_TASK_MINUTES;
  }
  return Math.round(minutes / finished.size);
}

/** Free minutes a day, on average, from today to the day before `until`: each day's budget less the open work on it. */
export function freeMinutesPerDay(record: StudyRecord, until: IsoDate): number {
  const openPlanned = new Map<IsoDate, number>();
  const containers = containerIds(record.tasks);
  for (const task of record.tasks) {
    if (!OPEN.has(task.status) || containers.has(task.id)) continue;
    openPlanned.set(task.dueDate, (openPlanned.get(task.dueDate) ?? 0) + (task.estimatedMinutes ?? ASSUMED_TASK_MINUTES));
  }
  let total = 0;
  let days = 0;
  for (let date = record.today; date < until; date = addDays(date, 1)) {
    total += Math.max(0, budgetOn(record.capacity, date, record.dateBudgets) - (openPlanned.get(date) ?? 0));
    days++;
  }
  return days === 0 ? 0 : Math.round(total / days);
}

export interface WeakSpot {
  topic: RecordTopic;
  reasons: WeakSpotReason[];
  accuracy: number | null;
  overdueDays: number | null;
  mistakes: { id: string; body: string }[];
}

/**
 * Topics that need attention, and why: open mistakes, a last score under
 * 60 %, an ease factor that keeps falling, a review gone overdue, a finished
 * topic about to be forgotten. Most reasons first, then the lowest ease.
 */
export function weakSpots(record: StudyRecord, filter: { courseId: string | null; topicId: string | null }): WeakSpot[] {
  const topics = progressTopics(record);
  const bookOpen = isModuleOpen(record.hiddenModules ?? [], 'notebook');
  const reviewsOpen = isModuleOpen(record.hiddenModules ?? [], 'spaced_review');
  const spots: WeakSpot[] = [];
  for (const topic of record.topics) {
    if (filter.courseId !== null && topic.courseId !== filter.courseId) continue;
    if (filter.topicId !== null && topic.id !== filter.topicId) continue;
    const progress = topics.get(topic.id);
    const finished = isLoopFinished(progress?.completedSteps ?? [], record.studyStyle, topic.loopStyle);
    const mistakes = bookOpen ? record.openMistakes.filter((mistake) => mistake.topicId === topic.id) : [];
    const accuracy = progress?.lastAccuracy ?? null;
    const reasons: WeakSpotReason[] = [];
    if (mistakes.length > 0) reasons.push('open_mistakes');
    if (accuracy !== null && accuracy < WEAK_ACCURACY) reasons.push('low_accuracy');
    if (topic.easeFactor < WEAK_EASE) reasons.push('ease_drop');
    let overdueDays: number | null = null;
    if (reviewsOpen && finished && topic.nextReviewOn !== null) {
      const until = diffInDays(record.today, topic.nextReviewOn);
      if (until < 0) {
        reasons.push('review_overdue');
        overdueDays = -until;
      } else if (until <= FADING_DAYS) {
        reasons.push('fading');
      }
    }
    if (reasons.length === 0) continue;
    spots.push({ topic, reasons, accuracy, overdueDays, mistakes: mistakes.map(({ id, body }) => ({ id, body })) });
  }
  const weight = (spot: WeakSpot) =>
    spot.reasons.filter((reason) => reason !== 'fading').length * 10 + (spot.reasons.includes('fading') ? 1 : 0);
  return spots.sort((a, b) => weight(b) - weight(a) || a.topic.easeFactor - b.topic.easeFactor);
}

export interface WorkloadItem {
  task: RecordTask;
  minutes: number;
  daysLate: number;
}

/**
 * Open work due by `until` — late work included — against the time the
 * days from today to `until` can hold. A positive gap is what does not fit.
 */
export function workload(record: StudyRecord, until: IsoDate): {
  items: WorkloadItem[];
  workMinutes: number;
  freeMinutes: number;
  gapMinutes: number;
} {
  const containers = containerIds(record.tasks);
  const items = record.tasks
    .filter((task) => OPEN.has(task.status) && !containers.has(task.id) && task.dueDate <= until)
    .map((task) => ({
      task,
      minutes: task.estimatedMinutes ?? ASSUMED_TASK_MINUTES,
      daysLate: diffInDays(task.dueDate, record.today),
    }))
    .sort((a, b) => a.task.dueDate.localeCompare(b.task.dueDate) || a.task.title.localeCompare(b.task.title, 'tr'));
  const workMinutes = items.reduce((sum, item) => sum + item.minutes, 0);
  let freeMinutes = 0;
  for (let date = record.today; date <= until; date = addDays(date, 1)) freeMinutes += budgetOn(record.capacity, date, record.dateBudgets);
  return { items, workMinutes, freeMinutes, gapMinutes: workMinutes - freeMinutes };
}
