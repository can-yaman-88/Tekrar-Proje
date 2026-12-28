// The student's study loop, as the weekly planner walks it.
//
// Which steps, in which order, is the student's own study style
// (_shared/domain/study-style.ts). In the one the app began with:
//
//   1. concept_note       konu işlendikten sonra ünitenin konsept sayfasına ekle
//   2. feynman            boş kâğıda, sıfırdan anlatır gibi yaz
//   3. quiz               10 soruluk otomasyon sınavı (hocanın materyali varsa o öncelikli)
//   4. advanced_problems  yalnızca öğrenci elinde zor soru olduğunu söylediyse
//
// Adım 1 ve 2 aynı gün, arka arkaya yapılır — öğrencinin fiilen çalıştığı biçim
// bu. Sınav Feynman sayfasından önce olmaz: aynı gün ya da sonraki bir gün.
// (Eskiden her zaman ertesi güne itiliyordu; öğrenci sınavı çoğu zaman sayfanın
// hemen ardından çözüyor, ve kural haftayı gereksiz yere dolduruyordu.)
//
// Tekrar (spaced repetition) döngü bittikten sonra başlar ve tek tür görevdir.
import type { StudyStep } from '../_shared/contracts/enums.contract.ts';
import { STUDY_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';

/** The steps in order; the harder set closes every style, for a student who has one. */
export const firstCycleOf = (style: StudyStyle): readonly StudyStep[] => [...STUDY_STYLE[style].loop, 'advanced_problems'];
/**
 * A review is one task. Inside the planner it rides on the quiz step — it
 * keeps the quiz's place in the order — but it is written as a spaced_review
 * task in the style's own words (see taskTypeOf, effortOf).
 */
export const REVIEW_CYCLE: readonly StudyStep[] = ['quiz'];

/** Steps that may share the day of the step before them but never come before it. */
export const SAME_DAY_OR_LATER_STEPS: readonly StudyStep[] = ['quiz'];

export { effortOf, type StepEffort, stepCopy, taskTypeOf } from '../_shared/domain/loop-tasks.ts';
