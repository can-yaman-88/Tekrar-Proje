import { courseRepository, type CourseWithStats } from '@entities/course';
import { type NewTask, taskRepository } from '@entities/task';
import { topicRepository } from '@entities/topic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskAddDialog } from './TaskAddDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const course = (id: string, name: string): CourseWithStats => ({ id, name, code: null, colorHex: null, archivedAt: null, topicCount: 0, nextExam: null });

let root: Root;
let host: HTMLElement;
let written: NewTask[];
const onClose = vi.fn();

async function open(courses: CourseWithStats[]) {
  vi.spyOn(courseRepository, 'listWithStats').mockResolvedValue(courses);
  vi.spyOn(topicRepository, 'listForCourse').mockResolvedValue([]);
  vi.spyOn(topicRepository, 'generalTopicOf').mockImplementation(async (id) => `genel-${id}`);
  vi.spyOn(taskRepository, 'createMany').mockImplementation(async (tasks) => void written.push(...tasks));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TaskAddDialog onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function type(field: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const title = () => host.querySelector<HTMLInputElement>('input[name=title]')!;
const date = () => host.querySelector<HTMLInputElement>('input[name=dueDate]')!;

beforeEach(() => {
  // jsdom has the element but not its methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 28, 12) });
  host = document.createElement('div');
  document.body.append(host);
  written = [];
  onClose.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('TaskAddDialog', () => {
  it('tek ders varken seçtirmez; konusuz görevi dersin geneline bugüne yazar', async () => {
    await open([course('c1', 'Statik')]);
    await type(title(), 'Notları temize çek');
    await submit();
    expect(written).toMatchObject([{ topicId: 'genel-c1', title: 'Notları temize çek', type: 'concept_note', source: 'manual', dueDate: '2026-12-28', estimatedMinutes: 30 }]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('adında ödev geçince etiketi, günü ve süreyi ona göre önerir', async () => {
    await open([course('c1', 'Statik')]);
    await type(title(), 'Statik ödevi 3');
    expect(date().value).toBe('2027-01-04');
    await submit();
    expect(written).toMatchObject([{ type: 'problem_set', source: 'homework', dueDate: '2027-01-04', estimatedMinutes: 60 }]);
  });

  it('elle seçilen günü sonradan değiştirmez', async () => {
    await open([course('c1', 'Statik')]);
    await type(date(), '2026-12-30');
    await type(title(), 'Statik ödevi 3');
    expect(date().value).toBe('2026-12-30');
  });

  it('birkaç ders varken ders seçilmeden yazmaz', async () => {
    await open([course('c1', 'Statik'), course('c2', 'Termo')]);
    await type(title(), 'Soru çöz');
    await submit();
    expect(written).toEqual([]);
    expect(host.textContent).toContain('Bir ders seç.');
    await type(host.querySelector('select')!, 'c2');
    await submit();
    expect(written).toMatchObject([{ topicId: 'genel-c2', type: 'quiz' }]);
  });

  it('ders yokken ders eklemeye gönderir', async () => {
    await open([]);
    expect(host.textContent).toContain('Önce bir ders ekle');
    expect(host.querySelector('a')?.getAttribute('href')).toContain('ekle=ders');
  });
});
