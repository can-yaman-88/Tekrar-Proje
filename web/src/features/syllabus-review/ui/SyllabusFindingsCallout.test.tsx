import { SyllabusFindingsSchema } from '@contracts/syllabus.contract';
import { type ApprovedFindings, syllabusUploadRepository, type WaitingFindings } from '@entities/syllabus-upload';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyllabusFindingsCallout, type SyllabusFindingsCalloutProps } from './SyllabusFindingsCallout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const waiting: WaitingFindings = {
  uploadId: 'u1',
  courseId: 'c1',
  courseName: 'Statik',
  findings: SyllabusFindingsSchema.parse({
    exams: [{ kind: 'final', title: 'Final', date: null }],
    deadlines: [
      { kind: 'homework', title: 'Ödev 1', date: '2027-02-15' },
      { kind: 'project', title: 'Proje', date: '2027-04-10', weightPercent: 20 },
    ],
  }),
};

let root: Root;
let host: HTMLElement;
let written: { uploadId: string; approved: ApprovedFindings }[];

async function open(props: SyllabusFindingsCalloutProps = {}) {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SyllabusFindingsCallout {...props} />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const button = (text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(text));
const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const press = (element: HTMLElement | undefined) =>
  act(async () => {
    element?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 1, 1, 12) });
  host = document.createElement('div');
  document.body.append(host);
  written = [];
  vi.spyOn(syllabusUploadRepository, 'listWaitingFindings').mockImplementation(async () => (written.length > 0 ? [] : [waiting]));
  vi.spyOn(syllabusUploadRepository, 'settleFindings').mockImplementation(async (uploadId, approved) => {
    written.push({ uploadId, approved });
    return { exams: approved.exams.length, deadlines: approved.deadlines.length };
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('izlenceden bulunan teslimler', () => {
  it('söyler, açılır, düzeltilir, onaylanınca yazılır ve kaybolur', async () => {
    await open();
    expect(host.textContent).toContain('Statik izlencesinde 2 teslim ve 1 sınav bulundu');
    expect(written).toEqual([]);

    await press(button('Gözden geçir'));
    expect(button('2 teslim ekle')).toBeTruthy();
    await press(field('Proje eklensin'));
    await type(field('Ödev 1 süresi (dakika)'), '45');
    // The undated final: giving it a day ticks it.
    await type(field('Final tarihi'), '2027-06-01');
    await press(button('1 teslim ve 1 sınav ekle'));

    expect(written).toEqual([
      {
        uploadId: 'u1',
        approved: {
          exams: [{ kind: 'final', title: 'Final', date: '2027-06-01', weightPercent: null, topicWeeks: [] }],
          deadlines: [{ title: 'Ödev 1', date: '2027-02-15', minutes: 45 }],
        },
      },
    ]);
    expect(host.textContent).toBe('');
  });

  it('işaretli satır eksikse yazdırmaz', async () => {
    await open();
    await press(button('Gözden geçir'));
    await press(field('Final eklensin'));
    expect(host.textContent).toContain('Tarihini yaz ya da işaretini kaldır.');
    expect(button('ekle')?.disabled).toBe(true);
  });

  it('yeni okunan izlencede liste kendiliğinden açılır, kapatınca bir daha açılmaz', async () => {
    await open({ openFor: 'u1' });
    expect(host.querySelector('dialog')?.open).toBe(true);
    await press(button('Sonra bakarım'));
    expect(host.querySelector('dialog')).toBeNull();
    expect(button('Gözden geçir')).toBeTruthy();
  });

  it('başka dersin sayfasında görünmez', async () => {
    await open({ courseId: 'c2' });
    expect(host.textContent).toBe('');
  });
});
