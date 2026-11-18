// What one step of the study loop costs and how it is written, wherever a
// task for it is made: the weekly planner and a "/" command in the check-in
// name and size the same step the same way.
import type { StudyStep, TaskType } from '../contracts/enums.contract.ts';
import { loopStepTitle, REVIEW_TASK, reviewCopy } from './study-loop.ts';

export interface StepEffort {
  minutes: number;
  targetCount: number | null;
}

const FIRST_CYCLE_EFFORT: Record<StudyStep, StepEffort> = {
  concept_note: { minutes: 30, targetCount: null },
  quiz: { minutes: 25, targetCount: 10 },
  feynman: { minutes: 25, targetCount: null },
  advanced_problems: { minutes: 45, targetCount: 5 },
};

const REVIEW_EFFORT: StepEffort = { minutes: REVIEW_TASK.minutes, targetCount: REVIEW_TASK.questions };

export const effortOf = (step: StudyStep, isReview: boolean): StepEffort =>
  isReview ? REVIEW_EFFORT : FIRST_CYCLE_EFFORT[step];

/** Loop steps are task types one-to-one; a review is always the one review type. */
export const taskTypeOf = (step: StudyStep, isReview = false): TaskType => (isReview ? REVIEW_TASK.type : step);

export function stepCopy(
  step: StudyStep,
  topicTitle: string,
  options: { isReview: boolean; useTeacherMaterial: boolean },
): { title: string; instructions: string } {
  if (options.isReview) return reviewCopy(topicTitle);

  const title = loopStepTitle(step, topicTitle, { teacherMaterial: options.useTeacherMaterial });
  switch (step) {
    case 'concept_note':
      return {
        title,
        instructions:
          'Konuyu ünitenin konsept sayfasına ekle: tanımlar, bağlantı okları, nereye bağlandığı ve bir örnek.',
      };
    case 'quiz':
      return {
        title,
        instructions: options.useTeacherMaterial
          ? 'Hocanın yüklediği soruları/ödevi bitir; otomasyon sınavına bundan sonra geç.'
          : 'Otomasyonla ürettiğin 10 soruluk sınavı çöz; her yanlışta eksik kavramı not al.',
      };
    case 'feynman':
      return {
        title,
        instructions: 'Boş kâğıda sıfırdan anlat; anlatamadığın adım, dönüp çalışman gereken yerdir.',
      };
    case 'advanced_problems':
      return {
        title,
        instructions: 'Elindeki zor sorulardan çöz; çözemediklerini Feynman sayfandaki boşluklarla eşleştir.',
      };
  }
}
