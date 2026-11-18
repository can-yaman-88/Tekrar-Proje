// What a study session asks, and in what order.
//
//   learning   cards in their first steps (or relearning a lapse), due now;
//   review     learned cards due by the end of today;
//   exam       learned cards of a topic an exam within a week covers, not
//              due yet but likely to have faded by the exam day — brought
//              forward (FSRS takes an early answer into account);
//   new        never answered, oldest first, at most the day's allowance
//              less what was already introduced today.
//
// The session starts with what is due now, then mixes reviews and new cards
// (three reviews, one new). A card answered "Tekrar" comes back in the same
// session once its step is up; nothing else is asked twice.
//
// A topic that rests today (its Feynman page or quiz went very well today —
// @domain/card-day) keeps its due and new cards for tomorrow, unless the
// session is that topic's own; cards in their learning steps still come.
import { EXAM_BOOST_DAYS } from '@contracts/cards.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { reviewMinutes } from '@domain/card-day';
import { addDays, diffInDays } from '@shared/lib/date';
import { type Card, type CardReview, isNew } from './card';
import { retrievability } from './fsrs';

/** Below this predicted recall on the exam day, a card of the exam's topics is asked now. */
export const EXAM_RECALL_TARGET = 0.85;
/** A learning step due within this is shown in the session rather than waited for. */
export const LEARN_AHEAD_MS = 20 * 60_000;
const MAX_EXAM_CARDS = 40;

export interface ExamBoost {
  examId: string;
  title: string;
  examDate: IsoDate;
  topicIds: readonly string[];
}

export type QueueReason = 'learning' | 'review' | 'exam' | 'new';

export interface QueueItem {
  card: Card;
  reason: QueueReason;
  /** The exam that brought it forward. */
  exam: ExamBoost | null;
}

export interface CardFilter {
  topicId?: string | null;
  courseId?: string | null;
  /** Only the topics of this exam (and its cards come forward regardless of the day). */
  examId?: string | null;
}

export interface QueueInput {
  cards: readonly Card[];
  now: Date;
  today: IsoDate;
  newPerDay: number;
  /** New cards answered for the first time today. */
  introducedToday: number;
  boosts: readonly ExamBoost[];
  filter?: CardFilter;
  /** Topics resting from their cards today (restedTopicIds). */
  rested?: ReadonlySet<string>;
}

export interface Queue {
  items: QueueItem[];
  counts: Record<QueueReason, number>;
  /** New cards waiting beyond today's allowance. */
  newWaiting: number;
  /** Cards of resting topics left for tomorrow, and those topics. */
  rested: { cards: number; topicIds: string[] };
}

/** The end of the student's day, as the browser sees it. */
function endOfDay(today: IsoDate): Date {
  return new Date(`${addDays(today, 1)}T00:00:00`);
}

export function matchesFilter(card: Card, filter: CardFilter | undefined, boosts: readonly ExamBoost[]): boolean {
  if (!filter) return true;
  if (filter.topicId && card.topicId !== filter.topicId) return false;
  if (filter.courseId && card.courseId !== filter.courseId) return false;
  if (filter.examId) {
    const exam = boosts.find((boost) => boost.examId === filter.examId);
    if (!exam || card.topicId === null || !exam.topicIds.includes(card.topicId)) return false;
  }
  return true;
}

/** The exam within a week that covers this card's topic, the nearest first. */
function examFor(card: Card, boosts: readonly ExamBoost[], today: IsoDate): ExamBoost | null {
  if (card.topicId === null) return null;
  return (
    [...boosts]
      .filter((boost) => {
        const days = diffInDays(today, boost.examDate);
        return days >= 0 && days <= EXAM_BOOST_DAYS && card.topicId !== null && boost.topicIds.includes(card.topicId);
      })
      .sort((a, b) => a.examDate.localeCompare(b.examDate))[0] ?? null
  );
}

