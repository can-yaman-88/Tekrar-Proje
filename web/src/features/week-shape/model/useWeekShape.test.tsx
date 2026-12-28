import { type Profile, profileRepository } from '@entities/profile';
import { type Task, taskRepository } from '@entities/task';
import { addDays, todayLocal, weekStartOf } from '@shared/lib/date';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWeekShape, type WeekShapeController } from './useWeekShape';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MONDAY = addDays(weekStartOf(todayLocal()), 7);
const EVERY_DAY = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((day) => [day, 300]));

let root: Root;
let host: HTMLElement;
let vm: WeekShapeController;

function Probe() {
  const current = useWeekShape(MONDAY, EVERY_DAY);
  useEffect(() => {
    vm = current;
  });
  return null;
}
const task = (id: string, type: Task['type'], dueDate: string) =>
  ({
    id, type, dueDate, title: id, estimatedMinutes: 30, parentTaskId: null, status: 'pending', source: 'ai_weekly_plan', pinned: false,
    topic: { id: 'top', title: 'Kafes' }, course: { id: 'c', name: 'Statik', code: null, colorHex: null },
  }) as unknown as Task;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function open() {
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  await settle();
}

beforeEach(() => {
  host = document.createElement('div');
  // The original style brings these two together on one day; the others leave them alone.
  vi.spyOn(taskRepository, 'listBetween').mockResolvedValue([task('calisma', 'concept_note', MONDAY), task('anlatim', 'feynman', addDays(MONDAY, 3))]);
  vi.spyOn(taskRepository, 'moveMany').mockResolvedValue(undefined as never);
  vi.spyOn(taskRepository, 'groupIntoLearningTask').mockResolvedValue(undefined as never);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

describe('"Haftayı düzenle" öğrencinin ayarlarını bekler', () => {
  it('ayarlar okunmadan hiçbir görev taşınmaz; okununca öneri düzene göre çıkar', async () => {
    let answer: (profile: Profile) => void = () => undefined;
    vi.spyOn(profileRepository, 'get').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expect(vm.isLoading).toBe(true);
    expect(vm.preview.isEmpty).toBe(true);
    await act(async () => vm.onApply());
    await settle();
    expect(taskRepository.moveMany).not.toHaveBeenCalled();

    answer({ studyStyle: 'feynman', hiddenModules: [] } as unknown as Profile);
    await settle();
    expect(vm.isLoading).toBe(false);
    expect(vm.preview.isEmpty).toBe(false);
  });

  it('ayarlar okunamazsa hata yazar, "Tekrar dene" yeniden okur', async () => {
    const get = vi.spyOn(profileRepository, 'get').mockRejectedValueOnce(new Error('bağlantı yok'));
    await open();
    expect(vm.error).not.toBeNull();
    expect(vm.preview.isEmpty).toBe(true);

    get.mockResolvedValue({ studyStyle: 'standard', hiddenModules: [] } as unknown as Profile);
    await act(async () => vm.refresh());
    await settle();
    expect(vm.error).toBeNull();
    expect(vm.studyStyle).toBe('standard');
  });
});
