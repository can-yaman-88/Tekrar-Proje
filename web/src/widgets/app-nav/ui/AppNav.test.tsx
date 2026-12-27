import type * as OutsideAi from '@entities/outside-ai';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BottomNav, SectionTabs, SideNav } from '..';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ hidden: [] as string[], questions: [] as unknown[], approvals: [] as unknown[] }));
vi.mock('@entities/profile', () => ({ useHiddenModules: () => state.hidden }));
vi.mock('@entities/session', () => ({ selectUserId: () => 'u1', useSessionStore: () => 'u1' }));
vi.mock('@entities/outside-ai', async (load) => ({
  ...(await load<typeof OutsideAi>()),
  useStudentQuestions: () => ({ data: state.questions }),
  usePendingApprovals: () => ({ data: state.approvals }),
}));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(state, { hidden: [], questions: [], approvals: [] });
  Element.prototype.scrollIntoView = () => {};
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
        <SideNav />
        <SectionTabs />
        <BottomNav />
      </MemoryRouter>,
    ),
  );
}
const menus = () => [...host.querySelectorAll('nav[aria-label="Ana menü"]')];
const names = (menu: Element | undefined) => [...(menu?.querySelectorAll('a') ?? [])].map((link) => link.textContent);
const lit = (menu: Element | undefined | null) => [...(menu?.querySelectorAll('[aria-current="page"]') ?? [])].map((link) => link.textContent);

describe('beş bölümlü menü', () => {
  it('solda ve altta aynı beş bölüm durur, bulunduğun bölüm işaretlidir', async () => {
    await open('/cards');
    expect(menus()).toHaveLength(2);
    for (const menu of menus()) {
      expect(names(menu)).toEqual(['Bugün', 'Plan', 'Dersler', 'Tekrar', 'Asistan']);
      expect(lit(menu)).toEqual(['Tekrar']);
    }
  });

  it('bölümün ekranları sekme olur; Bugün’de sekme yoktur', async () => {
    await open('/notes/abc');
    const tabs = host.querySelector('nav[aria-label="Dersler sekmeleri"]');
    expect(names(tabs ?? undefined)).toEqual(['Dersler', 'Notlar', 'Dosyalar', 'Sınav analizi', 'Not otomasyonu']);
    expect(lit(tabs)).toEqual(['Notlar']);
    await act(async () => host.querySelector<HTMLElement>('nav[aria-label="Ana menü"] a')?.click());
    expect(host.querySelector('nav[aria-label$="sekmeleri"]')).toBeNull();
  });

  it('kapalı bölümler sekmelerden düşer', async () => {
    state.hidden = ['exam_analysis', 'note_automation', 'notes'];
    await open('/courses');
    expect(names(host.querySelector('nav[aria-label="Dersler sekmeleri"]') ?? undefined)).toEqual(['Dersler', 'Dosyalar']);
  });

  it('bekleyen soru Bugün’de, onay Asistan’da görünür; bir haftadan eskisi sayılmaz', async () => {
    const days = (count: number) => new Date(Date.now() - count * 86_400_000).toISOString();
    const question = (createdAt: string) => ({ id: createdAt, answeredAt: null, urgent: false, createdAt }) as OutsideAi.StudentQuestion;
    state.questions = [question(days(1)), question(days(8))];
    state.approvals = [{ expired: false }, { expired: true }] as OutsideAi.PendingApproval[];
    await open('/week');
    expect(menus()[0]?.textContent).toContain('1 açık soru');
    expect(menus()[0]?.textContent).toContain('1 onay bekleyen');
  });

  it('Ayarlar’dayken hiçbir bölüm işaretli değildir', async () => {
    await open('/settings');
    expect(lit(menus()[0])).toEqual([]);
  });
});
