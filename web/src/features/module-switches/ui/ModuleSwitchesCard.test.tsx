import { type Profile, profileRepository } from '@entities/profile';
import { APP_MODULES } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleSwitchesCard } from './ModuleSwitchesCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let hidden: readonly string[];

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function open() {
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ModuleSwitchesCard />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await settle();
}
const switches = () => [...host.querySelectorAll<HTMLElement>('[role=switch]')];
const switchOf = (id: string) => host.querySelector<HTMLElement>(`[role=switch][aria-labelledby=module-${id}-label]`);
async function press(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  hidden = ['mas', 'gmail_radar'];
  vi.spyOn(profileRepository, 'get').mockImplementation(async () => ({ hiddenModules: hidden, studyStyle: 'standard' }) as unknown as Profile);
  vi.spyOn(profileRepository, 'setHiddenModules').mockImplementation(async (next) => void (hidden = next));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('Ayarlar › Kullandığın bölümler', () => {
  it('kayıtlı liste okunamazsa anahtar çıkmaz; okununca bir bölümü kapatmak ötekileri açmaz', async () => {
    vi.mocked(profileRepository.get).mockRejectedValueOnce(new Error('bağlantı yok'));
    await open();
    expect(switches()).toHaveLength(0);
    expect(host.textContent).toContain('Ayarların okunamadı');

    await press([...host.querySelectorAll('button')].find((button) => button.textContent === 'Tekrar dene'));
    expect(switches()).toHaveLength(APP_MODULES.length);
    expect(switchOf('mas')?.getAttribute('aria-checked')).toBe('false');
    expect(switchOf('cards')?.getAttribute('aria-checked')).toBe('true');

    await press(switchOf('cards'));
    expect([...hidden].sort()).toEqual(['cards', 'gmail_radar', 'mas']);
  });

  it('liste okunurken anahtar çıkmaz', async () => {
    vi.mocked(profileRepository.get).mockReturnValue(new Promise(() => undefined));
    await open();
    expect(switches()).toHaveLength(0);
    expect(host.textContent).not.toContain('okunamadı');
  });
});
