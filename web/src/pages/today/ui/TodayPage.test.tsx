import { cardRepository } from '@entities/card';
import { classSessionRepository } from '@entities/class-session';
import { dailyLogRepository } from '@entities/daily-log';
import { examRepository } from '@entities/exam';
import { lmsRepository } from '@entities/lms';
import { masRepository } from '@entities/mas';
import { outsideAiRepository } from '@entities/outside-ai';
import { type Profile, profileRepository } from '@entities/profile';
import { setupGuideRepository } from '@entities/setup-guide';
import { type Task, taskRepository, withStatus } from '@entities/task';
import { type TaskSession, taskSessionRepository } from '@entities/task-session';
import { topicRepository } from '@entities/topic';
import { addDays, todayLocal } from '@shared/lib/date';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TodayPage } from './TodayPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = todayLocal();
let tasks: Task[];
let running: TaskSession | null;
let lastReport: string | null;
let root: Root;
let host: HTMLElement;

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  type: 'concept_note',
  title: `Görev ${id}`,
  instructions: null,
  targetCount: null,
  completedCount: 0,
  correctCount: null,
  estimatedMinutes: 30,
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
  topic: { id: `top-${id}`, title: 'Gauss yasası' },
  course: { id: 'c1', name: 'Fizik', code: 'PHYS 101', colorHex: null },
  attachmentCount: 0,
  planReason: null,
  ...over,
});

function mockServer() {
  vi.spyOn(taskRepository, 'listMission').mockImplementation(async () => tasks.map((one) => ({ ...one })));
  vi.spyOn(taskRepository, 'listBetween').mockResolvedValue([]);
  vi.spyOn(taskRepository, 'listSubtasks').mockResolvedValue([]);
  vi.spyOn(taskRepository, 'listCompletedSince').mockResolvedValue([]);
  vi.spyOn(taskRepository, 'updateStatus').mockImplementation(async (id, status) => {
    tasks = tasks.map((one) => (one.id === id ? withStatus(one, status) : one));
    return tasks.find((one) => one.id === id)!;
  });
  vi.spyOn(taskRepository, 'moveMany').mockImplementation(async (ids) => {
    tasks = tasks.filter((one) => !ids.includes(one.id));
    return ids.length;
  });
  vi.spyOn(examRepository, 'listBetween').mockResolvedValue([]);
  vi.spyOn(examRepository, 'listUpcoming').mockResolvedValue([
    { id: 'e1', kind: 'midterm', title: 'Vize', examDate: addDays(TODAY, 5), startTime: null, course: task('x').course, topicCount: 1 },
    { id: 'e2', kind: 'final', title: 'Final', examDate: addDays(TODAY, 30), startTime: null, course: task('x').course, topicCount: 1 },
  ]);
  vi.spyOn(taskSessionRepository, 'findRunning').mockImplementation(async () => running);
  vi.spyOn(taskSessionRepository, 'start').mockImplementation(async (taskId, startedAt) => {
    running = { id: 's1', taskId, startedAt, endedAt: null, minutes: null, clock: 'tekrar' } as unknown as TaskSession;
    return running;
  });
  vi.spyOn(taskSessionRepository, 'stop').mockImplementation(async () => {
    const stopped = running;
    running = null;
    return stopped as TaskSession;
  });
  vi.spyOn(taskSessionRepository, 'listForTasks').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listSince').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listLooseSince').mockResolvedValue([]);
  vi.spyOn(dailyLogRepository, 'lastCheckinDate').mockImplementation(async () => lastReport);
  vi.spyOn(profileRepository, 'get').mockResolvedValue({ blockedWeekdays: [], capacityOverrides: {}, hiddenModules: [] } as unknown as Profile);
  vi.spyOn(classSessionRepository, 'list').mockResolvedValue([]);
  vi.spyOn(masRepository, 'listTasks').mockResolvedValue([]);
  vi.spyOn(topicRepository, 'listReviewRadar').mockResolvedValue([]);
  vi.spyOn(lmsRepository, 'link').mockResolvedValue(null);
  vi.spyOn(outsideAiRepository, 'studentQuestions').mockResolvedValue([]);
  vi.spyOn(cardRepository, 'listAll').mockResolvedValue([]);
  vi.spyOn(setupGuideRepository, 'get').mockRejectedValue(new Error('yok'));
}

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function open() {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <MemoryRouter>
          <TodayPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await settle();
}

