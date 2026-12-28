// The shapes a topic's study can take, as data.
//
// A student picks one in the first run or in Ayarlar (profiles.study_style),
// and everything that plans, names or judges study work reads it here: which
// steps a topic goes through, when it counts as finished, when its first
// review comes and what a review asks for. The database holds the same rules
// for work ticked off in the app (public.loop_finished_by,
// public.first_review_of, public.review_task_copy); study-style.test.ts keeps
// the two in step.
//
// The step names are the same in every style, because tasks are stored under
// them: a `concept_note` task is the concept page in one style and the study
// sitting in another. Only the words the student reads change.
//
// A topic finished under one style stays finished when the student changes to
// another: topics.loop_style holds the style it was finished under, and it can
// only keep a topic finished, never ask for a step. What is still to do, and
// every word, follows the student's current style.
import type { StudyStep } from '../contracts/enums.contract.ts';

export const STUDY_STYLES = ['standard', 'feynman', 'simple'] as const;
export type StudyStyle = (typeof STUDY_STYLES)[number];

export const isStudyStyle = (value: unknown): value is StudyStyle =>
  typeof value === 'string' && (STUDY_STYLES as readonly string[]).includes(value);

/** What a new account starts with, and the one the first run recommends. */
export const RECOMMENDED_STYLE: StudyStyle = 'standard';

/**
 * The style of every account from before there was a choice; what a caller that
 * was told nothing gets, so nobody's loop changes by itself.
 */
export const ORIGINAL_STYLE: StudyStyle = 'feynman';

/** What one step costs and how it is written. */
export interface StyleStep {
  /** In the middle of a sentence: "önce konsept sayfası gerekiyor". */
  label: string;
  /** One word, for a row of steps: "konsept ✓, sınav bekliyor". */
  short: string;
  /** The chip on a task's card. */
  tag: string;
  title: (topic: string) => string;
  instructions: string;
  /** The same step in the last week before an exam. */
  sprint: string;
  minutes: number;
  sprintMinutes: number;
  targetCount: number | null;
}

export interface StyleReview {
  /** null = the review is not a set of questions. */
  questions: number | null;
  minutes: number;
  title: (topic: string) => string;
  instructions: string;
}

export interface StudyStyleDef {
  name: string;
  /** One line under the name, where the student chooses. */
  summary: string;
  /** Who it suits. */
  suits: string;
  /** What an AI helping this student has to know; null for the original loop, which the prompts describe already. */
  guide: string | null;
  /** The steps the planners make, in order. The harder set is extra in every style. */
  loop: readonly StudyStep[];
  /**
   * When a topic is finished: every group needs one of its steps done. A step
   * in the same group does another's job, so work done under one style still
   * counts under the next.
   */
  finishing: readonly (readonly StudyStep[])[];
  /** What each step waits for. */
  before: Record<StudyStep, readonly StudyStep[]>;
  steps: Record<StudyStep, StyleStep>;
  /** Steps done back to back, planned on one day under one card. */
  sameSitting: readonly StudyStep[];
  /** The card that holds a topic's study and its explanation. */
  sitting: { title: (topic: string) => string; instructions: string };
  /** The first review after the loop: days from its end, and the SM-2 repetitions the loop is worth. */
  firstReview: { days: number; repetitions: number };
  review: StyleReview;
  /** How much of an exam's risk finished work takes away: 75 in all, by step. */
  credit: readonly { steps: readonly StudyStep[]; points: number }[];
}

const TEN_QUESTIONS: StyleStep = {
  label: '10 soru',
  short: 'soru',
  tag: 'Soru',
  title: (topic) => `${topic} — 10 soru çöz`,
  instructions: 'Konudan 10 soru çöz; yanlış yaptığın sorunun yanına nedenini yaz.',
  sprint: 'Sınavda çıkabilecek 10 soru çöz, yanlışlarını işaretle.',
  minutes: 30,
  sprintMinutes: 30,
  targetCount: 10,
};

const OWN_WORDS: StyleStep = {
  label: 'anlatım',
  short: 'anlatım',
  tag: 'Anlatım',
  title: (topic) => `${topic} — kendi cümlelerinle anlat`,
  instructions: 'Notlara bakmadan konuyu birine anlatır gibi yaz; takıldığın yere dönüp bak.',
  sprint: 'Notlara bakmadan konuyu baştan anlat. Takıldığın yeri not et.',
  minutes: 25,
  sprintMinutes: 25,
  targetCount: null,
};

const HARD_QUESTIONS: StyleStep = {
  label: 'zor sorular',
  short: 'zor sorular',
  tag: 'Zor sorular',
  title: (topic) => `${topic} — ileri seviye problemler`,
  instructions: 'Elindeki zor sorulardan çöz; takıldığın adımı not al.',
  sprint: 'Elindeki zor soru setinden çöz; sınavın ayırt edici soruları buradan gelir.',
  minutes: 45,
  sprintMinutes: 40,
  targetCount: 5,
};

