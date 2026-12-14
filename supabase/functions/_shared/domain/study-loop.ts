// When a topic's work counts as done, decided once.
//
// The weekly planner, the exam sprint, the progress screen and the daily
// review job each used to answer "is this topic finished?" their own way —
// four task types here, three steps there — so a topic finished with older
// kinds of tasks looked untouched to some of them and was planned all over
// again. Everything that asks now asks this file. The review job in SQL
// (create_due_review_tasks) mirrors the same type lists.
//
// A topic's life has two phases:
//   1. the loop: concept page → Feynman page → 10-question quiz (→ the harder
//      set, when the student has one);
//   2. reviews: once the loop is finished, one kind of task only — five
//      questions on the topic, on the day the schedule says.
import type { IsoDate, StudyStep, TaskSource, TaskType } from '../contracts/enums.contract.ts';

/**
 * The loop is finished once both of its recalls are done: the Feynman page
 * and the quiz. The concept page leads up to them and the harder set is extra;
 * neither holds the topic back from its reviews.
 */
export const FINISHING_STEPS: readonly StudyStep[] = ['feynman', 'quiz'];

/**
 * The loop steps a task TYPE stands for. Each step counts for itself, and
 * the learning container for its two halves. The kinds from before the loop
 * had names (still used by check-in reschedules) count for the step they did
 * the job of: a stand-alone problem set stands in for the quiz.
 *
 * A review or a drill (spaced_review) and a mixed set count for no step: they
 * come after the loop, they do not make one.
 *
 * Read a task row with loopStepsOf(), never with this alone: the type does not
 * know that a problem set is a mixed set's part or a homework.
 */
export function stepsDoneBy(type: TaskType): readonly StudyStep[] {
  switch (type) {
    case 'concept_note':
    case 'concept_review':
      return ['concept_note'];
    case 'feynman':
    case 'derivation':
      return ['feynman'];
    case 'quiz':
    case 'problem_set':
      return ['quiz'];
    case 'advanced_problems':
      return ['advanced_problems'];
    case 'learning':
      return ['concept_note', 'feynman'];
    case 'spaced_review':
    case 'mock_exam':
      return [];
  }
}

export const isLoopFinished = (completed: Iterable<StudyStep>): boolean => {
  const done = new Set(completed);
  return FINISHING_STEPS.every((step) => done.has(step));
};

/** What a task row tells about which loop step it does the job of. */
export interface LoopTaskFacts {
  type: TaskType;
  /** tasks.source: homework comes from the school, not from the loop. */
  source?: TaskSource | string | null;
  /** tasks.parent_task_id: a problem set under a parent is one part of a bigger set. */
  parentTaskId?: string | null;
  /** tasks.is_extra: extra work never makes or opens a loop step. */
  isExtra?: boolean | null;
}

/**
 * The loop steps a task does the job of — the one rule every reader uses, and
 * the one public.task_loop_steps() mirrors in SQL. Open tasks are read with it
 * as "waiting for this step", finished ones as "this step is done".
 *
 * Three kinds of work never stand in for a loop step, whatever their type:
 * - extra work (is_extra), added on top of a finished loop or as custom work;
 * - homework (source homework): the school's assignment, not the topic's quiz;
 * - a problem set under a parent: one topic's two questions in a mixed set, or
 *   one part of a bigger assignment — never the topic's own 10-question quiz.
 */
export function loopStepsOf(task: LoopTaskFacts): readonly StudyStep[] {
  if (task.isExtra) return [];
  if (task.source === 'homework') return [];
  if (task.type === 'problem_set' && task.parentTaskId) return [];
  return stepsDoneBy(task.type);
}

const VALID_STEPS: ReadonlySet<string> = new Set<StudyStep>([
  'concept_note',
  'feynman',
  'quiz',
  'advanced_problems',
]);

const validSteps = (steps: readonly string[] | null | undefined): StudyStep[] =>
  (steps ?? []).filter((step): step is StudyStep => VALID_STEPS.has(step));

