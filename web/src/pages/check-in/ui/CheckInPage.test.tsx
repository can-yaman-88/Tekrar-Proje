import type { CheckinPreview, DailyCheckinResponse } from '@contracts/daily-checkin.contract';
import { checkinHistoryRepository, dailyLogRepository } from '@entities/daily-log';
import { useCheckinDraftStore } from '@features/daily-check-in';
import { AppError } from '@shared/lib/errors';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckInPage } from './CheckInPage';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@shared/api/supabase', async (original) => ({ ...(await original<object>()), invokeEdgeFunction: invoke }));
vi.mock('@entities/session-coach', () => ({ DayDebriefsCard: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOG = '10000000-0000-4000-8000-000000000001';
const REPORT = 'Ödevi bitirdim, dosyası ekte.';
const list = (version: string, text: string, renewed = false): CheckinPreview => ({
  awaitingApproval: true, dailyLogId: LOG, version, summary: 'Ödev bitti.', changes: [{ kind: 'removed', text }], answers: [], attachmentNotes: [], unmatchedMentions: [], renewed,
});
const applied: DailyCheckinResponse = {
  dailyLogId: LOG, summary: 'Ödev bitti.', changes: [], answers: [], reminders: [], undoneLogId: null, coveredDates: [], attachmentNotes: [], updatedTaskIds: [],
  createdTaskIds: [], removedTaskIds: [], movedTaskIds: [], mistakesRecorded: 0, reviewedTopicIds: [], scheduledReviews: [], unmatchedMentions: [],
};

let root: Root;
let host: HTMLElement;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function open() {
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CheckInPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await settle();
}
const button = (name: string) => {
  const found = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(name));
  if (!found) throw new Error(`"${name}" düğmesi yok`);
  return found;
};
const press = async (name: string) => {
  await act(async () => button(name).click());
  await settle();
};
const send = async () => {
  await act(async () => host.querySelector('form')!.requestSubmit());
  await settle();
};
const draft = () => useCheckinDraftStore.getState();

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  draft().reset();
  invoke.mockReset();
  vi.spyOn(dailyLogRepository, 'create').mockResolvedValue(LOG);
  vi.spyOn(dailyLogRepository, 'waitingForApproval').mockResolvedValue(null);
  vi.spyOn(dailyLogRepository, 'fetchOutcome').mockResolvedValue({ state: 'missing' });
  vi.spyOn(checkinHistoryRepository, 'delete').mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('dosyalı değerlendirme önce onay ister', () => {
  it('liste gösterilir, plan güncellendi denmez; onaylanınca tam o liste uygulanır', async () => {
    draft().setDraft(REPORT);
    await open();
    invoke.mockResolvedValueOnce(list('v1', '"Statik ödevi" kaldırıldı.'));
    await send();
    expect(invoke).toHaveBeenLastCalledWith('daily-checkin', { dailyLogId: LOG, review: true }, expect.anything());
    expect(host.textContent).toContain('"Statik ödevi" kaldırıldı.');
    expect(host.textContent).not.toContain('Plan güncellendi');
    expect(draft().draft).toBe(REPORT);

    invoke.mockResolvedValueOnce(applied);
    await press('Onayla');
    expect(invoke).toHaveBeenLastCalledWith('daily-checkin', { dailyLogId: LOG, review: true, approve: 'v1' }, expect.anything());
    expect(host.textContent).toContain('Plan güncellendi');
    expect(draft().draft).toBe('');
  });

  it('plan arada değiştiyse yeni liste gelir ve onay ona verilir', async () => {
    draft().setDraft(REPORT);
    await open();
    invoke.mockResolvedValueOnce(list('v1', 'eski satır'));
    await send();
    invoke.mockResolvedValueOnce(list('v2', 'yeni satır', true));
    await press('Onayla');
    expect(host.textContent).toContain('Liste yenilendi');
    expect(host.textContent).toContain('yeni satır');
    invoke.mockResolvedValueOnce(applied);
    await press('Onayla');
    expect(invoke.mock.lastCall?.[1]).toMatchObject({ approve: 'v2' });
    expect(host.textContent).toContain('Plan güncellendi');
  });

  it('vazgeçince rapor silinir, yazı yerinde kalır ve yeniden gönderilebilir', async () => {
    draft().setDraft(REPORT);
    await open();
    invoke.mockResolvedValueOnce(list('v1', 'satır'));
    await send();
    await press('Vazgeç');
    expect(checkinHistoryRepository.delete).toHaveBeenCalledWith(LOG, false);
    expect(host.querySelector('textarea')?.value).toBe(REPORT);
    expect(draft().pending).toBeNull();
    invoke.mockResolvedValueOnce(applied);
    await send();
    expect(dailyLogRepository.create).toHaveBeenCalledTimes(2);
  });

  it('onay sunucuya gidemezse liste ekranda kalır, hata söylenir', async () => {
    draft().setDraft(REPORT);
    await open();
    invoke.mockResolvedValueOnce(list('v1', 'satır'));
    await send();
    vi.mocked(dailyLogRepository.fetchOutcome).mockResolvedValue({ state: 'awaiting-approval', preview: list('v1', 'satır') });
    invoke.mockRejectedValueOnce(new AppError('network', 'Bağlantı koptu.'));
    await press('Onayla');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(button('Onayla').disabled).toBe(false);
  });

  it('sayfa kapanıp açılınca bekleyen liste yine karşına çıkar', async () => {
    draft().setDraft(REPORT);
    draft().setPending({ id: LOG, date: '2026-12-28', text: REPORT, uploadedKeys: [] });
    vi.mocked(dailyLogRepository.fetchOutcome).mockResolvedValue({ state: 'awaiting-approval', preview: list('v1', 'satır') });
    await open();
    expect(host.textContent).toContain('Onaylarsan şunlar olacak');
    expect(draft().draft).toBe(REPORT);
  });

  it('başka cihazdan bekleyen liste de çıkar; vazgeçince yazısı buraya gelir', async () => {
    vi.mocked(dailyLogRepository.waitingForApproval).mockResolvedValue({ preview: list('v1', 'satır'), report: REPORT });
    await open();
    expect(host.textContent).toContain('Onaylarsan şunlar olacak');
    await press('Vazgeç');
    expect(host.querySelector('textarea')?.value).toBe(REPORT);
  });

  it('dosyasız rapor eskisi gibi doğrudan uygulanır', async () => {
    draft().setDraft('Bugün iki soru çözdüm.');
    await open();
    invoke.mockResolvedValueOnce(applied);
    await send();
    expect(host.textContent).toContain('Plan güncellendi');
  });
});
