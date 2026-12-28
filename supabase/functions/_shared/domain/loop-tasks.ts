// What one step of the study loop costs and how it is written, wherever a
// task for it is made: the weekly planner and a "/" command in the check-in
// name and size the same step the same way, in the student's own study style.
import type { StudyStep, TaskType } from '../contracts/enums.contract.ts';
import { loopStepTitle, REVIEW_TASK_TYPE, reviewCopy } from './study-loop.ts';
import { ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from './study-style.ts';

export interface StepEffort {
  minutes: number;
  targetCount: number | null;
}

export function effortOf(step: StudyStep, isReview: boolean, style: StudyStyle = ORIGINAL_STYLE): StepEffort {
  const { review, steps } = STUDY_STYLE[style];
  return isReview
    ? { minutes: review.minutes, targetCount: review.questions }
    : { minutes: steps[step].minutes, targetCount: steps[step].targetCount };
}

/** Loop steps are task types one-to-one; a review is always the one review type. */
export const taskTypeOf = (step: StudyStep, isReview = false): TaskType => (isReview ? REVIEW_TASK_TYPE : step);

/** What to do with the teacher's own questions, in place of the quiz. */
const TEACHER_QUIZ: Record<StudyStyle, string> = {
  standard: 'Hocanın yüklediği soruları ya da ödevi bitir; yanlış yaptığın sorunun yanına nedenini yaz.',
  feynman: 'Hocanın yüklediği soruları/ödevi bitir; otomasyon sınavına bundan sonra geç.',
  simple: 'Hocanın yüklediği soruları ya da ödevi bitir; yanlış yaptığın sorunun yanına nedenini yaz.',
};

export function stepCopy(
  step: StudyStep,
  topicTitle: string,
  options: { isReview: boolean; useTeacherMaterial: boolean; style?: StudyStyle },
): { title: string; instructions: string } {
  const style = options.style ?? ORIGINAL_STYLE;
  if (options.isReview) return reviewCopy(topicTitle, style);
  const teacherMaterial = step === 'quiz' && options.useTeacherMaterial;
  return {
    title: loopStepTitle(step, topicTitle, { teacherMaterial, style }),
    instructions: teacherMaterial ? TEACHER_QUIZ[style] : STUDY_STYLE[style].steps[step].instructions,
  };
}
