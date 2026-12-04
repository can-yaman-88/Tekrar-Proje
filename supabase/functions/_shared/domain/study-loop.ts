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
import type { IsoDate, StudyStep, TaskType } from '../contracts/enums.contract.ts';

/**
 * The loop is finished once both of its recalls are done: the Feynman page
 * and the quiz. The concept page leads up to them and the harder set is extra;
 * neither holds the topic back from its reviews.
 */
export const FINISHING_STEPS: readonly StudyStep[] = ['feynman', 'quiz'];

/**
 * The loop steps a FINISHED task counts for. Each step counts for itself, and
 * the learning container for its two halves. The kinds from before the loop
 * had names (still used by check-in reschedules) count for the step they did
 * the job of: homework and problem sets stand in for the quiz.
 *
 * A review or a drill (spaced_review) and a mixed set count for no step: they
 * come after the loop, they do not make one.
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

const VALID_STEPS: ReadonlySet<string> = new Set<StudyStep>([
  'concept_note',
  'feynman',
  'quiz',
  'advanced_problems',
]);

/**
 * Combines loop steps completed on non-extra tasks with steps preserved or
 * intentionally skipped via `taskRemovals(keepLoop: true)` (2.6).
 */
export function effectiveLoopSteps(
  completed: Iterable<StudyStep>,
  preserved?: readonly string[] | null,
  skipped?: readonly string[] | null,
): Set<StudyStep> {
  const out = new Set<StudyStep>(completed);
  for (const step of preserved ?? []) {
    if (VALID_STEPS.has(step)) out.add(step as StudyStep);
  }
  for (const step of skipped ?? []) {
    if (VALID_STEPS.has(step)) out.add(step as StudyStep);
  }
  return out;
}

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
