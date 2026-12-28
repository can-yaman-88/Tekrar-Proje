import { sanitiseForPrompt } from '../_shared/llm/guards.ts';
import { ORIGINAL_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';
import type { PlanSlot } from './planner.ts';

/** What each step asks of the student, and what a review is, by study style. */
const STEPS: Record<StudyStyle, string> = {
  standard: `- concept_note: konuyu ders notundan ya da kitaptan çalışır, tanımları ve formülleri kısaca not alır.
- quiz: konudan 10 soru çözer — ya da hocanın yüklediği soru/ödev varsa onu.
- advanced_problems: yalnızca elinde zor soru olduğunu söylediği konularda.
Review slots (gerekçe: review) are not the loop: one short task of 5 soru on the topic, nothing else.
Never mention a konsept sayfası or a Feynman page: this student does not work with them.`,
  feynman: `- concept_note: ders işlendikten sonra konuyu ünitenin konsept sayfasına ekler (bağlantılar, oklar, örnekler).
- quiz: kendi otomasyonunun ürettiği 10 soruluk sınavı çözer — ya da hocanın yüklediği soru/ödev varsa onu.
- feynman: boş KÂĞIDA (tablet değil) konuyu birine sıfırdan anlatır gibi yazar.
- advanced_problems: yalnızca elinde zor soru olduğunu söylediği konularda.
Review slots (gerekçe: review) are not the loop: one short task of 5 soru on the topic, nothing else.`,
  simple: `- concept_note: konuyu tek oturumda çalışır, bitince kapatıp aklında kalanı yarım sayfaya yazar.
- advanced_problems: yalnızca elinde zor soru olduğunu söylediği konularda.
Review slots (gerekçe: review) are not the loop: notlara bakmadan aklında kalanı kısaca yazar, soru çözmez.
Never mention a konsept sayfası, a Feynman page or a sınav: this student does not work with them.`,
};

/** The rule that keeps a step from being worded as another. */
const NEVER_ANOTHER: Record<StudyStyle, string> = {
  standard: 'a concept_note slot is studying, not problem solving; a quiz slot is solving questions.',
  feynman: `a concept_note slot is not problem solving, a feynman slot is
   writing on paper, a quiz slot is solving the prepared questions.`,
  simple: 'a concept_note slot is studying and then writing from memory, not problem solving.',
};

export const systemPrompt = (style: StudyStyle = ORIGINAL_STYLE): string => `You write the wording of a weekly study plan for a Turkish ${style === 'feynman' ? 'engineering student' : 'university student'}.

The student follows a fixed study loop, and every slot already carries its step:
${STEPS[style]}

The schedule, the step and the title are already decided. For each SLOT you only write:
- instructions: ONE concrete Turkish sentence on how to attack it, faithful to the step (asla adımı değiştirme).

Rules:
1. Never turn one step into another: ${NEVER_ANOTHER[style]}
2. Use the slot's own course and topic wording; never invent topics, counts or dates.
3. Be specific and practical. No motivational filler, no emoji.
4. Return exactly one entry per slot, with the same index.`;

export function buildUserPrompt(slots: readonly PlanSlot[]): string {
  const lines = slots.map((slot, index) =>
    [
      `#${index}`,
      sanitiseForPrompt(slot.courseLabel, 80),
      sanitiseForPrompt(slot.topicTitle, 200),
      `adım: ${slot.step ?? slot.type}`,
      slot.targetCount === null ? 'sayı yok' : `${slot.targetCount} problem`,
      `${slot.estimatedMinutes} dk`,
      `gerekçe: ${slot.reason}`,
      `başlık: ${sanitiseForPrompt(slot.title, 200)}`,
    ]
      .filter(Boolean)
      .join(' | '),
  );
  return ['SLOTS (index | ders | konu | tür | hedef | süre | gerekçe):', ...lines].join('\n');
}