/**
 * The steps that are really done: those finished on a counting task, and those
 * kept from a finished task the student removed (topics.loop_preserved_steps —
 * "done, the task is just gone"). A step skipped with taskRemovals(keepLoop:
 * true) is NOT in here: deleting work never does it. Every judgment reads this
 * set — the loop's end, reviews, progress, exam pace and addWork's "already
 * done".
 */
export function effectiveLoopSteps(
  completed: Iterable<StudyStep>,
  preserved?: readonly string[] | null,
): Set<StudyStep> {
  const out = new Set<StudyStep>(completed);
  for (const step of validSteps(preserved)) out.add(step);
  return out;
}

/**
 * The steps the student removed without doing (topics.loop_skipped_steps),
 * less any done since. Planners do not bring them back on their own — that is
 * what keepLoop asked for — but they are open: the topic is not finished by
 * them, and addWork may add them again as ordinary loop work.
 */
export function skippedLoopSteps(
  skipped: readonly string[] | null | undefined,
  done: Iterable<StudyStep>,
): StudyStep[] {
  const isDone = new Set(done);
  return [...new Set(validSteps(skipped))].filter((step) => !isDone.has(step));
}

/** Where one topic's loop stands: steps done, and steps skipped but not done. */
export function loopStepState(
  completed: Iterable<StudyStep>,
  preserved?: readonly string[] | null,
  skipped?: readonly string[] | null,
): { done: StudyStep[]; skipped: StudyStep[] } {
  const done = effectiveLoopSteps(completed, preserved);
  return { done: [...done], skipped: skippedLoopSteps(skipped, done) };
}

/**
 * The steps an automatic planner treats as settled: done, or skipped by the
 * student. Only "what to schedule next" reads this — never "is it finished".
 */
export const settledLoopSteps = (state: { done: readonly StudyStep[]; skipped?: readonly StudyStep[] }): StudyStep[] => [
  ...new Set([...state.done, ...(state.skipped ?? [])]),
];

/**
 * The day the loop was first finished: the later of the days each finishing
 * step was first done. Later reviews never move it — they are not the loop.
 * null while a finishing step is still missing.
 */
export function loopFinishedOn(firstDoneOn: ReadonlyMap<StudyStep, IsoDate>): IsoDate | null {
  let latest: IsoDate | null = null;
  for (const step of FINISHING_STEPS) {
    const day = firstDoneOn.get(step);
    if (day === undefined) return null;
    if (latest === null || day > latest) latest = day;
  }
  return latest;
}

/** The one kind of review task: a short set of questions on the topic. */
export const REVIEW_TASK = {
  type: 'spaced_review',
  questions: 5,
  minutes: 15,
} as const satisfies { type: TaskType; questions: number; minutes: number };

export function reviewCopy(topicTitle: string): { title: string; instructions: string } {
  return {
    title: `Tekrar: ${topicTitle} — ${REVIEW_TASK.questions} soru`,
    instructions:
      `Konudan ${REVIEW_TASK.questions} soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. ` +
      'Takıldığın soruyu "Takıldığın yerler"e yaz.',
  };
}

/**
 * The one name each loop step goes by, whoever made the task — the weekly
 * plan, the exam sprint, the review job. The tidy migration
 * (public.tidy_generated_tasks) gives old tasks the same names.
 */
export function loopStepTitle(step: StudyStep, topicTitle: string, options: { teacherMaterial?: boolean } = {}): string {
  switch (step) {
    case 'concept_note':
      return `${topicTitle} — konsept sayfasına ekle`;
    case 'feynman':
      return `${topicTitle} — Feynman sayfası yaz`;
    case 'quiz':
      return options.teacherMaterial ? `${topicTitle} — hocanın sorularını çöz` : `${topicTitle} — 10 soruluk sınavı çöz`;
    case 'advanced_problems':
      return `${topicTitle} — ileri seviye problemler`;
  }
}

/** The card that holds one topic's concept page and Feynman page. */
export const learningTitle = (topicTitle: string): string => `${topicTitle} — öğrenme görevi`;
