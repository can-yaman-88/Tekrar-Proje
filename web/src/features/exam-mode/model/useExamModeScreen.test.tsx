import { type ExamModeContext, examModeRepository } from '@entities/exam';
import { type Profile, profileRepository } from '@entities/profile';
import { topicMistakeRepository } from '@entities/topic-mistake';
import { addDays, todayLocal } from '@shared/lib/date';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ExamModeController, useExamModeScreen } from './useExamModeScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let vm: ExamModeController;
let written: string[];

function Probe() {
  const current = useExamModeScreen('e1');
  useEffect(() => {
    vm = current;
  });
  return null;
}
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
async function createTasks() {
  await act(async () => vm.onCreateTasks());
  await settle();
}

beforeEach(() => {
  host = document.createElement('div');
  written = [];
  const topic = {
    id: 't1', title: 'Yük', weekNumber: 1, position: 0, easeFactor: 2.5, intervalDays: 1, repetitions: 0, nextReviewOn: null,
    completedSteps: [], loopStyle: null, recentFailures: 0, lastAccuracy: null, openMistakes: 0,
  } satisfies ExamModeContext['topics'][number];
  vi.spyOn(examModeRepository, 'loadContext').mockResolvedValue({
    exam: {
      id: 'e1', kind: 'midterm', title: 'Vize', examDate: addDays(todayLocal(), 10), startTime: null, topicCount: 1,
      course: { id: 'c1', name: 'Fizik', code: null, colorHex: null }, outcome: null, outcomeNote: null, reviewedAt: null,
    },
    topics: [topic],
    committedByDate: {},
    cramTasks: { total: 0, open: 0 },
  } as unknown as ExamModeContext);
  vi.spyOn(examModeRepository, 'applyCramPlan').mockImplementation(async (_exam, tasks) => {
    written = tasks.map((task) => task.type);
    return { inserted: tasks.length, steps: 0 } as Awaited<ReturnType<typeof examModeRepository.applyCramPlan>>;
  });
  vi.spyOn(topicMistakeRepository, 'listForTopics').mockResolvedValue([]);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

describe('sınav modu öğrencinin ayarlarını bekler', () => {
  it('ayarlar okunmadan plan çıkmaz ve yazılmaz; okununca öğrencinin düzenine göre çıkar', async () => {
    let answer: (profile: Profile) => void = () => undefined;
    vi.spyOn(profileRepository, 'get').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expect(vm.isLoading).toBe(true);
    await createTasks();
    expect(examModeRepository.applyCramPlan).not.toHaveBeenCalled();

    answer({ studyStyle: 'simple', hiddenModules: ['spaced_review'] } as unknown as Profile);
    await settle();
    expect(vm.isLoading).toBe(false);
    await createTasks();
    expect(written).toEqual(['concept_note']);
  });

  it('ayarlar okunamazsa hata yazar, "Tekrar dene" ikisini de okur', async () => {
    const get = vi.spyOn(profileRepository, 'get').mockRejectedValueOnce(new Error('bağlantı yok'));
    await open();
    expect(vm.error).not.toBeNull();
    await createTasks();
    expect(examModeRepository.applyCramPlan).not.toHaveBeenCalled();

    get.mockResolvedValue({ studyStyle: 'feynman', hiddenModules: [] } as unknown as Profile);
    await act(async () => vm.retry());
    await settle();
    expect(vm.error).toBeNull();
    expect(vm.readiness).toHaveLength(1);
  });
});
