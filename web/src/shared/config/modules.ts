import { paths } from './routes';

/**
 * Modül kapatma: the parts of Tekrar a student may hide from their menu and
 * pages. Hiding is display only: the server still runs a hidden module (its
 * review tasks, reminders, planners). The names are the database's own
 * (supabase/migrations/20261214030000_hidden_modules.sql checks them).
 *
 * The core of the app (Bugün, Asistan, Hafta, Günlük değerlendirme, Dosyalar,
 * Dersler, the summaries and Ayarlar) cannot be hidden.
 */
export const APP_MODULES = [
  {
    id: 'outside_assistant',
    label: 'Dış Asistan',
    description: 'Claude ya da ChatGPT gibi dışarıdan bağladığın yapay zekânın kaydı ve onay bekleyenleri.',
    paths: [paths.outsideAssistant],
  },
  {
    id: 'notes',
    label: 'Notlar',
    description: 'Not merkezi ve notların arasındaki bağlantıları gösteren bilgi grafiği.',
    paths: [paths.notes],
  },
  {
    id: 'cards',
    label: 'Kartlar',
    description: 'Ezber kartları ve aralıklı kart tekrarı.',
    paths: [paths.cards],
  },
  {
    id: 'note_automation',
    label: 'Not otomasyonu',
    description: 'El yazısı notlarını kendi bilgisayarında çalışan bir otomasyonla temize çekme.',
    paths: [paths.automation],
  },
  {
    id: 'mas',
    label: 'MAS (projeler ve Günüm)',
    description: 'Ders dışı projeler, Günüm planlayıcısı, MAS kokpiti ve okuldan ve Gmail’den gelenleri toplayan Radar.',
    paths: [paths.mas, paths.projects, paths.radar],
  },
  {
    id: 'exam_analysis',
    label: 'Sınav analizi',
    description: 'Eski vize ve final sorularının konulara bağlanması.',
    paths: [paths.examAnalysis],
  },
  {
    id: 'study_time',
    label: 'Çalışma süreleri',
    description: 'Sayaçla tuttuğun sürelerin istatistikleri.',
    paths: [paths.studyTime],
  },
  {
    id: 'notebook',
    label: 'Defter',
    description: 'Aralıklı tekrar takvimin ve hata defterin.',
    paths: [paths.notebook],
  },
  {
    id: 'review_radar',
    label: 'Tekrar radarı',
    description: 'Unutulmaya yüz tutan konuların listesi.',
    paths: [paths.reviewRadar],
  },
] as const satisfies readonly { id: string; label: string; description: string; paths: readonly string[] }[];

export type AppModule = (typeof APP_MODULES)[number];
export type AppModuleId = AppModule['id'];

const MODULE_IDS: ReadonlySet<string> = new Set(APP_MODULES.map((module) => module.id));

export const isAppModuleId = (value: unknown): value is AppModuleId =>
  typeof value === 'string' && MODULE_IDS.has(value);

const under = (pathname: string, base: string): boolean =>
  pathname === base || pathname.startsWith(`${base}/`);

/** The module a page belongs to; null for the core pages, which always show. */
export function moduleOfPath(pathname: string): AppModule | null {
  // Strip a query or hash, so a link target can be checked as well as a location.
  const path = pathname.replace(/[?#].*$/, '');
  return APP_MODULES.find((module) => module.paths.some((base) => under(path, base))) ?? null;
}

/** True when the page or link belongs to a module the student hid. */
export function isHiddenPath(pathname: string, hidden: readonly string[]): boolean {
  if (hidden.length === 0) return false;
  const module = moduleOfPath(pathname);
  return module !== null && hidden.includes(module.id);
}