/** The five-question review; the plain and the original style share it. */
const FIVE_QUESTIONS: StyleReview = {
  questions: 5,
  minutes: 15,
  title: (topic) => `Tekrar: ${topic} — 5 soru`,
  instructions:
    'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. ' +
    'Takıldığın soruyu "Takıldığın yerler"e yaz.',
};

const PLAIN_SITTING = {
  title: (topic: string) => `${topic} — çalışma ve anlatım`,
  instructions: 'Aynı oturumda ikisi arka arkaya: önce konuyu çalış, sonra kapat ve kendi cümlelerinle yaz.',
};

export const STUDY_STYLE: Record<StudyStyle, StudyStyleDef> = {
  standard: {
    name: 'Çalış ve soru çöz',
    summary: 'Konuyu çalış, sonra 10 soru çöz. İlk tekrar 3 gün sonra, 5 soruyla.',
    suits: 'Çoğu derse uyar.',
    guide:
      'each topic is studied (concept_note), then 10 questions are solved (quiz). Finished when both are done; the first ' +
      'review comes after 3 days and is 5 questions. A concept page and a Feynman page are NOT part of it: call the first ' +
      'step "konuyu çalış", and plan or suggest a feynman step only when they ask for one.',
    loop: ['concept_note', 'quiz'],
    finishing: [['concept_note', 'feynman'], ['quiz']],
    before: {
      concept_note: [],
      feynman: [],
      quiz: ['concept_note'],
      advanced_problems: ['concept_note', 'quiz'],
    },
    steps: {
      concept_note: {
        label: 'konu çalışması',
        short: 'çalışma',
        tag: 'Çalışma',
        title: (topic) => `${topic} — konuyu çalış`,
        instructions: 'Ders notundan ya da kitaptan çalış; tanımları ve formülleri kısaca not al, anlamadığın yeri işaretle.',
        sprint: 'Sınavda lazım olacak tanımları ve formülleri çalış, kısa bir özet çıkar.',
        minutes: 40,
        sprintMinutes: 35,
        targetCount: null,
      },
      feynman: OWN_WORDS,
      quiz: TEN_QUESTIONS,
      advanced_problems: HARD_QUESTIONS,
    },
    sameSitting: [],
    sitting: PLAIN_SITTING,
    firstReview: { days: 3, repetitions: 1 },
    review: FIVE_QUESTIONS,
    credit: [
      { steps: ['concept_note', 'feynman'], points: 35 },
      { steps: ['quiz'], points: 40 },
    ],
  },

  // The loop the app began with, word for word: every account from before the
  // choice stays on it.
  feynman: {
    name: 'Anlatarak öğren',
    summary: 'Konsept sayfası, boş kâğıda anlatım (Feynman) ve 10 soruluk sınav. İlk tekrar 6 gün sonra, 5 soruyla.',
    suits: 'Konuyu derinlemesine öğrenmek isteyene uyar.',
    guide: null,
    loop: ['concept_note', 'feynman', 'quiz'],
    // The concept page leads up to the two recalls; it does not hold the topic back.
    finishing: [['feynman'], ['quiz']],
    before: {
      concept_note: [],
      feynman: ['concept_note'],
      quiz: ['concept_note', 'feynman'],
      advanced_problems: ['concept_note', 'feynman', 'quiz'],
    },
    steps: {
      concept_note: {
        label: 'konsept sayfası',
        short: 'konsept',
        tag: 'Concepts',
        title: (topic) => `${topic} — konsept sayfasına ekle`,
        instructions: 'Konuyu ünitenin konsept sayfasına ekle: tanımlar, bağlantı okları, nereye bağlandığı ve bir örnek.',
        sprint: 'Sınavda lazım olacak tanımları ve formülleri tek sayfaya topla.',
        minutes: 30,
        sprintMinutes: 25,
        targetCount: null,
      },
      feynman: {
        label: 'Feynman sayfası',
        short: 'feynman',
        tag: 'Feynman',
        title: (topic) => `${topic} — Feynman sayfası yaz`,
        instructions: 'Boş kâğıda sıfırdan anlat; anlatamadığın adım, dönüp çalışman gereken yerdir.',
        sprint: 'Boş kâğıda, kaynağa bakmadan baştan anlat. Takıldığın yeri not et.',
        minutes: 25,
        sprintMinutes: 25,
        targetCount: null,
      },
      quiz: {
        label: '10 soruluk sınav',
        short: 'sınav',
        tag: 'Sınav',
        title: (topic) => `${topic} — 10 soruluk sınavı çöz`,
        instructions: 'Otomasyonla ürettiğin 10 soruluk sınavı çöz; her yanlışta eksik kavramı not al.',
        sprint: 'Kendi otomasyonundan 10 soru çöz, yanlışlarını işaretle.',
        minutes: 25,
        sprintMinutes: 30,
        targetCount: 10,
      },
      advanced_problems: {
        ...HARD_QUESTIONS,
        tag: 'Sınav · ileri seviye',
        instructions: 'Elindeki zor sorulardan çöz; çözemediklerini Feynman sayfandaki boşluklarla eşleştir.',
      },
    },
    sameSitting: ['concept_note', 'feynman'],
    sitting: {
      title: (topic) => `${topic} — öğrenme görevi`,
      instructions: 'Konsept sayfası ve Feynman anlatımı aynı oturum: önce sayfaya ekle, sonra kapat ve boş kâğıda anlat.',
    },
    // The loop holds two recalls — the Feynman page and the quiz — so it counts as SM-2's first two repetitions.
    firstReview: { days: 6, repetitions: 2 },
    review: FIVE_QUESTIONS,
    credit: [
      { steps: ['concept_note'], points: 20 },
      { steps: ['quiz'], points: 25 },
      { steps: ['feynman'], points: 30 },
    ],
  },

  simple: {
    name: 'Tek oturum',
    summary: 'Konuyu çalış, sonunda aklında kalanı yaz. İlk tekrar 2 gün sonra; tekrarda da aklında kalanı yazarsın.',
    suits: 'Sözel derslere ve vakti az olana uyar.',
    guide:
      'each topic is ONE sitting (concept_note): they study it and write what they remember at the end. Finished after ' +
      'that; the first review comes after 2 days and is writing what they remember, not questions. A quiz, a concept page ' +
      'and a Feynman page are NOT part of it: plan or suggest a quiz or feynman step only when they ask for one.',
    loop: ['concept_note'],
    finishing: [['concept_note', 'feynman', 'quiz']],
    before: {
      concept_note: [],
      feynman: [],
      quiz: [],
      advanced_problems: ['concept_note'],
    },
    steps: {
      concept_note: {
        label: 'çalışma oturumu',
        short: 'çalışma',
        tag: 'Çalışma',
        title: (topic) => `${topic} — çalış, aklında kalanı yaz`,
        instructions:
          'Konuyu çalış. Bitince kapat ve aklında kalanı yarım sayfaya yaz; hatırlayamadığın yere dönüp bak.',
        sprint: 'Sınavda lazım olacak yerleri çalış, sonra kapat ve aklında kalanı yaz.',
        minutes: 45,
        sprintMinutes: 40,
        targetCount: null,
      },
      feynman: OWN_WORDS,
      quiz: TEN_QUESTIONS,
      advanced_problems: HARD_QUESTIONS,
    },
    sameSitting: [],
    sitting: PLAIN_SITTING,
    firstReview: { days: 2, repetitions: 1 },
    review: {
      questions: null,
      minutes: 10,
      title: (topic) => `Tekrar: ${topic} — aklında kalanı yaz`,
      instructions:
        'Notlara bakmadan konudan aklında kalanı yaz, sonra notunla karşılaştır. ' +
        'Eksik kalanı "Takıldığın yerler"e yaz.',
    },
    credit: [{ steps: ['concept_note', 'feynman', 'quiz'], points: 75 }],
  },
};

