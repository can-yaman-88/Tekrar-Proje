// The parts of Tekrar a student may turn off (Ayarlar › Kullandığın bölümler,
// profiles.hidden_modules), and the one question everyone asks about them:
// "is this part on?" — here for the site and the Edge Functions, and as
// public.module_open(user, module) in the database. A new part goes into this
// list, into the check of the newest hidden_modules migration and into
// web/src/shared/config/modules.ts (modules.test.ts holds the three together).
//
// Off means off everywhere (since 2026-12-29): the page and its menu entry go,
// the server makes no work for it, and an outside AI's tools for it answer
// that it is closed. Nothing is ever deleted by turning a part off.

export const APP_MODULE_LABELS = {
  notes: 'Notlar',
  cards: 'Kartlar',
  spaced_review: 'Aralıklı tekrar',
  notebook: 'Defter',
  review_radar: 'Zayıf konular',
  study_time: 'Çalışma süreleri',
  radar: 'Okul takvimi',
  exam_analysis: 'Sınav analizi',
  mas: 'Projeler (MAS ve Günüm)',
  note_graph: 'Bilgi grafiği ve beyaz tahta',
  note_automation: 'Not otomasyonu',
  outside_assistant: 'Dış Asistan',
  gmail_radar: 'Gmail radarı',
  focus_timer: 'Focus Timer bağlantısı',
} as const satisfies Record<string, string>;

export type AppModuleId = keyof typeof APP_MODULE_LABELS;

export const isAppModuleId = (value: unknown): value is AppModuleId =>
  typeof value === 'string' && Object.hasOwn(APP_MODULE_LABELS, value);

/** The one check: a part is on unless the student's list names it. */
export const isModuleOpen = (hidden: readonly string[], module: AppModuleId): boolean => !hidden.includes(module);

/** Where a closed part is turned on again, as the menus name it. */
export const MODULES_WHERE = 'Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler';

/** One sentence for a closed part, wherever something asks for it. */
export const moduleClosedText = (module: AppModuleId): string =>
  `“${APP_MODULE_LABELS[module]}” bölümü kapalı. Açmak istersen: ${MODULES_WHERE}. Eski kayıtların duruyor.`;
