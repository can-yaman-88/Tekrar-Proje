import { describe, expect, it } from 'vitest';
import type { Task } from '@entities/task';
import type { TaskSession } from '@entities/task-session';
import { debriefForStop, estimateModel, measuredBefore, parseManualMinutes, sessionRow, targetEstimate } from './task-timer.model';

describe('estimateModel', () => {
  it('açık görevde kalan süreyi söyler', () => {
    const view = estimateModel(30, 45, true);
    expect(view?.ratio).toBeCloseTo(30 / 45);
    expect(view?.isOver).toBe(false);
    expect(view?.label).toContain('15 dk kaldı');
  });

  it('aşınca uyarır ve çubuğu doldurur', () => {
    const view = estimateModel(70, 45, true);
    expect(view?.ratio).toBe(1);
    expect(view?.isOver).toBe(true);
    expect(view?.label).toContain('25 dk aştı');
  });

  it('kapanmış görevde tahminin tutup tutmadığını söyler', () => {
    expect(estimateModel(47, 45, false)?.label).toContain('tahmin tuttu');
    expect(estimateModel(80, 45, false)?.label).toContain('35 dk daha uzun sürdü');
    expect(estimateModel(20, 45, false)?.label).toContain('25 dk daha kısa sürdü');
  });

  it('tahmin yoksa bir şey göstermez', () => {
    expect(estimateModel(30, null, true)).toBeNull();
    expect(estimateModel(30, 0, true)).toBeNull();
  });
});

describe('parseManualMinutes', () => {
  it('1–240 arasını kabul eder', () => {
    expect(parseManualMinutes('35')).toBe(35);
    expect(parseManualMinutes(' 240 ')).toBe(240);
    expect(parseManualMinutes('0')).toBeNull();
    expect(parseManualMinutes('241')).toBeNull();
    expect(parseManualMinutes('')).toBeNull();
  });
});

describe('sessionRow', () => {
  it('saati, kaynağı ve grup adımını yazar', () => {
    const row = sessionRow(
      {
        id: 's1',
        taskId: 'step',
        startedAt: '2026-10-02T14:05:00',
        endedAt: '2026-10-02T14:45:00',
        minutes: 40,
        clock: 'focus_timer',
      },
      new Map([['step', 'Feynman sayfası']]),
    );
    expect(row.whenLabel).toContain('14:05');
    expect(row.minutesLabel).toBe('40 dk');
    expect(row.detail).toBe('Focus Timer · Feynman sayfası');
  });
});

const makeTask = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  type: 'quiz',
  title: 'Carnot · 10 soru',
  instructions: null,
  targetCount: null,
  completedCount: 0,
  correctCount: null,
  estimatedMinutes: 30,
  dueDate: '2026-10-22',
  startsOn: null,
  dayAllocations: null,
  parentTaskId: null,
  status: 'pending',
  confidenceLevel: null,
  source: 'ai_weekly_plan',
  isPriority: false,
  pinned: false,
  completedAt: null,
  planReason: null,
  topic: { id: 'topic-1', title: 'Carnot çevrimi' },
  course: { id: 'course-1', name: 'Termodinamik', code: 'TERM201', colorHex: null },
  attachmentCount: 0,
  ...over,
});
const closedSession = (taskId: string, minutes: number): TaskSession => ({
  id: `s-${taskId}-${minutes}`,
  taskId,
  startedAt: '2026-10-22T10:00:00Z',
  endedAt: '2026-10-22T11:00:00Z',
  minutes,
  clock: 'stopwatch',
});
const context = { key: 'stop-1', on: '2026-10-22' };

describe('debriefForStop', () => {
  it('tahmini açıkça aşan oturum soruyu açar', () => {
    const debrief = debriefForStop({ task: makeTask({ status: 'completed' }), steps: [], targetId: 'task-1' }, [], 52, context);
    expect(debrief).toMatchObject({ trigger: 'overrun', estimate: 30, actual: 52, session: 52, done: true, step: 'quiz', courseLabel: 'TERM201' });
  });

  it('yarım kalan iş, gerçek bir oturumdan sonra sorar; yanlış başlatma sormaz', () => {
    const task = makeTask();
    expect(debriefForStop({ task, steps: [], targetId: task.id }, [], 20, context)?.trigger).toBe('unfinished');
    expect(debriefForStop({ task, steps: [], targetId: task.id }, [], 3, context)).toBeNull();
    expect(debriefForStop({ task: makeTask({ status: 'completed' }), steps: [], targetId: task.id }, [], 25, context)).toBeNull();
  });

  it('önceki oturumlar sayılır: çizgiyi geçen oturum sorar, zaten aşılmışsa yeniden sormaz', () => {
    const task = makeTask({ status: 'completed' });
    expect(debriefForStop({ task, steps: [], targetId: task.id }, [closedSession(task.id, 25)], 20, context)?.trigger).toBe('overrun');
    expect(debriefForStop({ task, steps: [], targetId: task.id }, [closedSession(task.id, 45)], 20, context)).toBeNull();
  });

  it('grup görevde adımın kendi tahmini ve kendi süresiyle ölçer', () => {
    const group = makeTask({ id: 'group', type: 'learning', title: 'Carnot öğrenme', estimatedMinutes: 90 });
    const feynman = makeTask({ id: 'step-f', type: 'feynman', title: 'Feynman sayfası', parentTaskId: 'group', estimatedMinutes: 20, status: 'completed' });
    const concepts = makeTask({ id: 'step-c', type: 'concept_note', title: 'Konsept sayfası', parentTaskId: 'group', estimatedMinutes: 40 });
    const work = { task: group, steps: [concepts, feynman], targetId: 'step-f' };
    expect(targetEstimate(work)).toBe(20);
    expect(targetEstimate({ ...work, targetId: 'group' })).toBe(60);
    const closed = [closedSession('step-c', 50), closedSession('step-f', 10)];
    expect(measuredBefore(work, closed)).toBe(10);
    const debrief = debriefForStop(work, closed, 25, context);
    expect(debrief).toMatchObject({ taskId: 'step-f', pageTaskId: 'group', groupTitle: 'Carnot öğrenme', title: 'Feynman sayfası', step: 'feynman', estimate: 20, actual: 35, trigger: 'overrun' });
  });
});
