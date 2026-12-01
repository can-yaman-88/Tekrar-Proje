import type { MasGoal, MasProject, MasProjectStats, MasTask, MasWorkSession } from '@entities/mas';
import { describe, expect, it } from 'vitest';
import { projectCards } from './projects';

const TODAY = '2026-11-12';
const localDate = (timestamp: string) => timestamp.slice(0, 10);

const project = (id: string, over: Partial<MasProject> = {}): MasProject => ({
  id,
  title: id,
  status: 'active',
  color: null,
  createdAt: '2026-10-01T00:00:00Z',
  anchorLast: null,
  anchorNext: null,
  anchorUpdatedAt: null,
  pausedUntil: null,
  ...over,
});

const stats = (projectId: string, over: Partial<MasProjectStats> = {}): MasProjectStats => ({
  projectId,
  openCount: 0,
  doneCount: 0,
  openMinutes: 0,
  doneMinutes: 0,
  goalCount: 0,
  measuredMinutes: 0,
  unmeasuredDoneMinutes: 0,
  poolCount: 0,
  pageCount: 0,
  lastWorkedAt: null,
  ...over,
});

const goal = (id: string, projectId: string, monthDate: string): MasGoal => ({
  id,
  projectId,
  monthDate,
  title: `${id} hedefi`,
  description: null,
  targetTotalMinutes: 600,
  status: 'active',
  strategyNote: null,
  createdAt: '2026-10-01T00:00:00Z',
  milestones: [],
});

const done = (id: string, projectId: string, at: string, minutes: number): MasTask => ({
  id,
  projectId,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  title: id,
  note: null,
  scheduledDate: at.slice(0, 10),
  dueDate: null,
  estimatedMinutes: minutes,
  consumesCapacity: true,
  status: 'done',
  completedAt: at,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  createdAt: at,
});

describe('Projeler kartları', () => {
  it('aktif · dondurulmuş · tamamlanan; ayın hedefi, geçen ayın devri, haftanın ve toplamın süresi', () => {
    const projects = [
      project('okuma', { anchorLast: 'Bölüm 5' }),
      project('spor'),
      project('site', { status: 'paused', pausedUntil: '2026-11-10' }),
      project('eski', { status: 'completed' }),
    ];
    const sessions: MasWorkSession[] = [
      { id: 's', taskId: 'oku-1', projectId: 'okuma', startedAt: '2026-11-10T08:00:00Z', endedAt: '2026-11-10T08:50:00Z', minutes: 50 },
    ];
    const groups = projectCards({
      projects,
      stats: [stats('okuma', { measuredMinutes: 50, unmeasuredDoneMinutes: 120, lastWorkedAt: '2026-11-11T10:00:00Z' }), stats('spor')],
      goals: [goal('kasim', 'okuma', '2026-11-01'), goal('ekim', 'spor', '2026-10-01')],
      tasks: [done('oku-1', 'okuma', '2026-11-10T08:50:00Z', 60), done('kos', 'okuma', '2026-11-11T07:00:00Z', 30)],
      sessions,
      handles: new Map([['okuma', 'P1']]),
      today: TODAY,
      localDate,
    });
    expect(groups.active.map((card) => card.project.id)).toEqual(['okuma', 'spor']);
    expect(groups.paused.map((card) => [card.project.id, card.wakeDue])).toEqual([['site', true]]);
    expect(groups.completed.map((card) => card.project.id)).toEqual(['eski']);
    const okuma = groups.active[0]!;
    expect(okuma.month?.goal.id).toBe('kasim');
    expect(okuma.weekMinutes).toBe(80);
    expect(okuma.totalMinutes).toBe(170);
    expect(okuma.lastWorked).toBe('dün');
    expect(okuma.handle).toBe('P1');
    expect(groups.active[1]!.carry?.id).toBe('ekim');
    expect(groups.active[1]!.month).toBeNull();
  });
});
