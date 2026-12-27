import { type Profile, profileRepository } from '@entities/profile';
import { queryClient } from '@shared/api/query';
import { useAiKeyStore } from '@shared/lib/ai-key';
import { AppError } from '@shared/lib/errors';
import { showToast, useToastStore } from '@shared/lib/toast';
import { MutationObserver, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiKeyHost } from './AiKeyHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NO_KEY = new AppError('validation', 'Kendi anahtarınla çalışır.', { reason: 'missing_key' });
let root: Root;
let host: HTMLElement;

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function fail(error: Error, meta?: Record<string, unknown>) {
  const observer = new MutationObserver(queryClient, {
    retry: false,
    meta,
    mutationFn: () => Promise.reject(error),
    onError: (cause) => showToast(cause.message, 'danger'),
  });
  await act(async () => void (await observer.mutate().catch(() => null)));
  await settle();
}

beforeEach(async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(profileRepository, 'get').mockResolvedValue({ llmKeyHint: null, llmKeySetAt: null } as unknown as Profile);
  vi.spyOn(profileRepository, 'setLlmApiKey').mockResolvedValue(undefined as never);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AiKeyHost />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useAiKeyStore.getState().close();
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('yapay zekâ anahtarı yalnız gerekince sorulur', () => {
  it('anahtarsız basılan özellikte pencere açılır, kaydedince kapanır', async () => {
    expect(host.textContent).toBe('');
    await fail(NO_KEY);
    expect(host.textContent).toContain('Bunun için yapay zekâ anahtarı gerekiyor');
    // The same words are not shown a second time under the window.
    expect(useToastStore.getState().current).toBeNull();

    const field = host.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'sk-or-v1-0123456789abcdef');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    expect(profileRepository.setLlmApiKey).toHaveBeenCalledWith('sk-or-v1-0123456789abcdef');
    expect(host.textContent).toBe('');
  });

  it('kendiliğinden çalışan işte ve başka hatalarda açılmaz', async () => {
    await fail(NO_KEY, { background: true });
    await fail(new AppError('server', 'Sunucu hatası'));
    expect(host.textContent).toBe('');
  });
});
