import { APP } from '@domain/app-name';
import { APP_MODULE_LABELS, type AppModuleId } from '@domain/modules';
import { paths } from './routes';

/**
 * Modül kapatma: the parts of Tekrar a student may turn off. A part that is
 * off leaves the menu and its pages, and the server makes no work for it
 * either (no review task, reminder or planned work; an outside AI's tools for
 * it answer that it is closed). Nothing is deleted. The names are shared with
 * the server (@domain/modules) and are the database's own
 * (supabase/migrations/20261229090000_modules_on_server.sql checks them).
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
    label: APP_MODULE_LABELS.notes,
    description: 'Not merkezi: ders notların, kavram kağıtların ve günlük notların.',
    paths: [paths.notes],
    advanced: false,
  },
  {
    id: 'cards',
    label: APP_MODULE_LABELS.cards,
    description: 'Ezber kartları ve aralıklı kart tekrarı.',
    paths: [paths.cards],
    advanced: false,
  },
  {
    id: 'spaced_review',
    label: APP_MODULE_LABELS.spaced_review,
    description: 'Biten konuların tekrar günleri, tekrar görevleri ve hatırlatmaları. Kapatınca hiçbiri çıkmaz.',
    paths: [],
    advanced: false,
  },
  {
    id: 'notebook',
    label: APP_MODULE_LABELS.notebook,
    description: 'Tekrar takviminin ve takıldığın yerlerin (hata defteri) sayfası. Kapatınca deftere bir şey yazılmaz.',
    paths: [paths.notebook],
    advanced: false,
  },
  {
    id: 'review_radar',
    label: APP_MODULE_LABELS.review_radar,
    description: 'Unutulmaya yüz tutan konuların listesi.',
    paths: [paths.reviewRadar],
    advanced: false,
  },
  {
    id: 'study_time',
    label: APP_MODULE_LABELS.study_time,
    description: 'Sayaçla tuttuğun sürelerin istatistikleri.',
    paths: [paths.studyTime],
    advanced: false,
  },
  {
    id: 'radar',
    label: APP_MODULE_LABELS.radar,
    description: 'Moodle takvimindeki ödev teslimleri ve sınavlar.',
    paths: [paths.radar],
    advanced: false,
  },
  {
    id: 'exam_analysis',
    label: APP_MODULE_LABELS.exam_analysis,
    description: 'Eski vize ve final sorularının konulara bağlanması.',
    paths: [paths.examAnalysis],
    advanced: true,
  },
  {
    id: 'mas',
    label: APP_MODULE_LABELS.mas,
    description: 'Ders dışı projeler, Günüm planlayıcısı ve MAS kokpiti.',
    paths: [paths.mas, paths.projects],
    advanced: true,
  },
  {
    id: 'note_graph',
    label: APP_MODULE_LABELS.note_graph,
    description: 'Notlarının arasındaki bağlantıların haritası ve sonsuz tuval.',
    paths: [paths.notesGraph],
    advanced: true,
  },
  {
    id: 'note_automation',
    label: APP_MODULE_LABELS.note_automation,
    description: 'El yazısı notlarını kendi bilgisayarında çalışan bir otomasyonla temize çekme.',
    paths: [paths.automation],
    advanced: true,
  },
  {
    id: 'outside_assistant',
    label: APP_MODULE_LABELS.outside_assistant,
    description: `Claude gibi bir yapay zekâyı ${APP.to} dışarıdan bağlama, yaptıklarının kaydı ve onay bekleyenleri.`,
    paths: [paths.outsideAssistant],
    advanced: true,
  },
  {
    id: 'gmail_radar',
    label: APP_MODULE_LABELS.gmail_radar,
    description: 'Okul takvimi sayfasında cevap bekleyen maillerin (yalnız okur).',
    paths: [],
    advanced: true,
  },
  {
    id: 'focus_timer',
    label: APP_MODULE_LABELS.focus_timer,
    description: `Ayrı Android sayaç uygulamasının sürelerini ${APP.to} alma.`,
    paths: [],
    advanced: true,
  },
] as const satisfies readonly {
  id: AppModuleId;
  label: string;
  description: string;
  paths: readonly string[];
  advanced: boolean;
}[];

export type AppModule = (typeof APP_MODULES)[number];
export { type AppModuleId, isAppModuleId } from '@domain/modules';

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
