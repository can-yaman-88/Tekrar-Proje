// İlk kurulum: what a new student tells Tekrar before their first week.
//
// Four short questions — courses, topics, exams, time — and then the week's
// plan. A step is done when the student's own rows say so (setup_progress(),
// migrations 20261214050000 and 20261227120000), never by a box they tick, so
// a step done anywhere in the app counts. Nothing here needs the AI: its key
// is asked for only where a feature that needs it is pressed.
//
// The web page (/hos-geldin) and Bugün, and Rehber (assistant-chat/guide.ts),
// read these same rules.

export const SETUP_STEP_IDS = ['courses', 'topics', 'exams', 'capacity', 'first_plan'] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** What setup_progress() reads from the student's rows. */
export interface SetupFacts {
  /** Their own OpenRouter key is saved. */
  aiKey: boolean;
  courses: boolean;
  /** Topics, or a course planned without them. */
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

/** What the student did with the first run (profiles.setup_guide). */
export interface SetupGuideState {
  /** When they said not to be reminded of it any more; null while it is open. */
  closedAt: string | null;
  /** When they went through the first run, or past it; null until then. */
  welcomedAt: string | null;
}

export interface SetupStepDefinition {
  id: SetupStepId;
  title: string;
  /** Where else it is done, as the menus name it. */
  where: string;
}

export const SETUP_STEPS: readonly SetupStepDefinition[] = [
  { id: 'courses', title: 'Derslerini ekle', where: 'Dersler › Ders ekle' },
  { id: 'topics', title: 'Konularını gir', where: 'Dersler › ders › Konu ekle' },
  { id: 'exams', title: 'Sınav tarihlerini gir', where: 'Dersler › ders › Sınavlar' },
  { id: 'capacity', title: 'Hangi gün ne kadar çalışacağını söyle', where: 'Ayarlar › Planlama › Günlük çalışma kapasiten' },
  { id: 'first_plan', title: 'İlk haftanı planla', where: 'Bugün ya da Hafta › Haftayı planla' },
];

const DONE: Record<SetupStepId, (facts: SetupFacts) => boolean> = {
  courses: (facts) => facts.courses,
  topics: (facts) => facts.topics,
  exams: (facts) => facts.exams,
  capacity: (facts) => facts.capacity,
  first_plan: (facts) => facts.plan,
};

export const NO_SETUP_FACTS: SetupFacts = Object.fromEntries(FACT_KEYS.map((key) => [key, false])) as unknown as SetupFacts;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** setup_progress()'s answer, read leniently: anything missing is not done. */
export function parseSetupFacts(raw: unknown): SetupFacts {
  const source = isRecord(raw) ? raw : {};
  return Object.fromEntries(FACT_KEYS.map((key) => [key, source[key] === true])) as unknown as SetupFacts;
}

/** profiles.setup_guide, read leniently: a broken value is an open first run. */
export function parseSetupGuide(raw: unknown): SetupGuideState {
  if (!isRecord(raw)) return { closedAt: null, welcomedAt: null };
  return {
    closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : null,
    welcomedAt: typeof raw.welcomedAt === 'string' ? raw.welcomedAt : null,
  };
}

/** A database from before the first run: nothing to show, the student is past it. */
export const CLOSED_SETUP_GUIDE: SetupGuideState = { closedAt: 'legacy', welcomedAt: 'legacy' };

export interface SetupStepView extends SetupStepDefinition {
  done: boolean;
}

export interface SetupProgress {
  steps: SetupStepView[];
  finished: number;
  total: number;
  /** The first step that is not done, the one to do now. */
  next: SetupStepView | null;
  /** There is a first plan: whatever else is missing, the student is under way. */
  complete: boolean;
}

export function setupProgress(facts: SetupFacts): SetupProgress {
  const steps = SETUP_STEPS.map((step): SetupStepView => ({ ...step, done: DONE[step.id](facts) }));
  return {
    steps,
    finished: steps.filter((step) => step.done).length,
    total: steps.length,
    next: steps.find((step) => !step.done) ?? null,
    complete: facts.plan,
  };
}

/** Bugün offers to go on until there is a first plan, or the student says not to be reminded. */
export function setupShown(progress: SetupProgress, state: SetupGuideState): boolean {
  return state.closedAt === null && !progress.complete;
}

/**
 * The first run opens once, before the app, on an account that has neither
 * gone through it nor closed it (everyone already using the app had it closed
 * for them).
 */
export function welcomeShown(state: SetupGuideState): boolean {
  return state.welcomedAt === null && state.closedAt === null;
}

/** The student's first steps as Rehber reads them (assistant-chat/guide.ts): where they are, what is next. */
export function setupPromptLines(progress: SetupProgress): string[] {
  if (progress.complete) return ['ilk kurulum: bitti, ilk planı var'];
  return [
    `ilk kurulum (/hos-geldin): ${progress.finished}/${progress.total} adım yapıldı`,
    ...progress.steps.map((step) => `- ${step.title} (${step.where}): ${step.done ? 'yapıldı' : 'yapılmadı'}`),
    progress.next ? `sıradaki adım: ${progress.next.title}` : 'sıradaki adım: yok',
  ];
}
