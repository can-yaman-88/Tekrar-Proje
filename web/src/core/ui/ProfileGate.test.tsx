import { type Profile, profileRepository, useModuleOpen, useProfile, useStudyStyle } from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileGate } from './ProfileGate';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
/** What the screen said on every render: the wrong word may not appear even for a moment. */
let seen: string[];

function Screen() {
  const text = `${useStudyStyle()} · ${useModuleOpen('cards') ? 'kartlar açık' : 'kartlar kapalı'}`;
  const { refetch } = useProfile();
  seen.push(text);
  return <button onClick={() => void refetch()}>{text}</button>;
}

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function open() {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Routes>
            <Route element={<ProfileGate />}>
              <Route path="*" element={<Screen />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  seen = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('ekranlar ayarlar okununca açılır', () => {
  it('okunurken yükleniyor yazar; ekran bir an bile başka düzende çizilmez', async () => {
    let answer: (profile: Profile) => void = () => undefined;
    vi.spyOn(profileRepository, 'get').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expect(host.textContent).toContain('Yükleniyor…');
    expect(seen).toEqual([]);

    answer({ studyStyle: 'simple', hiddenModules: ['cards'] } as unknown as Profile);
    await settle();
    expect(new Set(seen)).toEqual(new Set(['simple · kartlar kapalı']));
  });

  it('okunamazsa uygulama kilitlenmez, yeniden denerken de ekran kaybolmaz', async () => {
    const get = vi.spyOn(profileRepository, 'get').mockRejectedValue(new Error('bağlantı yok'));
    await open();
    await settle();
    expect(host.querySelector('button')).not.toBeNull();

    get.mockReturnValue(new Promise(() => undefined));
    await act(async () => host.querySelector('button')!.click());
    expect(host.querySelector('button')).not.toBeNull();
  });
});
