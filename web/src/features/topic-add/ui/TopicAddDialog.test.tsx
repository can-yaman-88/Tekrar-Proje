import { type NewTopic, topicRepository } from '@entities/topic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopicAddDialog } from './TopicAddDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let written: NewTopic[];
const onClose = vi.fn();

async function change(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(element: Element | null | undefined) {
  await act(async () => {
    (element as HTMLElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const paste = (text: string) => change(host.querySelector('textarea')!, text);
const byLabel = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const saveButton = () => [...host.querySelectorAll('footer button')].at(-1);

beforeEach(async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  written = [];
  onClose.mockClear();
  vi.spyOn(topicRepository, 'listForCourse').mockResolvedValue([]);
  vi.spyOn(topicRepository, 'addToCourse').mockImplementation(async (_courseId, topics) => {
    written.push(...topics);
    return [];
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <TopicAddDialog open onClose={onClose} courseId="c1" courseName="Statik" />
      </QueryClientProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('TopicAddDialog', () => {
  it('yapıştırılan haftalık listeyi yazar, sınav satırını atlar', async () => {
    await paste('Hafta 1: Vektörler\nHafta 2: Denge\nHafta 3: Ara sınav');
    expect(host.textContent).toContain('2 konu eklenecek');
    await press(saveButton());
    expect(written).toEqual([
      { title: 'Vektörler', weekNumber: 1 },
      { title: 'Denge', weekNumber: 2 },
    ]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('haftasız listeyi sırayla dağıtır; düzeltilen satır düzeltildiği gibi yazılır', async () => {
    await paste('Vektörler\nDenge\nKafesler');
    await press(byLabel('Denge eklensin'));
    await change(byLabel('Kafesler haftası'), '5');
    await press(saveButton());
    expect(written).toEqual([
      { title: 'Vektörler', weekNumber: 1 },
      { title: 'Kafesler', weekNumber: 5 },
    ]);
  });

  it('dağıtma kapalıyken haftaları boş bırakır', async () => {
    await paste('Vektörler\nDenge');
    await press([...host.querySelectorAll('label')].find((label) => label.textContent?.includes('Haftalara sırayla dağıt')));
    await press(saveButton());
    expect(written.map((topic) => topic.weekNumber)).toEqual([null, null]);
  });

  it('boşken eklemez', () => {
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });
});
