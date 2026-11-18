// "Bu kart kötü": a card rewritten as the engineering type that fits it, or
// split into two atomic ones. Only a preview: the student looks at it, and
// the app saves it through replace_card (same id, fresh schedule).
import {
  CARD_TYPE_LABELS,
  type CardRepairMode,
  type CardRepairResponse,
  CardTypeSchema,
  type EngineeringCardsDraft,
  type RepairedCard,
} from '../_shared/contracts/cards.contract.ts';
import { isolateCloze } from '../_shared/domain/cloze.ts';
import { HttpError } from '../_shared/errors.ts';
import type { LlmProvider } from '../_shared/llm/provider.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { cleanEngineeringCard, draftsFor, repairPrompt, writeEngineeringCards } from '../_shared/cards/engineering.ts';

const ALL_TYPES = CardTypeSchema.options;

export interface RepairCardRow {
  id: string;
  kind: string;
  cardType: string | null;
  front: string;
  back: string;
  extra: string | null;
  clozeIndex: number | null;
  studentNote: string | null;
  lapses: number;
  topicTitle: string | null;
  courseLabel: string | null;
}

/** The card as the writer reads it: one cloze of a note with its blank as {{c1::…}}; an old mistake card's sentence as the note it is. */
export function repairSource(card: RepairCardRow) {
  const type = CardTypeSchema.safeParse(card.cardType).data ?? null;
  return {
    ref: 'C1',
    place: [card.courseLabel, card.topicTitle].filter(Boolean).join(' › ') || 'Ders',
    cardType: type,
    front: card.kind === 'cloze' ? isolateCloze(card.front, card.clozeIndex ?? 1) : card.front,
    back: card.back,
    extra: card.extra,
    studentNote: card.studentNote ?? (card.kind === 'mistake' ? card.front : null),
    lapses: card.lapses,
  };
}

/** The writer's cards, checked: one for a rewrite, two for a split — or why not. */
export function repairedCards(drafts: EngineeringCardsDraft['cards'], card: RepairCardRow, mode: CardRepairMode): RepairedCard[] {
  const source = repairSource(card);
  const clean = draftsFor(drafts, source.ref)
    .map((draft) =>
      cleanEngineeringCard(draft, {
        allowed: ALL_TYPES,
        // An old mistake card asked with the student's own sentence: never again.
        studentSentence: source.studentNote,
        notAnswers: [card.topicTitle],
      }),
    )
    .filter((item) => item !== null);
  const wanted = mode === 'rewrite' ? 1 : 2;
  if (clean.length < wanted) {
    throw new HttpError(
      'llm_invalid_output',
      mode === 'rewrite' ? 'Yazılan kart kullanılamadı; tekrar dene.' : 'Kart ikiye bölünemedi; tekrar dene ya da yeniden yazdır.',
    );
  }
  return clean.slice(0, wanted).map((item) => ({
    cardType: item.cardType,
    kind: item.kind,
    front: item.front,
    back: item.back,
    extra: item.extra,
  }));
}

export async function repairCard(
  deps: { user: TypedClient; llm: () => LlmProvider },
  cardId: string,
  mode: CardRepairMode,
): Promise<CardRepairResponse> {
  const { data, error } = await deps.user
    .from('cards')
    .select('id, kind, card_type, front, back, extra, cloze_index, student_note, lapses, topic:topics!cards_topic_fk(title, course:courses!topics_course_fk(name, code))')
    .eq('id', cardId)
    .maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load card.', { cause: error });
  if (!data) throw new HttpError('not_found', 'Kart bulunamadı.');
  if (data.kind === 'image') throw new HttpError('bad_request', 'Fotoğraflı kart yeniden yazılamaz; düzenleyerek değiştir.');

  const card: RepairCardRow = {
    id: data.id,
    kind: data.kind,
    cardType: data.card_type,
    front: data.front,
    back: data.back,
    extra: data.extra,
    clozeIndex: data.cloze_index,
    studentNote: data.student_note,
    lapses: data.lapses,
    topicTitle: data.topic?.title ?? null,
    courseLabel: data.topic?.course ? (data.topic.course.code ?? data.topic.course.name) : null,
  };
  const draft = await writeEngineeringCards(deps.llm(), repairPrompt(repairSource(card), mode), 3_000);
  return { cardId, mode, cards: repairedCards(draft.cards, card, mode) };
}

/** "İlk Adım kartı" — for a log line, not for the student. */
export const describeRepair = (cards: readonly RepairedCard[]): string => cards.map((card) => CARD_TYPE_LABELS[card.cardType]).join(' + ');
