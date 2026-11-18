export type ExamOutcome = 1 | 2 | 3 | 4 | 5;

export const EXAM_OUTCOME_LABEL: Record<ExamOutcome, string> = {
  1: 'Kötü geçti',
  2: 'Beklediğimden kötü',
  3: 'İdare eder',
  4: 'İyi geçti',
  5: 'Çok iyi geçti',
};
