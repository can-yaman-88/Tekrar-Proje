import { formatLongDate, formatMinutes, formatShortDate } from '@shared/lib/date';
import type { PlanRun } from '../data/plan-runs.repository';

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
