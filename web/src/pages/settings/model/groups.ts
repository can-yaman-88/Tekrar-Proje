import { MODULES_SECTION_ID } from '@features/module-switches';
import { SETTINGS_SECTIONS } from '@shared/config';

export type SettingsGroupId = 'hesap' | 'dersler' | 'planlama' | 'gorunum' | 'gelismis';

export interface SettingsGroup {
  id: SettingsGroupId;
  title: string;
  /** What is inside, in a few words. */
  hint: string;
  /** The cards other screens link to by their id. */
  anchors: readonly string[];
}

/** Ayarlar's five groups, in the address as `?grup=`. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { id: 'hesap', title: 'Hesap ve veriler', hint: 'E-posta, şifre, verini indirme, çıkış', anchors: [] },
  {
    id: 'dersler',
    title: 'Dersler ve dönem',
    hint: 'Dersler, izlence, dönem haftası, ders saatleri',
    anchors: [SETTINGS_SECTIONS.syllabus, SETTINGS_SECTIONS.termWeek, SETTINGS_SECTIONS.classSchedule],
  },
  { id: 'planlama', title: 'Planlama', hint: 'Çalışma düzeni, günlük kapasite, kendiliğinden plan', anchors: [SETTINGS_SECTIONS.studyStyle, SETTINGS_SECTIONS.capacity] },
  { id: 'gorunum', title: 'Görünüm ve bildirimler', hint: 'Açık ya da koyu, kullandığın bölümler, takvim', anchors: [MODULES_SECTION_ID, 'google-takvim'] },
  {
    id: 'gelismis',
    title: 'Gelişmiş',
    hint: 'Yapay zekâ anahtarı ve modeli, bağlantılar',
    anchors: [SETTINGS_SECTIONS.aiKey, SETTINGS_SECTIONS.outsideAi],
  },
];

/**
 * The group an address asks for: a link to a card opens the card's own group,
 * whatever the rest of the address says. Null: none asked, so a phone shows
 * the list of groups and a computer the first one beside it.
 */
export function groupOf(search: string, hash: string): SettingsGroupId | null {
  const anchor = decodeURIComponent(hash.replace(/^#/, ''));
  const byCard = SETTINGS_GROUPS.find((group) => anchor !== '' && group.anchors.includes(anchor));
  if (byCard) return byCard.id;
  const asked = new URLSearchParams(search).get('grup');
  return SETTINGS_GROUPS.find((group) => group.id === asked)?.id ?? null;
}