export function buildQueue(input: QueueInput): Queue {
  const { now, today } = input;
  const dayEnd = endOfDay(today);
  const active = input.cards.filter((card) => card.status === 'active' && matchesFilter(card, input.filter, input.boosts));

  const learning: QueueItem[] = [];
  const review: QueueItem[] = [];
  const exam: QueueItem[] = [];
  const fresh: Card[] = [];
  // The topic's own session asks its cards whatever the day did.
  const resting = input.filter?.topicId ? null : input.rested;
  const restedTopics = new Set<string>();
  let restedCards = 0;
  const rests = (card: Card): boolean => {
    if (!resting || card.topicId === null || !resting.has(card.topicId)) return false;
    restedTopics.add(card.topicId);
    restedCards++;
    return true;
  };
  for (const card of active) {
    if (isNew(card)) {
      if (!rests(card)) fresh.push(card);
      continue;
    }
    const due = new Date(card.schedule.due);
    const inLearning = card.schedule.state === 1 || card.schedule.state === 3;
    if (inLearning && due.getTime() <= now.getTime() + LEARN_AHEAD_MS) {
      learning.push({ card, reason: 'learning', exam: null });
    } else if (due.getTime() < dayEnd.getTime()) {
      if (rests(card)) continue;
      review.push({ card, reason: 'review', exam: null });
    } else {
      const boost = examFor(card, input.boosts, today);
      if (!boost && !input.filter?.examId) continue;
      const target = boost ?? input.boosts.find((item) => item.examId === input.filter?.examId) ?? null;
      if (!target) continue;
      const examDay = new Date(`${target.examDate}T09:00:00`);
      if (retrievability(card.schedule, examDay) < EXAM_RECALL_TARGET && !rests(card)) exam.push({ card, reason: 'exam', exam: target });
    }
  }

  learning.sort((a, b) => a.card.schedule.due.localeCompare(b.card.schedule.due));
  // Reviews: the ones most likely forgotten first.
  const recall = new Map(review.map((item) => [item.card.id, retrievability(item.card.schedule, now)]));
  review.sort((a, b) => (recall.get(a.card.id) ?? 0) - (recall.get(b.card.id) ?? 0));
  exam.sort(
    (a, b) =>
      (a.exam?.examDate ?? '').localeCompare(b.exam?.examDate ?? '') ||
      retrievability(a.card.schedule, now) - retrievability(b.card.schedule, now),
  );
  const examItems = exam.slice(0, MAX_EXAM_CARDS);

  // New cards in the order they were made; a cloze or photo note's cards together.
  fresh.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.clozeIndex ?? a.maskIndex ?? 0) - (b.clozeIndex ?? b.maskIndex ?? 0));
  const allowance = Math.max(0, input.newPerDay - input.introducedToday);
  const newItems = fresh.slice(0, allowance).map((card): QueueItem => ({ card, reason: 'new', exam: null }));

  // Three of what is due, then one new — so a long review day still teaches something.
  const due = [...review, ...examItems];
  const mixed: QueueItem[] = [];
  let r = 0;
  let n = 0;
  while (r < due.length || n < newItems.length) {
    const reviews = due.slice(r, r + 3);
    mixed.push(...reviews);
    r += reviews.length;
    const next = newItems[n];
    if (next) {
      mixed.push(next);
      n++;
    }
  }

  return {
    items: [...learning, ...mixed],
    counts: { learning: learning.length, review: review.length, exam: examItems.length, new: newItems.length },
    newWaiting: Math.max(0, fresh.length - newItems.length),
    rested: { cards: restedCards, topicIds: [...restedTopics] },
  };
}

/** New cards first answered today: what is left of the day's allowance. */
export function introducedOn(reviews: readonly CardReview[], day: IsoDate): number {
  return new Set(reviews.filter((review) => review.reviewedOn === day && review.stateBefore === 0).map((review) => review.cardId)).size;
}

/**
 * "~3 dk" for a queue: a rule, not a guess — 35 s for a card that asks for a
 * method or a worked twin (first_step, quiz_variant), 20 s for any other,
 * rounded up to whole minutes (@domain/card-day).
 */
export function queueMinutes(items: readonly Pick<QueueItem, 'card'>[]): number {
  return reviewMinutes(items.map((item) => item.card.cardType));
}
