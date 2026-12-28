import { type Profile, profileKeys } from '@entities/profile';
import type { AppModuleId } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MistakeActions } from '../model/useMistakeActions';
import { MistakeEntry, type MistakeEntryModel } from './MistakeEntry';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry: MistakeEntryModel = {
  id: 'h1', topicId: 't1', body: 'İşareti ters aldım', concept: null, correction: 'Yukarı artı', vague: false, chip: null, meta: '', isResolved: false,
  resolvedLabel: null, fileCount: 0,
};
const actions = { busyId: null, hasCard: () => false, writingCards: false } as unknown as MistakeActions;

let root: Root;
let host: HTMLElement;

async function menuOf(hiddenModules: readonly AppModuleId[]): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(profileKeys.me(), { hiddenModules } as unknown as Profile);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MistakeEntry entry={entry} actions={actions} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Düzenle ya da sil"]')!.click());
  return document.body.textContent ?? '';
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('hata defteri maddesinin menüsü', () => {
  it('Kartlar açıkken karta çevrilir', async () => {
    expect(await menuOf([])).toContain('Karta çevir');
  });
  it('Kartlar kapalıyken o seçenek yok, ötekiler duruyor', async () => {
    const text = await menuOf(['cards']);
    expect(text).toContain('Doğrusunu düzenle');
    expect(text).not.toContain('Karta çevir');
  });
});
