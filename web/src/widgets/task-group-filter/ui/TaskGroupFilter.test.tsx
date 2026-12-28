import { type Profile, profileRepository } from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskGroupFilter } from './TaskGroupFilter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;

async function chips(studyStyle: Profile['studyStyle'], feynman = 0) {
  vi.spyOn(profileRepository, 'get').mockResolvedValue({ studyStyle } as unknown as Profile);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <TaskGroupFilter value="all" counts={{ concepts: 2, quiz: 0, feynman, homework: 0 }} onChange={() => undefined} />
      </QueryClientProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return [...host.querySelectorAll('button')].map((chip) => chip.textContent?.replace(/\d+$/, '').trim());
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

describe('etiket süzgeci', () => {
  it('bugünkü düzende dört etiket hep durur', async () => {
    expect(await chips('feynman')).toEqual(['Tümü', 'Concepts', 'Sınav', 'Feynman', 'Ödev']);
  });

  it('düzenin istemediği adım, yalnızca öyle bir görev varken çıkar', async () => {
    expect(await chips('standard')).toEqual(['Tümü', 'Çalışma', 'Soru', 'Ödev']);
    act(() => root.unmount());
    expect(await chips('standard', 1)).toEqual(['Tümü', 'Çalışma', 'Soru', 'Anlatım', 'Ödev']);
  });
});
