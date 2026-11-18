// The student's study loop, as data.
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
// Tekrar (spaced repetition) döngü bittikten sonra başlar ve tek tür görevdir:
// konudan 5 soru. Feynman sayfası ve 10 soruluk sınav yalnızca döngünün içindedir.
import type { StudyStep } from '../_shared/contracts/enums.contract.ts';

export const FIRST_CYCLE: readonly StudyStep[] = ['concept_note', 'feynman', 'quiz', 'advanced_problems'];
/**
 * A review is one task. Inside the planner it rides on the quiz step — it is
 * question solving, and it keeps the quiz's place in the order — but it is
 * written as a five-question spaced_review task (see taskTypeOf, effortOf).
 */
export const REVIEW_CYCLE: readonly StudyStep[] = ['quiz'];

/** Steps the student does back to back, so they belong on the same day. */
export const SAME_DAY_PAIR: readonly StudyStep[] = ['concept_note', 'feynman'];

/** Steps that may share the pair's day but never come before it. */
export const SAME_DAY_OR_LATER_STEPS: readonly StudyStep[] = ['quiz'];

/** A step never gets scheduled before the ones before it are done. */
export const stepOrder = (step: StudyStep): number => FIRST_CYCLE.indexOf(step);

export { effortOf, type StepEffort, stepCopy, taskTypeOf } from '../_shared/domain/loop-tasks.ts';
