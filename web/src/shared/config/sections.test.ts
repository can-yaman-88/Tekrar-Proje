import { GUIDE_PAGES } from '@domain/app-guide';
import { APP_MODULES } from './modules';
import { paths, routePatterns } from './routes';
import { APP_SECTIONS, sectionOf, tabOf, visibleSections } from './sections';
import { describe, expect, it } from 'vitest';

const OUTSIDE = new Set<string>([
  paths.settings,
  paths.history,
  // Pages without the app's frame.
  paths.signIn,
  paths.privacy,
  paths.oauthConsent,
  paths.resetPassword,
  paths.welcome,
]);

describe('the five sections', () => {
  it('are Bugün, Plan, Dersler, Tekrar and Asistan, in that order', () => {
    expect(APP_SECTIONS.map((section) => section.label)).toEqual(['Bugün', 'Plan', 'Dersler', 'Tekrar', 'Asistan']);
  });

  it('give every screen of the app a place, so the menu never goes dark', () => {
    const screens = [
      ...Object.values(paths),
      ...Object.values(routePatterns).map((pattern) => pattern.replace(/:\w+/g, 'abc')),
    ].filter((path) => !OUTSIDE.has(path));
    expect(screens.filter((path) => sectionOf(path) === null)).toEqual([]);
  });

  it('leave Ayarlar and Geçmiş to the account menu', () => {
    expect(sectionOf(paths.settings)).toBeNull();
    expect(sectionOf(paths.history)).toBeNull();
  });

  it('keep the menu lit on a screen opened from a tab', () => {
    const at = (path: string) => {
      const section = sectionOf(path);
      return section ? [section.id, tabOf(section, path)?.label ?? null] : null;
    };
    expect(at('/')).toEqual(['today', 'Bugün']);
    expect(at('/tasks/1')).toEqual(['today', null]);
    expect(at('/check-in')).toEqual(['today', null]);
    expect(at('/week/shape')).toEqual(['plan', 'Hafta']);
    expect(at('/projects/1/pages/2')).toEqual(['plan', 'Projeler']);
    expect(at('/mas/weekly')).toEqual(['plan', 'Projeler']);
    expect(at('/exams/1')).toEqual(['courses', 'Dersler']);
    expect(at('/notes/graph')).toEqual(['courses', 'Notlar']);
    expect(at('/cards/review')).toEqual(['review', 'Kartlar']);
    expect(at('/assistant/1')).toEqual(['assistant', 'Sohbet']);
  });

  it('show a new account the five sections without the advanced parts', () => {
    const advanced = APP_MODULES.filter((module) => module.advanced).map((module) => module.id);
    expect(visibleSections(advanced).map((section) => [section.label, section.tabs.map((tab) => tab.label)])).toEqual([
      ['Bugün', ['Bugün']],
      ['Plan', ['Hafta', 'Okul takvimi', 'Haftalık özet', 'Gidişat', 'Çalışma süreleri']],
      ['Dersler', ['Dersler', 'Notlar', 'Dosyalar']],
      ['Tekrar', ['Defter', 'Kartlar', 'Zayıf konular']],
      ['Asistan', ['Sohbet']],
    ]);
  });

  it('open a section on the first part left on, and drop it when none is', () => {
    const review = (hidden: string[]) => visibleSections(hidden).find((section) => section.id === 'review');
    expect(review(['notebook'])?.tabs[0]?.to).toBe(paths.cards);
    expect(review(['notebook', 'cards', 'review_radar'])).toBeUndefined();
  });

  it('are named the same way in Rehber', () => {
    // "Tekrar › Kartlar"; a section with one screen, or its own list, goes by its name alone.
    const place = (path: string) => {
      const section = sectionOf(path);
      const tab = section ? tabOf(section, path) : null;
      if (!section || !tab || tab.to !== path) return null;
      return tab.label === section.label ? section.label : `${section.label} › ${tab.label}`;
    };
    const wrong = GUIDE_PAGES.filter((page) => page.id !== 'task' && place(page.path) !== null && page.menu !== place(page.path));
    expect(wrong.map((page) => [page.path, page.menu])).toEqual([]);
  });
});
