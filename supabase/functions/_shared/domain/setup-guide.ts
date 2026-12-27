// Kurulum: the first steps a new student takes, in order.
//
// A step is done when the student's own rows say so (setup_progress(),
// migration 20261214050000): never by a box they tick, so a step done
// anywhere — a syllabus uploaded from Ayarlar, a check-in from Bugün — ticks
// itself. The plan step is the one that teaches the assistant: only a plan
// the planner made (a weekly plan applied, an exam plan) ticks it, not a task
// added by hand. A step that does not fit them can be skipped. The list stays
// on the menu and on Bugün until every step is done or skipped, or until the
// student closes it.
//
// The web page (/kurulum), the sidebar and Bugün read these same rules.

export const SETUP_STEP_IDS = [
  'ai_key',
  'syllabus',
  'exams',
  'term_week',
  'class_schedule',
  'capacity',
  'first_plan',
  'first_session',
  'first_check_in',
] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** What setup_progress() reads from the student's rows. */
export interface SetupFacts {
  /** Their own OpenRouter key is saved. */
  aiKey: boolean;
  courses: boolean;
  topics: boolean;
  exams: boolean;
  termWeek: boolean;
  classSessions: boolean;
  capacity: boolean;
  /** A plan from the planner: a weekly plan applied, or work it put on the board. */
  plan: boolean;
  session: boolean;
  checkIn: boolean;
}

const FACT_KEYS: readonly (keyof SetupFacts)[] = [
  'aiKey',
  'courses',
  'topics',
  'exams',
  'termWeek',
  'classSessions',
  'capacity',
  'plan',
  'session',
  'checkIn',
];

/** What the student did with the list (profiles.setup_guide). */
export interface SetupGuideState {
  skipped: SetupStepId[];
  /** When they closed the list; null while it is open. */
  closedAt: string | null;
  /**
   * When they went through the welcome (/hos-geldin, three short screens on
   * a new account's first visit); null until then.
   */
  welcomedAt: string | null;
}

export interface SetupStepDefinition {
  id: SetupStepId;
  title: string;
  /** Why it matters, in a sentence or two. */
  why: string;
  /** Where it is done, as the menus name it. */
  where: string;
  /** The skip button's words. */
  skipLabel: string;
  /** Needs the AI (the student's own key). */
  needsAi: boolean;
}

export const SETUP_STEPS: readonly SetupStepDefinition[] = [
  {
    id: 'ai_key',
    title: 'Yapay zekâ anahtarını ekle',
    why:
      'İzlence okuma, plan ve değerlendirme yapay zekâyla çalışır; masrafı senin OpenRouter hesabından düşer. ' +
      'Anahtarsız da planlayabilir, görev ve konu takip edebilirsin; anahtar yalnız yapay zekâ özellikleri için gerekir.',
    where: 'Ayarlar › Yapay zekâ anahtarı',
    skipLabel: 'Anahtarsız devam et',
    needsAi: false,
  },
  {
    id: 'syllabus',
    title: 'İzlenceni yükle',
    why: 'Derslerin, haftalık konuların ve sınav tarihlerin izlenceden çıkar; plan bunlarla kurulur. Her ders için bir PDF yeter.',
    where: 'Ayarlar › İzlence yükle',
    skipLabel: 'Şimdilik değil',
    needsAi: true,
  },
  {
    id: 'exams',
    title: 'Sınav tarihlerini kontrol et',
    why: 'Plan, sınavı yaklaşan derse ağırlık verir. İzlencede tarih yoksa sınavı dersin sayfasından elle ekle.',
    where: 'Dersler › ders › Sınavlar',
    skipLabel: 'Sınavım yok',
    needsAi: false,
  },
  {
    id: 'term_week',
    title: 'Dönemin kaçıncı haftasında olduğunu söyle',
    why: 'Plan, derste henüz işlenmemiş haftaların konularını bekletir; sana daha görmediğin konuyu vermez.',
    where: 'Ayarlar › Dönem haftası',
    skipLabel: 'Atla',
    needsAi: false,
  },
  {
    id: 'class_schedule',
    title: 'Ders programını gir',
    why: 'Ders saatlerin o günün çalışma süresinden düşülür; plan dolu bir güne fazla iş koymaz.',
    where: 'Ayarlar › Sabit program ve gün penceresi',
    skipLabel: 'Programım yok',
    needsAi: false,
  },
  {
    id: 'capacity',
    title: 'Hangi gün ne kadar çalışacağını ayarla',
    why: 'Plan her güne en fazla bu kadar iş koyar. Ayarlamazsan geçmişine bakarak kendisi tahmin eder.',
    where: 'Ayarlar › Günlük çalışma kapasiten',
    skipLabel: 'Otomatik kalsın',
    needsAi: false,
  },
  {
    id: 'first_plan',
    title: 'Asistanla haftanı planla',
    why:
      'Asistan derslerini, sınavlarını ve boş zamanını bilir: haftanın görevlerini günlere dağıtıp önizleme olarak gösterir. ' +
      'Beğenirsen “Uygula”ya basarsın, her plan geri alınır.',
    where: 'Bugün › “Asistanla planla” › önizlemede “Uygula”',
    skipLabel: 'Atla',
    needsAi: true,
  },
  {
    id: 'first_session',
    title: 'Bir görevi sayaçla çalış',
    why: 'Gerçek süreni ölçer; plan zamanla tahminlerini buna göre düzeltir.',
    where: 'Bugün › bir görev › sayaç',
    skipLabel: 'Atla',
    needsAi: false,
  },
  {
    id: 'first_check_in',
    title: 'Günün sonunda değerlendirme yaz',
    why: 'Ne yaptığını bir arkadaşına anlatır gibi yaz; yapamadıkların kendiliğinden yeniden planlanır.',
    where: 'Günlük değerlendirme',
    skipLabel: 'Atla',
    needsAi: true,
  },
];

