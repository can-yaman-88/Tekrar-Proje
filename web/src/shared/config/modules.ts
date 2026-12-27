import { paths } from './routes';

/**
 * Modül kapatma: the parts of Tekrar a student may hide from their menu and
 * pages. Hiding is display only: the server still runs a hidden module (its
 * review tasks, reminders, planners). The names are the database's own
 * (supabase/migrations/20261227090000_advanced_modules_off.sql checks them).
 *
 * The core of the app (Bugün, Asistan, Hafta, Günlük değerlendirme, Dosyalar,
 * Dersler, the summaries and Ayarlar) cannot be hidden.
 *
 * `advanced` parts are hidden on a new account until the student turns them
 * on (the column's default in that migration); accounts from before
 * 2026-12-27 keep their own list.
 */
export const APP_MODULES = [
  {
    id: 'notes',
    label: 'Notlar',
    description: 'Not merkezi: ders notların, kavram kağıtların ve günlük notların.',
    paths: [paths.notes],
    advanced: false,
  },
  {
    id: 'cards',
    label: 'Kartlar',
    description: 'Ezber kartları ve aralıklı kart tekrarı.',
    paths: [paths.cards],
    advanced: false,
  },
  {
    id: 'notebook',
    label: 'Defter',
    description: 'Aralıklı tekrar takvimin ve hata defterin.',
    paths: [paths.notebook],
    advanced: false,
  },
  {
    id: 'review_radar',
    label: 'Zayıf konular',
    description: 'Unutulmaya yüz tutan konuların listesi.',
    paths: [paths.reviewRadar],
    advanced: false,
  },
  {
    id: 'study_time',
    label: 'Çalışma süreleri',
    description: 'Sayaçla tuttuğun sürelerin istatistikleri.',
    paths: [paths.studyTime],
    advanced: false,
  },
  {
    id: 'radar',
    label: 'Okul takvimi',
    description: 'Moodle takvimindeki ödev teslimleri ve sınavlar.',
    paths: [paths.radar],
    advanced: false,
  },
  {
    id: 'exam_analysis',
    label: 'Sınav analizi',
    description: 'Eski vize ve final sorularının konulara bağlanması.',
    paths: [paths.examAnalysis],
    advanced: true,
  },
  {
    id: 'mas',
    label: 'Projeler (MAS ve Günüm)',
    description: 'Ders dışı projeler, Günüm planlayıcısı ve MAS kokpiti.',
    paths: [paths.mas, paths.projects],
    advanced: true,
  },
  {
    id: 'note_graph',
    label: 'Bilgi grafiği ve beyaz tahta',
    description: 'Notlarının arasındaki bağlantıların haritası ve sonsuz tuval.',
    paths: [paths.notesGraph],
    advanced: true,
  },
  {
    id: 'note_automation',
    label: 'Not otomasyonu',
    description: 'El yazısı notlarını kendi bilgisayarında çalışan bir otomasyonla temize çekme.',
    paths: [paths.automation],
    advanced: true,
  },
  {
    id: 'outside_assistant',
    label: 'Dış Asistan',
    description: 'Claude gibi bir yapay zekâyı Tekrar’a dışarıdan bağlama, yaptıklarının kaydı ve onay bekleyenleri.',
    paths: [paths.outsideAssistant],
    advanced: true,
  },
  {
    id: 'gmail_radar',
    label: 'Gmail radarı',
    description: 'Okul takvimi sayfasında cevap bekleyen maillerin (yalnız okur).',
    paths: [],
    advanced: true,
  },
  {
    id: 'focus_timer',
    label: 'Focus Timer bağlantısı',
    description: 'Ayrı Android sayaç uygulamasının sürelerini Tekrar’a alma.',
    paths: [],
    advanced: true,
  },
] as const satisfies readonly {
  id: string;
  label: string;
  description: string;
  paths: readonly string[];
  advanced: boolean;
}[];

export type AppModule = (typeof APP_MODULES)[number];
export type AppModuleId = AppModule['id'];

const MODULE_IDS: ReadonlySet<string> = new Set(APP_MODULES.map((module) => module.id));

export const isAppModuleId = (value: unknown): value is AppModuleId =>
  typeof value === 'string' && MODULE_IDS.has(value);

const under = (pathname: string, base: string): boolean =>
  pathname === base || pathname.startsWith(`${base}/`);

/**
 * The modules a page belongs to, the closest first: the knowledge graph is
 * its own part and Notlar's too. None for the core pages, which always show.
 */
export function modulesOfPath(pathname: string): AppModule[] {
  // Strip a query or hash, so a link target can be checked as well as a location.
  const path = pathname.replace(/[?#].*$/, '');
  const reach = (module: AppModule): number =>
    Math.max(-1, ...(module.paths as readonly string[]).filter((base) => under(path, base)).map((base) => base.length));
  return APP_MODULES.filter((module) => reach(module) >= 0).sort((a, b) => reach(b) - reach(a));
}

/** The part a page is hidden with: its own, or one it sits under; null when the page shows. */
export const hiddenModuleOf = (pathname: string, hidden: readonly string[]): AppModule | null =>
  hidden.length === 0 ? null : (modulesOfPath(pathname).find((module) => hidden.includes(module.id)) ?? null);

/** True when the page or link belongs to a module the student hid. */
export const isHiddenPath = (pathname: string, hidden: readonly string[]): boolean => hiddenModuleOf(pathname, hidden) !== null;
