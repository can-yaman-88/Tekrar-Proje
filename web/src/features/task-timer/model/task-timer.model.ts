import type { IsoDate } from '@contracts/enums.contract';
import { coachStepOf, debriefTrigger } from '@domain/session-coach';
import type { PendingDebrief } from '@entities/session-coach';
import type { Task } from '@entities/task';
import { sumMinutes, type SessionClock, type TaskSession } from '@entities/task-session';
import { formatMinutes, formatShortDate, localDateOf } from '@shared/lib/date';

/** Minutes offered as one-tap manual entries. */
export const QUICK_MINUTES = [15, 25, 45] as const;
/** The same ceiling the stopwatch and the server use. */
export const MAX_MANUAL_MINUTES = 240;

export const CLOCK_LABEL: Record<SessionClock, string> = {
  stopwatch: 'Zamanlayıcı',
  focus_timer: 'Focus Timer',
};

export interface SessionRowModel {
  id: string;
  clock: SessionClock;
  /** "2 Eki 14:05" */
  whenLabel: string;
  minutesLabel: string;
  /** "Focus Timer · Feynman sayfası" — the step, for a group task. */
  detail: string;
}

export interface StepTimeModel {
  id: string;
  title: string;
  minutesLabel: string;
  isDone: boolean;
  /** The clock is running for this step now. */
  isRunning: boolean;
}

/** Something the clock can run for: a group task itself, or one of its steps. */
export interface TimerTarget {
  id: string;
  title: string;
  isDone: boolean;
}

export interface EstimateModel {
  /** 0–1 (capped) for the bar. */
  ratio: number;
  isOver: boolean;
  /** "45 dk tahminin 38 dk'sı geçti · 7 dk kaldı" */
  label: string;
}

const hhmm = (iso: string): string => {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

export function sessionRow(session: TaskSession, stepTitles: ReadonlyMap<string, string>): SessionRowModel {
  const step = stepTitles.get(session.taskId);
  return {
    id: session.id,
    clock: session.clock,
    whenLabel: `${formatShortDate(localDateOf(session.startedAt))} ${hhmm(session.startedAt)}`,
    minutesLabel: formatMinutes(session.minutes ?? 0),
    detail: [CLOCK_LABEL[session.clock], step].filter(Boolean).join(' · '),
  };
}

/**
 * Measured time against the estimate, in words. While the work is open it
 * says what is left; once it is finished it says how the estimate held up —
 * the number the planner learns from.
 */
export function estimateModel(measured: number, estimate: number | null, isOpen: boolean): EstimateModel | null {
  if (!estimate || estimate <= 0) return null;
  const diff = measured - estimate;
  const isOver = diff > 0;
  let label: string;
  if (measured === 0) {
    label = `Tahmin ${formatMinutes(estimate)}; henüz süre ölçülmedi.`;
  } else if (isOpen) {
    label = isOver
      ? `Tahmin ${formatMinutes(estimate)}, ${formatMinutes(measured)} çalışıldı — ${formatMinutes(diff)} aştı.`
      : `Tahmin ${formatMinutes(estimate)}, ${formatMinutes(measured)} çalışıldı — ${formatMinutes(-diff)} kaldı.`;
  } else if (Math.abs(diff) < 5) {
    label = `Tahmin ${formatMinutes(estimate)}, gerçek ${formatMinutes(measured)} — tahmin tuttu.`;
  } else {
    label = isOver
      ? `Tahmin ${formatMinutes(estimate)}, gerçek ${formatMinutes(measured)} — ${formatMinutes(diff)} daha uzun sürdü.`
      : `Tahmin ${formatMinutes(estimate)}, gerçek ${formatMinutes(measured)} — ${formatMinutes(-diff)} daha kısa sürdü.`;
  }
  return { ratio: Math.min(1, measured / estimate), isOver, label };
}

/** Parses a typed minute count; null when it is not a usable entry. */
export function parseManualMinutes(text: string): number | null {
  const value = Number.parseInt(text.trim(), 10);
  return Number.isFinite(value) && value >= 1 && value <= MAX_MANUAL_MINUTES ? value : null;
}

/** What the clock ran for: a group, one of its steps, or an ordinary task. */
export interface TimedWork {
  /** The task the page is about (the group, for a step). */
  task: Task;
  /** Its steps; empty for an ordinary task. */
  steps: readonly Task[];
  /** The task or step the clock ran for. */
  targetId: string;
}

/** The estimate of what the clock ran for: a group's is its steps' total, when they share it out. */
export function targetEstimate({ task, steps, targetId }: TimedWork): number | null {
  const step = steps.find((candidate) => candidate.id === targetId);
  if (step) return step.estimatedMinutes;
  if (steps.length > 0) return steps.reduce((sum, item) => sum + (item.estimatedMinutes ?? 0), 0) || task.estimatedMinutes;
  return task.estimatedMinutes;
}

/** Minutes measured on what the clock ran for, before this session: a step's own, else everything. */
export function measuredBefore({ steps, targetId }: TimedWork, closed: readonly TaskSession[]): number {
  const step = steps.find((candidate) => candidate.id === targetId);
  return sumMinutes(step ? closed.filter((session) => session.taskId === step.id) : closed);
}

/**
 * Whether stopping the clock asks the Yarış Mühendisi question, and with
 * what: the work it ran for, the minutes, why. Null when the session neither
 * crossed its estimate nor left the work unfinished.
 */
export function debriefForStop(
  work: TimedWork,
  closed: readonly TaskSession[],
  sessionMinutes: number,
  context: { key: string; on: IsoDate },
): PendingDebrief | null {
  const { task, steps, targetId } = work;
  const step = steps.find((candidate) => candidate.id === targetId) ?? null;
  const target = step ?? task;
  const estimate = targetEstimate(work);
  const before = measuredBefore(work, closed);
  const done = target.status === 'completed';
  const trigger = debriefTrigger({ estimate, before, session: sessionMinutes, done });
  if (trigger === null) return null;
  return {
    key: context.key,
    taskId: target.id,
    pageTaskId: task.id,
    title: target.title,
    groupTitle: step ? task.title : null,
    topicId: task.topic.id,
    topicTitle: task.topic.title,
    courseLabel: task.course.code ?? task.course.name,
    step: coachStepOf(target.type, target.source),
    estimate,
    actual: before + Math.max(0, Math.round(sessionMinutes)),
    session: Math.max(0, Math.round(sessionMinutes)),
    trigger,
    done,
    on: context.on,
  };
}

/** What Kokpit shows about the work the clock is about to run for. */
export interface BriefingTarget {
  id: string;
  title: string;
  /** The group, when it is a step. */
  groupTitle: string | null;
  /** "Concepts", "Feynman", "Sınav", "Sınav · ileri seviye", "Ödev"… */
  typeLabel: string;
  estimate: number | null;
  /** Measured on it so far. */
  measured: number;
  topicId: string;
  topicTitle: string;
  courseLabel: string;
}

/** Most the briefing shows as chips; the rest are on the task page. */
export const BRIEFING_MATERIALS = 6;