const DONE: Record<SetupStepId, (facts: SetupFacts) => boolean> = {
  ai_key: (facts) => facts.aiKey,
  syllabus: (facts) => facts.topics,
  exams: (facts) => facts.exams,
  term_week: (facts) => facts.termWeek,
  class_schedule: (facts) => facts.classSessions,
  capacity: (facts) => facts.capacity,
  first_plan: (facts) => facts.plan,
  first_session: (facts) => facts.session,
  first_check_in: (facts) => facts.checkIn,
};

export const NO_SETUP_FACTS: SetupFacts = Object.fromEntries(FACT_KEYS.map((key) => [key, false])) as unknown as SetupFacts;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isSetupStepId = (value: unknown): value is SetupStepId =>
  typeof value === 'string' && (SETUP_STEP_IDS as readonly string[]).includes(value);

/** setup_progress()'s answer, read leniently: anything missing is not done. */
export function parseSetupFacts(raw: unknown): SetupFacts {
  const source = isRecord(raw) ? raw : {};
  return Object.fromEntries(FACT_KEYS.map((key) => [key, source[key] === true])) as unknown as SetupFacts;
}

/** profiles.setup_guide, read leniently: unknown steps are dropped, a broken value is an open list. */
export function parseSetupGuide(raw: unknown): SetupGuideState {
  if (!isRecord(raw)) return { skipped: [], closedAt: null, welcomedAt: null };
  const skipped = Array.isArray(raw.skipped) ? [...new Set(raw.skipped.filter(isSetupStepId))] : [];
  return {
    skipped,
    closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : null,
    welcomedAt: typeof raw.welcomedAt === 'string' ? raw.welcomedAt : null,
  };
}

/** A database from before the list: nothing to show, the student is past it. */
export const CLOSED_SETUP_GUIDE: SetupGuideState = { skipped: [], closedAt: 'legacy', welcomedAt: 'legacy' };

export type SetupStepStatus = 'done' | 'skipped' | 'open';

export interface SetupStepView extends SetupStepDefinition {
  status: SetupStepStatus;
}

export interface SetupProgress {
  steps: SetupStepView[];
  /** Steps done or skipped. */
  finished: number;
  total: number;
  /** Every step done or skipped. */
  complete: boolean;
  /** The first open step, the one to do now. */
  next: SetupStepView | null;
}

export function setupProgress(facts: SetupFacts, state: SetupGuideState): SetupProgress {
  const skipped = new Set(state.skipped);
  const steps = SETUP_STEPS.map((step): SetupStepView => ({
    ...step,
    // Done beats skipped: a step skipped and later done anyway shows as done.
    status: DONE[step.id](facts) ? 'done' : skipped.has(step.id) ? 'skipped' : 'open',
  }));
  const finished = steps.filter((step) => step.status !== 'open').length;
  return {
    steps,
    finished,
    total: steps.length,
    complete: finished === steps.length,
    next: steps.find((step) => step.status === 'open') ?? null,
  };
}

/** The list stays on the menu and on Bugün until it is complete or closed. */
export function setupShown(progress: SetupProgress, state: SetupGuideState): boolean {
  return state.closedAt === null && !progress.complete;
}

/**
 * The welcome opens once, before the app, on an account that has neither
 * gone through it nor closed the list (everyone already using the app had
 * the list closed for them).
 */
export function welcomeShown(state: SetupGuideState): boolean {
  return state.welcomedAt === null && state.closedAt === null;
}

/** The study loop the app runs, in five words: on the welcome and on Kurulum. */
export const SETUP_LOOP = [
  { title: 'İzlence', text: 'Dersler, konular ve sınavlar' },
  { title: 'Plan', text: 'Konular günlere dağılır' },
  { title: 'Çalış', text: 'Bugün’deki görevler, sayaçla' },
  { title: 'Değerlendir', text: 'Günün sonunda bir paragraf' },
  { title: 'Düzelt', text: 'Plan kendini yeniden kurar' },
] as const;

/** Skipping a step, or taking a skip back: the new state to save. */
export function withSkip(state: SetupGuideState, id: SetupStepId, skip: boolean): SetupGuideState {
  const skipped = state.skipped.filter((step) => step !== id);
  return { ...state, skipped: skip ? [...skipped, id] : skipped };
}

/** The student's first steps as Rehber reads them (assistant-chat/guide.ts): where they are, what is next. */
export function setupPromptLines(progress: SetupProgress, state: SetupGuideState): string[] {
  const mark: Record<SetupStepStatus, string> = { done: 'yapıldı', skipped: 'atlandı', open: 'yapılmadı' };
  return [
    `kurulum listesi: ${progress.finished}/${progress.total} adım bitti` +
      (state.closedAt !== null ? ', öğrenci listeyi kapattı (Ayarlar › Hesap › Kurulum ile açılır)' : '') +
      (progress.complete ? ', hepsi bitti' : ''),
    ...progress.steps.map((step) => `- ${step.title} (${step.where}): ${mark[step.status]}`),
    progress.next ? `sıradaki adım: ${progress.next.title}` : 'sıradaki adım: yok',
  ];
}
