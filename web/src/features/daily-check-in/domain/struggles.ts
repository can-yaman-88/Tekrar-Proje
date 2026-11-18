import type { DailyCheckinResponse } from '@contracts/daily-checkin.contract';

export type CheckinStruggle = NonNullable<DailyCheckinResponse['struggles']>[number];

/** The ones still open first: a difficulty already sorted out needs nothing from the student. */
export function sortStruggles(struggles: readonly CheckinStruggle[]): CheckinStruggle[] {
  return [...struggles].sort((a, b) => Number(a.resolved) - Number(b.resolved) || Number(a.inMistakeBook) - Number(b.inMistakeBook));
}

/**
 * "Nerede takıldığımı bul": what the assistant is asked for a vague
 * difficulty. A short diagnostic quiz, each question on another step of the
 * topic — its wrong answers are the concrete mistakes "integralde zorlandım"
 * never named. The topic is K1, the chip the question carries.
 */
export function diagnosisPrompt(struggle: Pick<CheckinStruggle, 'label' | 'detail' | 'topicTitle'>): string {
  const said = struggle.detail ?? struggle.label;
  const about = struggle.label && struggle.label !== struggle.topicTitle ? ` (${struggle.label})` : '';
  return (
    `K1 konusunda${about} zorlandım: "${said}". Nerede takıldığımı bulmak için 5 soruluk kısa bir teşhis sınavı hazırla; ` +
    'her soru konunun farklı bir adımını yoklasın (yöntemi seçmek, kurmak, işlemi yürütmek, sınırlar ve birimler). ' +
    'Bitirince yanlışlarımı hata defterine yazacağım.'
  );
}
