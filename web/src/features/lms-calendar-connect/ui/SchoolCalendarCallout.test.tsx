import { lmsRepository } from '@entities/lms';
import * as profile from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolCalendarCallout } from './SchoolCalendarCallout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@entities/profile', async (original) => ({ ...(await original<typeof profile>()), useHiddenModules: vi.fn(() => []) }));

let root: Root;
let host: HTMLElement;

async function open(connectedAt: string | null) {
  const link = connectedAt ? ({ connectedAt } as Awaited<ReturnType<typeof lmsRepository.link>>) : null;
  vi.spyOn(lmsRepository, 'link').mockResolvedValue(link);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SchoolCalendarCallout />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  vi.mocked(profile.useHiddenModules).mockReturnValue([]);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('okul takvimi önerisi', () => {
  it('bağlı değilken Radar’a götürür, kapatılınca bir daha çıkmaz', async () => {
    await open(null);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/radar');
    await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent === 'Gösterme')?.click());
    expect(host.textContent).toBe('');
    act(() => root.unmount());
    await open(null);
    expect(host.textContent).toBe('');
  });

  it('bağlıyken ve Radar kapalıyken çıkmaz', async () => {
    await open('2027-01-01T00:00:00Z');
    expect(host.textContent).toBe('');
    act(() => root.unmount());
    vi.mocked(profile.useHiddenModules).mockReturnValue(['radar']);
    await open(null);
    expect(host.textContent).toBe('');
  });
});
