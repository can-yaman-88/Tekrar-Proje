import type { Exam } from '@entities/exam';
import type { MasTask } from '@entities/mas';
import type { Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import { academicBridge, pulseSegments, todaysPulse } from './mas-page';

const TODAY = '2026-10-23';

const study = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  type: 'problem_set',
  title: `Görev ${id}`,
  instructions: null,
  targetCount: null,
  completedCount: 0,
  correctCount: null,
  estimatedMinutes: 60,
  dueDate: TODAY,
  startsOn: null,
  dayAllocations: null,
  parentTaskId: null,
  status: 'pending',
  confidenceLevel: null,
  source: 'manual',
  isPriority: false,
  pinned: false,
  completedAt: null,
  topic: { id: `top-${id}`, title: 'Konu' },
  course: { id: 'c1', name: 'Fizik', code: 'FIZ102', colorHex: null },
  attachmentCount: 0,
  planReason: null,
  ...over,
});

const mas = (id: string, over: Partial<MasTask> = {}): MasTask => ({
  id,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  projectId: 'p1',
  title: id,
  note: null,
  scheduledDate: TODAY,
  dueDate: null,
  estimatedMinutes: 90,
  consumesCapacity: true,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  createdAt: '2026-10-20T08:00:00Z',
  ...over,
});

const exam = (id: string, examDate: string): Exam => ({
  id,
  kind: 'midterm',
  title: 'Vize 1',
  examDate,
  startTime: null,
  course: { id: 'c1', name: 'Fizik', code: 'FIZ102', colorHex: null },
  topicCount: 3,
});

describe('Günün Nabzı', () => {
  it('akademik + MAS derin iş + kalan boşluk; rutin iş ayrı sayılır', () => {
    const pulse = todaysPulse({
      today: TODAY,
      capacityMinutes: 240,
      studyTasks: [study('a'), study('b', { status: 'completed' }), study('yarin', { dueDate: '2026-10-24' })],
      masTasks: [mas('derin'), mas('rutin', { consumesCapacity: false, estimatedMinutes: 15, projectId: null })],
    });
    expect(pulse).toMatchObject({ capacityMinutes: 240, academicMinutes: 120, deepMinutes: 90, freeMinutes: 30, overMinutes: 0, routineCount: 1 });
    expect(pulseSegments(pulse)).toEqual({ academic: 50, deep: 37.5, free: 12.5, over: 0 });
  });

  it('dolu gün aşımı gösterir', () => {
    const pulse = todaysPulse({ today: TODAY, capacityMinutes: 60, studyTasks: [study('a')], masTasks: [mas('derin')] });
    expect(pulse.overMinutes).toBe(90);
    expect(pulseSegments(pulse).free).toBe(0);
  });
});

describe('Akademik Köprü', () => {
  it('bugünkü açık iş, yaklaşan teslimler ve 14 gün içindeki sınavlar', () => {
    const bridge = academicBridge({
      today: TODAY,
      studyTasks: [
        study('bugun'),
        study('gecikmis', { dueDate: '2026-10-21' }),
        study('odev', { source: 'homework', dueDate: '2026-10-25', title: 'Ödev 3' }),
        study('uzak-odev', { source: 'homework', dueDate: '2026-11-10' }),
        study('bitti', { status: 'completed' }),
      ],
      exams: [exam('yakin', '2026-10-24'), exam('uzak', '2026-11-20'), exam('gecmis', '2026-10-01')],
    });
    expect(bridge.todayOpenCount).toBe(2);
    expect(bridge.todayOpenMinutes).toBe(120);
    expect(bridge.overdueCount).toBe(1);
    expect(bridge.deadlines.map((row) => [row.title, row.days])).toEqual([['Ödev 3', 2]]);
    expect(bridge.exams.map((row) => [row.id, row.days])).toEqual([['yakin', 1]]);
  });
});
