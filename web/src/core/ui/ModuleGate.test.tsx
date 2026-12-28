import { type Profile, profileRepository } from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleGate } from './ModuleGate';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;

function Address() {
  const { pathname, search, hash } = useLocation();
  return <p>{`${pathname}${search}${hash}`}</p>;
}

async function open(address: string, hiddenModules: string[]) {
  vi.spyOn(profileRepository, 'get').mockResolvedValue({ hiddenModules } as unknown as Profile);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[address]}>
          <Routes>
            <Route element={<ModuleGate />}>
              <Route path="*" element={<Address />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  // The profile arrives after the first paint.
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('ModuleGate', () => {
  it('says a hidden part is closed instead of opening it', async () => {
    await open('/mas', ['mas']);
    expect(host.textContent).toContain('kapalı');
  });

  // Google returns to /mas, and a new account has that part off: the connection used to end on "kapalı".
  it('still takes the return from Google to where it belongs', async () => {
    await open('/mas?state=gcal%3Aabc&code=k', ['mas', 'gmail_radar']);
    expect(host.textContent).toBe('/settings?state=gcal%3Aabc&code=k#google-takvim');
  });
});
