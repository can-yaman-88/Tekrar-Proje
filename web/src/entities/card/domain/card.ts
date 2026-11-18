import {
  CARD_TYPE_LABELS,
  type CardKind,
  type CardRating,
  type CardSource,
  type CardStatus,
  type CardType,
  type ImageMask,
  ImageMasksSchema,
  LEECH_LAPSES,
} from '@contracts/cards.contract';
import { clozeAnswer, clozePlain, renderCloze } from '@domain/cloze';

/** FSRS: 0 new · 1 learning · 2 review · 3 relearning. */
export type CardState = 0 | 1 | 2 | 3;

/** Where a card is on its schedule — the columns record_card_review writes. */
export interface CardSchedule {
  state: CardState;
  /** ISO timestamp. */
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
}

export interface Card {
  id: string;
  topicId: string | null;
  courseId: string | null;
  kind: CardKind;
  /** What an engineering card asks (İlk Adım, Sınır Koşulu…); null for a plain card. */
  cardType: CardType | null;
  /** The student's own words behind the card (a mistake-book sentence): "Senin notun". */
  studentNote: string | null;
  front: string;
  back: string;
  extra: string | null;
  clozeIndex: number | null;
  groupId: string | null;
  imagePath: string | null;
  imageMasks: ImageMask[] | null;
  maskIndex: number | null;
  source: CardSource;
  mistakeId: string | null;
  attachmentId: string | null;
  messageId: string | null;
  status: CardStatus;
  schedule: CardSchedule;
  createdAt: string;
  topicTitle: string | null;
  /** The topic's syllabus week, shown once the card is turned. */
  topicWeek: number | null;
  courseLabel: string | null;
}

/** One answer of the history (card_reviews). */
export interface CardReview {
  cardId: string;
  topicId: string | null;
  rating: 1 | 2 | 3 | 4;
  reviewedOn: string;
  reviewedAt: string;
  durationMs: number | null;
  /** The state the card was in when answered: 0 = it was new. */
  stateBefore: CardState;
}

export const asState = (value: number): CardState => (value === 1 || value === 2 || value === 3 ? value : 0);

export function parseMasks(value: unknown): ImageMask[] | null {
  const parsed = ImageMasksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const isNew = (card: Pick<Card, 'schedule'>): boolean => card.schedule.state === 0;

/** Forgotten so often that another way of asking is worth a try. */
export const isLeech = (card: Pick<Card, 'schedule'>): boolean => card.schedule.lapses >= LEECH_LAPSES;

/**
 * The lapses after an answer, as record_card_review counts them: a "Tekrar"
 * on a card already met, once a day — none on a new card's first answer, nor
 * a second "Tekrar" the same day. The screen shows this until the server says.
 */
export function lapsesAfter(card: Pick<Card, 'schedule'>, rating: CardRating, failedToday: boolean): number {
  const lapse = rating === 1 && card.schedule.state !== 0 && !failedToday;
  return card.schedule.lapses + (lapse ? 1 : 0);
}

/** "İlk Adım", "Tuzak"…: the badge an engineering card wears; null for a plain one. */
export const cardTypeLabel = (card: Pick<Card, 'cardType'>): string | null => (card.cardType ? CARD_TYPE_LABELS[card.cardType] : null);

/** Cards a model may rewrite or split: everything but a photo. */
export const isRepairable = (card: Pick<Card, 'kind'>): boolean => card.kind !== 'image';

/** What the card asks, as plain words: for lists, search and the assistant. */
export function cardQuestion(card: Pick<Card, 'kind' | 'front' | 'clozeIndex' | 'imageMasks' | 'maskIndex'>): string {
  if (card.kind === 'cloze') return renderCloze(card.front, card.clozeIndex ?? 1, false).replace(/\*\*/g, '');
  if (card.kind === 'image') {
    const label = card.imageMasks?.[card.maskIndex ?? 0]?.label;
    return card.front.trim() || (label ? `Fotoğraf: ${label}` : 'Fotoğraflı kart');
  }
  return card.front;
}

/** What the card answers, for a list: a blank cut from a formula comes back as one ($…$), so it can be drawn. */
export function cardAnswer(card: Pick<Card, 'kind' | 'front' | 'back' | 'clozeIndex' | 'imageMasks' | 'maskIndex'>): string {
  if (card.kind === 'cloze') return clozeAnswer(card.front, card.clozeIndex ?? 1, { asMath: true });
  if (card.kind === 'image') return card.imageMasks?.[card.maskIndex ?? 0]?.label || card.back;
  return card.back;
}

/** The text a search looks through. */
export function cardSearchText(card: Pick<Card, 'kind' | 'front' | 'back' | 'extra' | 'topicTitle' | 'courseLabel'>): string {
  const front = card.kind === 'cloze' ? clozePlain(card.front) : card.front;
  return [front, card.back, card.extra ?? '', card.topicTitle ?? '', card.courseLabel ?? ''].join(' ').toLocaleLowerCase('tr');
}

/** "3 gün", "2 ay", "10 dk": how far away a date is, as the rating buttons say it. */
export function intervalLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} sa`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days} gün`;
  const months = Math.round(days / 30.4);
  if (months < 12) return `${months} ay`;
  const years = Math.round((days / 365) * 10) / 10;
  return `${years.toLocaleString('tr-TR')} yıl`;
}

/** "%87": a share as the app writes it. */
export const percent = (part: number, whole: number): string => (whole === 0 ? '—' : `%${Math.round((part / whole) * 100)}`);
