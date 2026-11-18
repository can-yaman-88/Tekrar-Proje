import { describe, expect, it } from 'vitest';
import type { PlanRun } from '../data/plan-runs.repository';
import { buildRunCard, laterOverlapping } from './planViewModels';

const run = (over: Partial<PlanRun> = {}): PlanRun => ({
  id: 'r1',
  weekStart: '2026-10-05',
  weekEnd: '2026-10-11',
  day: null,
  source: 'manual',
  mode: 'replace',
  status: 'applied',
  requestText: 'diferansiyele ağırlık ver',
  interpretation: { lines: ['Ağırlık verilen: MAT 201.'], standing: [], warnings: [] },
  summary: { tasks: 12, removed: [], kept: 0, courseMinutes: [], notes: [] },
  appliedAt: '2026-10-05T08:00:00Z',
  revertedAt: null,
  ...over,
});

describe('geçmiş', () => {
  it('aynı günlere sonradan uygulanan plan, geri almada önce gider', () => {
    const first = run();
    const later = run({ id: 'r2', appliedAt: '2026-10-06T08:00:00Z', day: '2026-10-08' });
    const otherWeek = run({ id: 'r3', weekStart: '2026-10-12', weekEnd: '2026-10-18', appliedAt: '2026-10-07T08:00:00Z' });
    const undone = run({ id: 'r4', status: 'reverted', appliedAt: '2026-10-06T09:00:00Z' });
    expect(laterOverlapping(first, [first, later, otherWeek, undone]).map((r) => r.id)).toEqual(['r2']);
    expect(buildRunCard(first, [first, later, otherWeek, undone]).laterRuns).toBe(1);
  });

  it('üstüne eklenen plan geçmişte öyle anılır', () => {
    expect(buildRunCard(run({ mode: 'add' }), []).title).toContain('üstüne eklendi');
  });

  it('otomatik plan isteği olmadan da tanınır', () => {
    expect(buildRunCard(run({ source: 'auto', requestText: null }), []).request).toBe('Pazartesi otomatik planı');
  });
});