const buttons = () => [...host.querySelectorAll<HTMLElement>('button, a')];
const button = (name: string) => buttons().find((one) => one.textContent?.trim() === name);
async function press(name: string) {
  const target = button(name);
  if (!target) throw new Error(`"${name}" düğmesi yok: ${buttons().map((one) => one.textContent).join(' | ')}`);
  await act(async () => target.click());
  await settle();
}
/** The filled buttons on the screen: there should be one. */
const mainButtons = () => buttons().filter((one) => one.className.split(' ').includes('bg-primary')).map((one) => one.textContent?.trim());

beforeEach(() => {
  tasks = [task('a', { isPriority: true, title: 'Konsept sayfası' }), task('b', { title: 'On soru' }), task('c', { source: 'homework', dueDate: addDays(TODAY, 1), title: 'Ödev 3' })];
  running = null;
  lastReport = addDays(TODAY, -1);
  localStorage.clear();
  host = document.body.appendChild(document.createElement('div'));
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false;
  };
  mockServer();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('Bugün', () => {
  it('sıradaki işi tek ana düğmeyle gösterir, kalanı sade listede durur', async () => {
    await open();
    const next = host.querySelector('[aria-label="Sıradaki iş"]');
    expect(next?.textContent).toContain('Konsept sayfası');
    expect(next?.textContent).toContain('PHYS 101 · Gauss yasası');
    expect(next?.textContent).toContain('Yaklaşık 30 dk');
    expect(mainButtons()).toEqual(['Başla']);
    expect(host.textContent).toContain('Sonraki işler');
    expect(host.textContent).toContain('On soru');
    // Uyarı yok: üstte hiçbir şey durmaz.
    expect(host.querySelector('[aria-label="Uyarılar"]')).toBeNull();
  });

  it('Başla sayacı açar, Bitirdim durdurur, işi bitirir ve sıradakini getirir', async () => {
    await open();
    await press('Başla');
    expect(taskSessionRepository.start).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[aria-label="Şimdi çalışıyorsun"]')?.textContent).toContain('Konsept sayfası');
    expect(mainButtons()).toEqual(['Bitirdim']);
    await press('Bitirdim');
    expect(taskSessionRepository.stop).toHaveBeenCalledTimes(1);
    expect(taskRepository.updateStatus).toHaveBeenCalledWith('a', 'completed', expect.anything());
    expect(host.querySelector('[aria-label="Sıradaki iş"]')?.textContent).not.toContain('Konsept sayfası');
    expect(button('Bitenler (1)')).toBeDefined();
  });

  it('satıra dokununca seçenekleri açılır; yarına bırakılan iş listeden gider', async () => {
    await open();
    expect(button('Yarına bırak')).toBeUndefined();
    const row = buttons().find((one) => one.getAttribute('aria-expanded') === 'false' && one.textContent?.includes('On soru'));
    await act(async () => row?.click());
    await settle();
    await press('Yarına bırak');
    expect(taskRepository.moveMany).toHaveBeenCalledWith(['b'], addDays(TODAY, 1));
    expect(host.textContent).not.toContain('On soru');
  });

  it('uyarılar tek satıra iner, ötekiler "uyarı daha"nın altında bekler', async () => {
    tasks.push(task('gec', { dueDate: addDays(TODAY, -2), title: 'Eski iş' }));
    lastReport = addDays(TODAY, -4);
    await open();
    const strip = () => host.querySelector('[aria-label="Uyarılar"]');
    expect(strip()?.querySelectorAll('li')).toHaveLength(1);
    expect(strip()?.textContent).toContain('1 geciken iş var');
    await press('1 uyarı daha');
    expect(strip()?.querySelectorAll('li')).toHaveLength(2);
    expect(strip()?.textContent).toContain('4 gündür günü kapatmadın');
  });

  it('en yakın tarihi gösterir, sonrakiler istenince açılır', async () => {
    await open();
    const card = () => host.querySelector('[aria-labelledby="today-upcoming"]');
    expect(card()?.textContent).toContain('Ödev 3');
    expect(card()?.textContent).toContain('Yarın');
    expect(card()?.textContent).not.toContain('Vize');
    await press('Sonraki 2 tarih');
    expect(card()?.textContent).toContain('Vize');
    expect(card()?.textContent).toContain('Final');
  });

  it('işler bitince ana düğme "Günü kapat" olur', async () => {
    tasks = [task('a', { status: 'completed', completedAt: new Date().toISOString() })];
    await open();
    expect(host.textContent).toContain('Bugünün işleri bitti');
    expect(mainButtons()).toEqual(['Günü kapat']);
  });

  it('hiç iş yoksa haftayı planlamayı önerir', async () => {
    tasks = [];
    await open();
    expect(host.textContent).toContain('Bugün için iş yok');
    expect(mainButtons()).toHaveLength(1);
    expect(mainButtons()[0]).toContain('planla');
  });
});
