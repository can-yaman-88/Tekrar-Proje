// Kokpit and Yarış Mühendisi: the rules on both sides of a study session.
//
// Before the clock starts, the student sees what the topic cost them last time
// (Kokpit). After it stops, if the session clearly overran its estimate or the
// work was left half done, they are asked — before anyone guesses for them —
// what slowed them down (Yarış Mühendisi). The rules here decide when, what is
// asked when no model can be reached, and what of the answer goes into the
// mistake book. The app and the Edge Function read the same rules.
import type { IsoDate, TaskSource, TaskType } from '../contracts/enums.contract.ts';
import { type DebriefCause, type DebriefTrigger, SESSION_CAUSES } from '../contracts/session-coach.contract.ts';
import { ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from './study-style.ts';
import { addDays } from './dates.ts';
import { isVagueMistakeText } from './mistake-quality.ts';

/** "Anlamlı ölçüde aştı": at least a quarter over the estimate … */
export const OVERRUN_RATIO = 1.25;
/** … and at least this many minutes over, so a 12-minute step that took 16 is not news. */
export const OVERRUN_MIN_EXTRA_MINUTES = 10;
/** A stretch shorter than this was a false start, not a session worth asking about. */
export const MIN_DEBRIEF_MINUTES = 5;
/** "Geçen sefer takıldığın yerler" on the briefing. */
export const MAX_BRIEFING_MISTAKES = 3;
/** A topic keeps at most this many open entries: a fourth is read less than the three before it. */
export const MAX_OPEN_MISTAKES_PER_TOPIC = 3;
/** Until this hour a session still belongs to the evening before — the check-in's own boundary. */
export const STUDY_DAY_ROLLOVER_HOUR = 4;

/** True when `actual` minutes clearly passed an estimate of `estimate`. */
export function isOverrun(estimate: number | null | undefined, actual: number): boolean {
  if (!estimate || estimate <= 0) return false;
  return actual >= estimate * OVERRUN_RATIO && actual - estimate >= OVERRUN_MIN_EXTRA_MINUTES;
}

export interface StopFacts {
  /** The task's (or step's) estimate; null when it has none. */
  estimate: number | null;
  /** Minutes measured on it before this session. */
  before: number;
  /** Minutes this session measured. */
  session: number;
  /** The task or step is marked done. */
  done: boolean;
}

/**
 * Whether stopping the clock opens the debrief, and why.
 *
 * Overrun counts when this session is the one that crossed the line: a task
 * already over its estimate does not ask again at every stop. Unfinished
 * counts for any real session on work that is still open.
 */
export function debriefTrigger(facts: StopFacts): DebriefTrigger | null {
  const session = Math.max(0, Math.round(facts.session));
  const before = Math.max(0, Math.round(facts.before));
  const overrun = session > 0 && !isOverrun(facts.estimate, before) && isOverrun(facts.estimate, before + session);
  const unfinished = !facts.done && session >= MIN_DEBRIEF_MINUTES;
  if (overrun && unfinished) return 'both';
  if (overrun) return 'overrun';
  if (unfinished) return 'unfinished';
  return null;
}

/** The step of the study loop a task is, as the coach talks about it. */
export type CoachStep = 'concepts' | 'feynman' | 'quiz' | 'advanced' | 'homework' | 'review' | 'mixed';

/** The step's word on the clock and the debrief, in the student's own study style. */
export function coachStepLabel(step: CoachStep, style: StudyStyle = ORIGINAL_STYLE): string {
  const { steps } = STUDY_STYLE[style];
  switch (step) {
    case 'concepts':
      return steps.concept_note.tag;
    case 'feynman':
      return steps.feynman.tag;
    case 'quiz':
      return steps.quiz.tag;
    case 'advanced':
      return steps.advanced_problems.tag;
    case 'homework':
      return 'Ödev';
    case 'review':
      return 'Tekrar';
    case 'mixed':
      return 'Karışık set';
  }
}

/** What each step asks of the student, for the model to know what "slow" can mean there. */
const COACH_STEP_WORK: Record<CoachStep, string> = {
  concepts: 'writing the topic\'s concept page: definitions, formulas and where they come from, in their own words',
  feynman: 'explaining the topic on a blank page from memory, as if teaching it, every step with its reason',
  quiz: 'about ten timed questions on the topic',
  advanced: 'harder, multi-step problems on the topic',
  homework: 'the teacher\'s homework problems, due on a date',
  review: 'a spaced review: a few questions to see what came back',
  mixed: 'a pre-exam mixed set across several topics',
};

/** What studying a topic is in the styles that ask for no concept page. */
const STUDY_WORK: Partial<Record<StudyStyle, string>> = {
  standard: 'studying the topic from its book or lecture notes, writing down the definitions and formulas',
  simple: 'studying the topic in one sitting, then writing down what they remember without looking',
};

/** A review without questions: what came back, on paper. */
const WRITTEN_REVIEW = {
  work: 'a spaced review: writing down from memory what they remember of the topic, then checking it against their notes; no questions',
  question: 'bir tanımın ya da bağlantının geri gelmemesi miydi, yoksa hatırladığını cümleye dökmek mi',
};
const writesReviews = (step: CoachStep, style: StudyStyle): boolean => step === 'review' && STUDY_STYLE[style].review.questions === null;

export function coachStepWork(step: CoachStep, style: StudyStyle = ORIGINAL_STYLE): string {
  if (writesReviews(step, style)) return WRITTEN_REVIEW.work;
  return (step === 'concepts' ? STUDY_WORK[style] : undefined) ?? COACH_STEP_WORK[step];
}

const HOMEWORK_SOURCES: readonly TaskSource[] = ['homework', 'ai_attachment'];

export function coachStepOf(type: TaskType, source: TaskSource): CoachStep {
  if (HOMEWORK_SOURCES.includes(source)) return 'homework';
  if (type === 'spaced_review' || source === 'spaced_repetition') return 'review';
  switch (type) {
    case 'mock_exam':
      return 'mixed';
    case 'advanced_problems':
      return 'advanced';
    case 'quiz':
    case 'problem_set':
      return 'quiz';
    case 'feynman':
    case 'derivation':
      return 'feynman';
    default:
      return 'concepts';
  }
}

/** The chips each step offers, most likely first; the two session causes always close the row. */
const DEFAULT_CHIPS: Record<CoachStep, readonly DebriefCause[]> = {
  concepts: ['concept', 'prerequisite', 'procedure', 'distraction', 'estimate'],
  feynman: ['concept', 'procedure', 'prerequisite', 'distraction', 'estimate'],
  quiz: ['procedure', 'concept', 'careless', 'unfamiliar', 'distraction', 'estimate'],
  advanced: ['unfamiliar', 'procedure', 'concept', 'careless', 'distraction', 'estimate'],
  homework: ['unfamiliar', 'procedure', 'prerequisite', 'careless', 'distraction', 'estimate'],
  review: ['concept', 'procedure', 'careless', 'distraction', 'estimate'],
  mixed: ['unfamiliar', 'procedure', 'concept', 'careless', 'distraction', 'estimate'],
};
const MAX_CHIPS = 6;

/**
 * The chips to show: the model's picks first (topic causes only — it does not
 * get to suggest that the student was distracted), then the step's defaults.
 */
export function chipsFor(step: CoachStep, picked: readonly DebriefCause[] = []): DebriefCause[] {
  const topicPicks = picked.filter((cause) => !SESSION_CAUSES.includes(cause));
  const ordered = [...new Set([...topicPicks, ...DEFAULT_CHIPS[step].filter((cause) => !SESSION_CAUSES.includes(cause))])];
  return [...ordered.slice(0, MAX_CHIPS - SESSION_CAUSES.length), ...SESSION_CAUSES];
}

const QUESTION_BODY: Record<CoachStep, string> = {
  concepts: 'tanımları kendi cümlenle kurmak mıydı, yoksa formüllerin nereden geldiğini çözmek mi',
  feynman: 'bir adımı nedeniyle açıklayamamak mıydı, yoksa formülü hatırlayamamak mı',
  quiz: 'işlem/formül adımı mıydı, yoksa sorunun hangi yöntemi istediğini görmek mi',
  advanced: 'kurulumu, yani hangi denklemi yazacağını seçmek miydi, yoksa kurduktan sonraki işlem mi',
  homework: 'soruyu anlamak mıydı, gereken yöntemi bulmak mı, yoksa uzun işlem mi',
  review: 'bir tanımın ya da formülün geri gelmemesi miydi, yoksa onu soruya uygulamak mı',
  mixed: 'konuyu tanımak mıydı, yoksa tanıdıktan sonra çözümü yürütmek mi',
};

/**
 * The question asked when no model answers: one sentence, the step's usual
 * suspects as a choice, and the student names it. Never a diagnosis.
 */
export function templateQuestion(step: CoachStep, trigger: DebriefTrigger, style: StudyStyle = ORIGINAL_STYLE): string {
  const lead =
    trigger === 'unfinished'
      ? 'Bıraktığın yerde seni durduran şey'
      : trigger === 'both'
        ? 'Hem süreyi aştın hem iş yarım kaldı; seni en çok yavaşlatan şey'
        : 'Seni yavaşlatan şey';
  const body = writesReviews(step, style) ? WRITTEN_REVIEW.question : QUESTION_BODY[step];
  return `${lead} ${body}? Sıcağı sıcağına bir cümleyle not düş:`;
}

/** "Tahmin 30 dk, gerçek 52 dk." — the debrief's first line; the estimate is left out when there is none. */
export function stopHeadline(estimate: number | null, actual: number): string {
  return estimate && estimate > 0 ? `Tahmin ${estimate} dk, gerçek ${actual} dk.` : `Bu oturum ${actual} dk sürdü.`;
}

export type BookDecision = 'book' | 'no_sentence' | 'session_cause' | 'vague';

/**
 * Whether a note's sentence goes into the mistake book. The book keeps
 * concrete mistakes about the topic: a session cause (distracted, the
 * estimate was low) and a sentence that only says something was hard stay
 * notes — they are still read at the evening check-in.
 */
export function bookDecision(cause: DebriefCause | null, body: string | null): BookDecision {
  const text = (body ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 2) return 'no_sentence';
  if (cause !== null && SESSION_CAUSES.includes(cause)) return 'session_cause';
  return isVagueMistakeText(text) ? 'vague' : 'book';
}

/** The study day a moment belongs to, from its local date and hour: before 04:00 it is still yesterday. */
export function studyDayOf(localDate: IsoDate, localHour: number): IsoDate {
  return localHour < STUDY_DAY_ROLLOVER_HOUR ? addDays(localDate, -1) : localDate;
}

export interface ReviewSignal {
  quality: number;
  confidence: number | null;
  correct: number | null;
  attempted: number | null;
}

/** A review that went badly: a low grade, low confidence, or under 60 % right. */
export function isWeakReview(review: ReviewSignal): boolean {
  if (review.quality <= 2) return true;
  if (review.confidence !== null && review.confidence <= 2) return true;
  return review.attempted !== null && review.attempted > 0 && (review.correct ?? 0) / review.attempted < 0.6;
}

/** Closed work on a topic's tasks: its estimate and everything measured on it. */
export interface MeasuredTask {
  estimate: number | null;
  minutes: number;
}

export const countOverruns = (tasks: readonly MeasuredTask[]): number =>
  tasks.filter((task) => isOverrun(task.estimate, task.minutes)).length;

export interface CoachHistory {
  openMistakes: number;
  weakReviews: number;
  overruns: number;
  notes: number;
}

/** A briefing note is worth a model call only when the topic has something to learn from. */
export const hasCoachHistory = (history: CoachHistory): boolean =>
  history.openMistakes > 0 || history.weakReviews > 0 || history.overruns > 0 || history.notes > 0;
