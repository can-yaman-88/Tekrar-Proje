import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';

vi.mock('./SettingsGroups', () => {
  const card = (name: string) => () => <p>kartlar: {name}</p>;
  return { GROUP_CARDS: { hesap: card('hesap'), dersler: card('dersler'), planlama: card('planlama'), gorunum: card('gorunum'), gelismis: card('gelismis') } };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function open(at: string) {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[at]}>
        <SettingsPage />
      </MemoryRouter>,
    ),
  );
}
const groups = () => host.querySelector('nav[aria-label="Ayar grupları"]');

describe('Ayarlar', () => {
  it('telefonda önce beş grubun listesini gösterir', async () => {
    await open('/settings');
    expect(groups()?.querySelectorAll('a')).toHaveLength(5);
    expect(groups()?.className).not.toContain('hidden');
    expect(host.querySelector('section')?.className).toContain('hidden lg:block');
  });

  it('gruba dokununca yalnız onun kartları açılır, geri dönülür', async () => {
    await open('/settings');
    const planning = [...host.querySelectorAll('a')].find((link) => link.textContent?.startsWith('Planlama'));
    await act(async () => planning?.click());
    expect(host.textContent).toContain('kartlar: planlama');
    expect(host.textContent).not.toContain('kartlar: hesap');
    expect(groups()?.className).toContain('hidden lg:block');
    const back = [...host.querySelectorAll('a')].find((link) => link.textContent === 'Bütün ayarlar');
    await act(async () => back?.click());
    expect(groups()?.className).not.toContain('hidden');
  });

  it('bir karta verilen bağlantı o kartın grubunu açar', async () => {
    await open('/settings#yapay-zeka-anahtari');
    expect(host.textContent).toContain('kartlar: gelismis');
  });
});
