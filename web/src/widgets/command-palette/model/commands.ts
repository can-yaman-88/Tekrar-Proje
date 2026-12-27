import { foldNoteText } from '@entities/note';
import { paths } from '@shared/config';

/** Something Ctrl+K can do without a search: open a page, start a note. */
export interface PaletteCommand {
  id: string;
  label: string;
  /** Other words it is found by. */
  keywords: string;
  group: 'Git' | 'Yap';
  /** A page to open; or an action the palette runs (new note, today's note). */
  to?: string;
  action?: 'new-note' | 'daily-note' | 'new-canvas';
}

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: 'new-note', label: 'Yeni not', keywords: 'not yaz olustur create', group: 'Yap', action: 'new-note' },
  { id: 'daily-note', label: 'Bugünün notu', keywords: 'gunluk daily bugun', group: 'Yap', action: 'daily-note' },
  { id: 'new-canvas', label: 'Yeni beyaz tahta', keywords: 'canvas tahta tuval cizim', group: 'Yap', action: 'new-canvas' },
  { id: 'checkin', label: 'Günü kapat', keywords: 'checkin rapor gunluk degerlendirme yaz', group: 'Yap', to: paths.checkIn },
  { id: 'today', label: 'Bugün', keywords: 'pano gorevler today', group: 'Git', to: paths.home },
  { id: 'week', label: 'Hafta', keywords: 'haftalik plan week', group: 'Git', to: paths.week },
  { id: 'notes', label: 'Notlar', keywords: 'not merkezi notes', group: 'Git', to: paths.notes },
  { id: 'graph', label: 'Bilgi grafiği', keywords: 'graph grafik baglanti', group: 'Git', to: paths.notesGraph },
  { id: 'assistant', label: 'Asistan', keywords: 'ai sohbet chat yapay zeka', group: 'Git', to: paths.assistant },
  { id: 'cards', label: 'Kartlar', keywords: 'flashcard fsrs tekrar kart', group: 'Git', to: paths.cards },
  { id: 'review', label: 'Kart tekrarı', keywords: 'kart calis review', group: 'Git', to: paths.cardReview },
  { id: 'files', label: 'Dosyalar', keywords: 'pdf kutuphane files', group: 'Git', to: paths.files },
  { id: 'courses', label: 'Dersler', keywords: 'ders courses', group: 'Git', to: paths.courses },
  { id: 'notebook', label: 'Defter', keywords: 'hata defteri notebook', group: 'Git', to: paths.notebook },
  { id: 'exam-analysis', label: 'Sınav analizi', keywords: 'gecmis sinav analiz', group: 'Git', to: paths.examAnalysis },
  { id: 'history', label: 'Geçmiş', keywords: 'history gecmis', group: 'Git', to: paths.history },
  { id: 'weekly-summary', label: 'Haftalık özet', keywords: 'hafta ozet summary', group: 'Git', to: paths.weeklySummary },
  { id: 'review-radar', label: 'Zayıf konular', keywords: 'tekrar radari unutulan radar', group: 'Git', to: paths.reviewRadar },
  { id: 'outside-assistant', label: 'Dış Asistan', keywords: 'claude chatgpt mcp', group: 'Git', to: paths.outsideAssistant },
  { id: 'automation', label: 'Not otomasyonu', keywords: 'otomasyon betik', group: 'Git', to: paths.automation },
  {
    id: 'study-time',
    label: 'Çalışma süreleri',
    keywords: 'çalışma süresi istatistik focus timer ortalama',
    group: 'Git',
    to: paths.studyTime,
  },
  { id: 'progress', label: 'Gidişat', keywords: 'ilerleme progress', group: 'Git', to: paths.progress },
  { id: 'mas', label: 'MAS kokpiti', keywords: 'mas proje kokpit', group: 'Git', to: paths.mas },
  { id: 'projects', label: 'Projeler', keywords: 'proje projects', group: 'Git', to: paths.projects },
  { id: 'day-planner', label: 'Günüm', keywords: 'gun plan planlayici gunluk rutin yapilacak todo', group: 'Git', to: paths.projectsDay },
  { id: 'radar', label: 'Okul takvimi', keywords: 'okul moodle gmail radar', group: 'Git', to: paths.radar },
  { id: 'settings', label: 'Ayarlar', keywords: 'settings ayar model tema', group: 'Git', to: paths.settings },
];

/** The commands matching every word typed, the ones whose name starts with it first. */
export function matchCommands(query: string, commands: readonly PaletteCommand[] = PALETTE_COMMANDS): PaletteCommand[] {
  const words = foldNoteText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands
    .map((command) => {
      const label = foldNoteText(command.label);
      const haystack = `${label} ${foldNoteText(command.keywords)}`;
      if (!words.every((word) => haystack.includes(word))) return null;
      return { command, score: label.startsWith(words[0] ?? '') ? 0 : label.includes(words[0] ?? '') ? 1 : 2 };
    })
    .filter((item): item is { command: PaletteCommand; score: number } => item !== null)
    .sort((a, b) => a.score - b.score)
    .map((item) => item.command);
}
