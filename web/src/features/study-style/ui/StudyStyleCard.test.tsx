import { type Profile, profileRepository } from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStudyStyleChoice } from '../model/useStudyStyleChoice';
import { StudyStyleCard } from './StudyStyleCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let studyStyle: Profile['studyStyle'];

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const Card = () => <StudyStyleCard choice={useStudyStyleChoice()} />;
async function open() {
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}><Card /></QueryClientProvider>));
  await settle();
}
const radio = (value: string) => host.querySelector<HTMLInputElement>(`input[type=radio][value=${value}]`)!;
const button = (text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === text);
async function press(element: HTMLElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  studyStyle = 'feynman';
  vi.spyOn(profileRepository, 'get').mockImplementation(async () => ({ studyStyle, hiddenModules: [] }) as unknown as Profile);
  vi.spyOn(profileRepository, 'setStudyStyle').mockImplementation(async (style) => {
    studyStyle = style;
    return { kept: 0, started: 0 };
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('Ayarlar › Çalışma düzeni', () => {
  it('seçmek yetmez: ne olacağı yazar, “Bu düzene geç” deyince değişir', async () => {
    await open();
    expect(radio('feynman').checked).toBe(true);
    expect(button('Bu düzene geç')).toBeUndefined();

    await press(radio('simple'));
    expect(host.textContent).toContain('Bitirdiğin konular bitmiş kalır');
    expect(profileRepository.setStudyStyle).not.toHaveBeenCalled();
    await press(button('Vazgeç'));
    expect(radio('feynman').checked).toBe(true);

    await press(radio('simple'));
    await press(button('Bu düzene geç'));
    expect(profileRepository.setStudyStyle).toHaveBeenCalledWith('simple');
    expect(radio('simple').checked).toBe(true);
    expect(button('Bu düzene geç')).toBeUndefined();
  });

  it('kaydedilemezse eski düzen durur, seçim ekranda kalır', async () => {
    vi.mocked(profileRepository.setStudyStyle).mockRejectedValue(new Error('yok'));
    await open();
    await press(radio('standard'));
    await press(button('Bu düzene geç'));
    expect(studyStyle).toBe('feynman');
    expect(button('Bu düzene geç')).toBeTruthy();
  });

  it('kaydedilirken onay kutusu yerinde durur', async () => {
    let done = () => {};
    vi.mocked(profileRepository.setStudyStyle).mockImplementation(
      (style) => new Promise((resolve) => (done = () => ((studyStyle = style), resolve({ kept: 0, started: 0 })))),
    );
    await open();
    await press(radio('simple'));
    await press(button('Bu düzene geç'));
    expect(button('Bu düzene geç')?.disabled).toBe(true);
    expect(radio('simple').checked).toBe(true);

    await act(async () => done());
    await settle();
    expect(button('Bu düzene geç')).toBeUndefined();
    expect(radio('simple').checked).toBe(true);
  });

  it('ayar okunamazsa söyler, yeniden okununca seçenekler gelir', async () => {
    vi.mocked(profileRepository.get).mockRejectedValueOnce(new Error('yok'));
    await open();
    expect(host.querySelector('input[type=radio]')).toBeNull();
    expect(host.textContent).toContain('Çalışma düzenin okunamadı');
    await press(button('Tekrar dene'));
    expect(radio('feynman').checked).toBe(true);
  });

  it('ayarı henüz bilmeyen veritabanında seçenek çıkmaz', async () => {
    studyStyle = undefined;
    await open();
    expect(host.querySelector('input[type=radio]')).toBeNull();
    expect(host.textContent).toContain('veritabanı güncellemesi');
  });
});
