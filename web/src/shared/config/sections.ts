import { isHiddenPath } from './modules';
import { paths } from './routes';

/**
 * The five sections of the app, the same on the phone (at the bottom) and on
 * the computer (on the left). A section holds screens as tabs; a screen that
 * is not a tab (a task, a note, an exam) belongs to the section it is reached
 * from, so the menu always shows where the student is.
 *
 * Ayarlar and Geçmiş are in the account menu, outside the sections.
 */
export type SectionId = 'today' | 'plan' | 'courses' | 'review' | 'assistant';

export interface SectionTab {
  to: string;
  label: string;
  /** Other addresses this tab stays lit on. */
  also?: readonly string[];
}

export interface AppSection {
  id: SectionId;
  label: string;
  /** The screens inside, the first one opens the section. */
  tabs: readonly SectionTab[];
  /** Addresses that belong here without a tab of their own. */
  also?: readonly string[];
}

export const APP_SECTIONS: readonly AppSection[] = [
  {
    id: 'today',
    label: 'Bugün',
    tabs: [{ to: paths.home, label: 'Bugün' }],
    also: [paths.checkIn, '/tasks'],
  },
  {
    id: 'plan',
    label: 'Plan',
    tabs: [
      { to: paths.week, label: 'Hafta' },
      { to: paths.radar, label: 'Okul takvimi' },
      { to: paths.weeklySummary, label: 'Haftalık özet' },
      { to: paths.progress, label: 'Gidişat' },
      { to: paths.studyTime, label: 'Çalışma süreleri' },
      { to: paths.projectsDay, label: 'Projeler', also: [paths.projects, paths.mas] },
    ],
  },
  {
    id: 'courses',
    label: 'Dersler',
    tabs: [
      { to: paths.courses, label: 'Dersler', also: ['/topics', '/exams'] },
      { to: paths.notes, label: 'Notlar' },
      { to: paths.files, label: 'Dosyalar', also: ['/documents'] },
      { to: paths.examAnalysis, label: 'Sınav analizi' },
      { to: paths.automation, label: 'Not otomasyonu' },
    ],
  },
  {
    id: 'review',
    label: 'Tekrar',
    tabs: [
      { to: paths.notebook, label: 'Defter' },
      { to: paths.cards, label: 'Kartlar' },
      { to: paths.reviewRadar, label: 'Zayıf konular' },
    ],
  },
  {
    id: 'assistant',
    label: 'Asistan',
    tabs: [
      { to: paths.assistant, label: 'Sohbet', also: ['/quizzes'] },
      { to: paths.outsideAssistant, label: 'Dış Asistan' },
    ],
  },
];

const under = (pathname: string, base: string): boolean =>
  base === paths.home ? pathname === base : pathname === base || pathname.startsWith(`${base}/`);

const tabHolds = (tab: SectionTab, pathname: string): boolean =>
  under(pathname, tab.to) || (tab.also?.some((base) => under(pathname, base)) ?? false);

/** The section an address belongs to; null for the ones in the account menu. */
export const sectionOf = (pathname: string): AppSection | null =>
  APP_SECTIONS.find(
    (section) => section.tabs.some((tab) => tabHolds(tab, pathname)) || section.also?.some((base) => under(pathname, base)),
  ) ?? null;

/** The tab lit on an address, inside its section. */
export const tabOf = (section: AppSection, pathname: string): SectionTab | null =>
  section.tabs.find((tab) => tabHolds(tab, pathname)) ?? null;

/** The sections as this student sees them: the parts they turned off take their tabs with them. */
export const visibleSections = (hidden: readonly string[]): AppSection[] =>
  APP_SECTIONS.map((section) => ({
    ...section,
    tabs: section.tabs.filter((tab) => !isHiddenPath(tab.to, hidden)),
  })).filter((section) => section.tabs.length > 0);