/** The styles a topic may be finished by: the student's own, and the one it was finished under before a change. */
export const stylesJudging = (studyStyle: StudyStyle, loopStyle?: string | null): readonly StudyStyle[] =>
  isStudyStyle(loopStyle) && loopStyle !== studyStyle ? [studyStyle, loopStyle] : [studyStyle];

/** How much of an exam's risk the finished steps take away: 75 for a whole loop. */
export function creditOf(done: Iterable<StudyStep>, studyStyle: StudyStyle, loopStyle?: string | null): number {
  const steps = new Set(done);
  return Math.max(
    ...stylesJudging(studyStyle, loopStyle).map((style) =>
      STUDY_STYLE[style].credit.reduce(
        (sum, part) => sum + (part.steps.some((step) => steps.has(step)) ? part.points : 0),
        0,
      ),
    ),
  );
}

/** The steps that do this step's job in a style: itself, or any step of its finishing group. */
export const doneBy = (style: StudyStyle, step: StudyStep): readonly StudyStep[] =>
  STUDY_STYLE[style].finishing.find((group) => group.includes(step)) ?? [step];

/** Is a loop step's job done, by the step itself or by one that stands in for it? */
export function isStepCovered(style: StudyStyle, step: StudyStep, done: Iterable<StudyStep>): boolean {
  const steps = new Set(done);
  return doneBy(style, step).some((candidate) => steps.has(candidate));
}

/**
 * Is there nothing left to do for this step? Done itself, or — for a step of
 * the student's own loop — done by one that stands in for it: whoever explained
 * a topic before moving to `standard` has studied it. A step outside the loop
 * (an explanation asked for by name) only counts for itself.
 */
export const isStepDone = (style: StudyStyle, step: StudyStep, done: ReadonlySet<StudyStep>): boolean =>
  done.has(step) || (STUDY_STYLE[style].loop.includes(step) && isStepCovered(style, step, done));
