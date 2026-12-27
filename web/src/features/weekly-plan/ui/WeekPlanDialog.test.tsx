import { WeeklyPlanResponseSchema } from '@contracts/weekly-plan.contract';
import { courseRepository } from '@entities/course';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planRunsRepository } from '../data/plan-runs.repository';
import { WeekPlanDialog } from './WeekPlanDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN = '00000000-0000-4000-8000-000000000001';
const plan = (over = {}) =>
  WeeklyPlanResponseSchema.parse({
    runId: RUN,
    status: 'preview',
    weekStart: '2026-12-28',
    weekEnd: '2027-01-03',
    created: 1,
    replaced: 0,
    tasks: [
      { title: 'Denge: konsept sayfası', type: 'concept_note', step: 'concept_note', dueDate: '2026-12-29', courseLabel: 'ME 201', topicTitle: 'Denge', estimatedMinutes: 30, reason: '' },
    ],
    notes: [],
    capacityByWeekday: {},
    learnedWeekdays: [],
    ...over,
  });

let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const button = (label: string) => [...host.querySelectorAll('button')].find((element) => element.textContent?.includes(label))!;

async function open(response: ReturnType<typeof plan>, courses = 1) {
  const preview = vi.spyOn(planRunsRepository, 'preview').mockResolvedValue(response);
  const apply = vi.spyOn(planRunsRepository, 'apply').mockResolvedValue({ runId: RUN, status: 'applied', created: 1, replaced: 0 });
  vi.spyOn(courseRepository, 'listWithStats').mockResolvedValue(
    Array.from({ length: courses }, (_, index) => ({ id: `c${index}`, name: 'Statik', code: null, colorHex: null, archivedAt: null, topicCount: 1, nextExam: null })),
  );
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <WeekPlanDialog onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return { preview, apply };
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 28, 12) });
  host = document.createElement('div');
  document.body.append(host);
  onClose.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('WeekPlanDialog', () => {
  it('önce gösterir, onaylanınca uygular', async () => {
    const { preview, apply } = await open(plan());
    expect(preview).toHaveBeenCalledExactlyOnceWith({ weekStart: '2026-12-28', mode: 'replace', today: '2026-12-28' });
    expect(host.textContent).toContain('Denge: konsept sayfası');
    expect(host.textContent).toContain('1 görev, 30 dk');
    expect(apply).not.toHaveBeenCalled();
    await act(async () => button('Planı uygula').click());
    await settle();
    expect(apply).toHaveBeenCalledExactlyOnceWith(RUN);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('gelecek hafta seçilince o haftayı sorar', async () => {
    const { preview } = await open(plan());
    await act(async () => [...host.querySelectorAll<HTMLInputElement>('input[type=radio]')].find((input) => input.value === 'next')?.click());
    await settle();
    expect(preview).toHaveBeenLastCalledWith({ weekStart: '2027-01-04', mode: 'replace', today: '2026-12-28' });
  });

  it('plan boşsa nedenini söyler ve uygulatmaz', async () => {
    await open(plan({ runId: null, status: 'empty', created: 0, tasks: [], notes: ['Derslerinde planlanacak konu yok.'] }));
    expect(host.textContent).toContain('Derslerinde planlanacak konu yok.');
    expect(button('Planı uygula').disabled).toBe(true);
  });

  it('ders yoksa ders eklemeye gönderir', async () => {
    await open(plan({ runId: null, status: 'empty', created: 0, tasks: [] }), 0);
    expect(host.querySelector('a')?.getAttribute('href')).toContain('ekle=ders');
  });

  it('eski plan kalkacaksa yerinde bırakmayı sorar', async () => {
    const { preview } = await open(plan({ replaced: 1, removed: [{ title: 'Eski iş', dueDate: '2026-12-30', courseLabel: 'ME 201' }] }));
    await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')?.click());
    await settle();
    expect(preview).toHaveBeenLastCalledWith({ weekStart: '2026-12-28', mode: 'add', today: '2026-12-28' });
  });
});
