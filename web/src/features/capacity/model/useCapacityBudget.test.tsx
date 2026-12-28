import { type ClassSession, classSessionRepository } from '@entities/class-session';
import { masRepository, type MasTask } from '@entities/mas';
import { type Profile, profileRepository } from '@entities/profile';
import { taskRepository } from '@entities/task';
import { taskSessionRepository } from '@entities/task-session';
import { addDays, todayLocal } from '@shared/lib/date';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCapacityView } from './capacity.view';
import { useCapacityBudget } from './useCapacityBudget';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let budget: ReturnType<typeof useCapacityBudget>;
let view: ReturnType<typeof useCapacityView>;

function Probe() {
  const currentBudget = useCapacityBudget();
  const currentView = useCapacityView();
  useEffect(() => {
    budget = currentBudget;
    view = currentView;
  });
  return null;
}

const block = (weekday: number, changes: Partial<ClassSession> = {}) =>
  ({
    id: `b${weekday}`, courseId: 'c1', title: null, kind: 'lecture', weekday, isLab: false, startTime: '10:00', endTime: '11:00',
    location: null, attend: true, validFrom: null, validUntil: null, course: null, ...changes,
  }) as ClassSession;

/** A finished four-hour project task on each of the last 35 days: a history of its own. */
const PROJECT_WORK = Array.from({ length: 35 }, (_, index) => ({
  id: `g${index}`, status: 'done', consumesCapacity: true, estimatedMinutes: 240, completedAt: `${addDays(todayLocal(), -1 - index)}T12:00:00Z`,
})) as unknown as MasTask[];

async function open({ hiddenModules = [], masTasks = [] }: { hiddenModules?: string[]; masTasks?: MasTask[] } = {}) {
  vi.spyOn(profileRepository, 'get').mockResolvedValue({ blockedWeekdays: [], capacityOverrides: {}, hiddenModules } as unknown as Profile);
  vi.spyOn(masRepository, 'listTasks').mockResolvedValue(masTasks);
  root = createRoot(document.createElement('div'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  const today = todayLocal();
  vi.spyOn(taskRepository, 'listCompletedSince').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listSince').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listLooseSince').mockResolvedValue([]);
  vi.spyOn(classSessionRepository, 'list').mockResolvedValue([
    block(1),
    block(2, { attend: false }),
    block(3, { validUntil: addDays(today, -1) }),
    block(4, { validFrom: addDays(today, 7) }),
    block(5, { validFrom: addDays(today, -30), validUntil: addDays(today, 30) }),
  ]);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

it('günden yalnız katıldığın ve bu hafta geçerli dersler düşer', async () => {
  await open();
  expect(budget.isReady).toBe(true);
  const taken = [1, 2, 3, 4, 5, 6, 7].filter((day) => budget.budgetByWeekday[day] !== budget.budgetByWeekday[7]);
  expect(taken).toEqual([1, 5]);
  expect(view.budgetByWeekday).toEqual(budget.budgetByWeekday);
});

it('Ayarlar’daki kart ile planların kullandığı sayı aynıdır; Projeler kapalıyken ikisi de eski proje işini saymaz', async () => {
  await open({ masTasks: PROJECT_WORK });
  const withProjects = budget.budgetByWeekday[7];
  expect(view.budgetByWeekday).toEqual(budget.budgetByWeekday);
  act(() => root.unmount());

  await open({ masTasks: PROJECT_WORK, hiddenModules: ['mas'] });
  expect(budget.budgetByWeekday[7]).not.toBe(withProjects);
  expect(view.budgetByWeekday).toEqual(budget.budgetByWeekday);
});
