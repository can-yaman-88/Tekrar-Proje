import type { IsoDate } from '@contracts/enums.contract';
import type { PlanInterpretation, WeeklyPlanResponse } from '@contracts/weekly-plan.contract';
import { formatLongDate, formatMinutes, formatShortDate } from '@shared/lib/date';
import type { PlanRun } from '../data/plan-runs.repository';

export interface PreviewTaskModel {
  key: string;
  title: string;
  courseLabel: string;
  minutesLabel: string | null;
  /** "Neden bu görev?" */
  reason: string;
}

export interface PreviewDayModel {
  date: IsoDate;
  title: string;
  minutesLabel: string;
  tasks: PreviewTaskModel[];
}

export interface PreviewModel {
  /** "12 görev yazılacak · 9 eski görev kalkacak" */
  headline: string;
  /** Cards already in the week that the plan leaves as they are, and plans around. */
  existing: { key: string; title: string; detail: string }[];
  interpretation: PlanInterpretation;
  courseMinutes: { label: string; minutesLabel: string; share: number }[];
  days: PreviewDayModel[];
  removed: { key: string; title: string; detail: string }[];
  notes: string[];
  canApply: boolean;
}

/** The server's preview, laid out the way the student reads a week: day by day. */
export function buildPreview(result: WeeklyPlanResponse): PreviewModel {
  const byDay = new Map<IsoDate, PreviewTaskModel[]>();
  result.tasks.forEach((task, index) => {
    const list = byDay.get(task.dueDate) ?? [];
    list.push({
      key: `${task.dueDate}:${index}`,
      title: task.title,
      courseLabel: task.courseLabel,
      minutesLabel: task.estimatedMinutes === null ? null : formatMinutes(task.estimatedMinutes),
      reason: task.reason,
    });
    byDay.set(task.dueDate, list);
  });

  const days = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, tasks]) => {
      const minutes = result.tasks
        .filter((task) => task.dueDate === date)
        .reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);
      return { date, title: formatLongDate(date), minutesLabel: formatMinutes(minutes), tasks };
    });

  const totalMinutes = result.courseMinutes.reduce((sum, row) => sum + row.minutes, 0);
  const parts = [`${result.tasks.length} görev ${result.mode === 'add' ? 'eklenecek' : 'yazılacak'}`];
  if (result.removed.length > 0) parts.push(`${result.removed.length} eski görev kalkacak`);
  if (result.mode === 'add') parts.push('mevcut görevlere dokunulmuyor');

  return {
    headline:
      result.status === 'empty' ? 'Planlanacak yeni bir şey çıkmadı; hafta olduğu gibi kalır.' : parts.join(' · '),
    existing: result.existing.map((task, index) => ({
      key: `${task.dueDate}:${index}`,
      title: task.title,
      detail: `${task.courseLabel} · ${formatShortDate(task.dueDate)}`,
    })),
    interpretation: result.interpretation,
    courseMinutes: result.courseMinutes.map((row) => ({
      label: row.courseLabel,
      minutesLabel: formatMinutes(row.minutes),
      share: totalMinutes === 0 ? 0 : row.minutes / totalMinutes,
    })),
    days,
    removed: result.removed.map((task, index) => ({
      key: `${task.dueDate}:${index}`,
      title: task.title,
      detail: `${task.courseLabel} · ${formatShortDate(task.dueDate)}`,
    })),
    notes: result.notes,
    canApply:
      result.status === 'preview' && result.runId !== null && (result.tasks.length > 0 || result.removed.length > 0),
  };
}

export interface RunCardModel {
  id: string;
  title: string;
  request: string;
  countsLabel: string;
  lines: string[];
  isReverted: boolean;
  canRevert: boolean;
  /** Later plans of the same days that the undo takes back too. */
  laterRuns: number;
}

const rangeLabel = (run: PlanRun): string =>
  (run.day !== null
    ? `${formatLongDate(run.day)} (tek gün)`
    : `${formatShortDate(run.weekStart)} – ${formatShortDate(run.weekEnd)} haftası`) +
  (run.mode === 'add' ? ' · üstüne eklendi' : '');

const overlaps = (a: PlanRun, b: PlanRun): boolean => {
  const aFrom = a.day ?? a.weekStart;
  const aTo = a.day ?? a.weekEnd;
  const bFrom = b.day ?? b.weekStart;
  const bTo = b.day ?? b.weekEnd;
  return aFrom <= bTo && bFrom <= aTo;
};

/**
 * Plans applied after this one on any of the same days. Undoing this plan
 * undoes them first — the server does the same; this only says so up front.
 */
export function laterOverlapping(run: PlanRun, runs: readonly PlanRun[]): PlanRun[] {
  if (run.appliedAt === null) return [];
  const appliedAt = run.appliedAt;
  return runs.filter(
    (other) =>
      other.id !== run.id &&
      other.status === 'applied' &&
      other.appliedAt !== null &&
      other.appliedAt > appliedAt &&
      overlaps(run, other),
  );
}

export function buildRunCard(run: PlanRun, runs: readonly PlanRun[]): RunCardModel {
  const counts = [`${run.summary.tasks} görev`];
  if (run.summary.removed.length > 0) counts.push(`${run.summary.removed.length} eski görevin yerine`);
  if (run.summary.courseMinutes.length > 0) {
    counts.push(run.summary.courseMinutes.map((row) => `${row.courseLabel} ${formatMinutes(row.minutes)}`).join(', '));
  }
  return {
    id: run.id,
    title: rangeLabel(run),
    request: run.requestText ?? (run.source === 'auto' ? 'Pazartesi otomatik planı' : 'İsteksiz plan'),
    countsLabel: counts.join(' · '),
    lines: run.interpretation.lines,
    isReverted: run.status === 'reverted',
    canRevert: run.status === 'applied',
    laterRuns: run.status === 'applied' ? laterOverlapping(run, runs).length : 0,
  };
}

/** Requests the student wrote before, newest first, each once: one tap to say it again. */
export function recentRequests(runs: readonly PlanRun[], limit = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const run of runs) {
    const text = run.requestText?.trim();
    if (!text || seen.has(text.toLocaleLowerCase('tr-TR'))) continue;
    seen.add(text.toLocaleLowerCase('tr-TR'));
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}
