import { DEFAULT_NEW_PER_DAY } from '@contracts/cards.contract';
import { buildQueue, introducedOn, queueMinutes, useCardReviews, useCards, useExamBoosts, useRestedTopics } from '@entities/card';
import { useHiddenModules, useProfile } from '@entities/profile';
import { addDays, useToday } from '@shared/lib/date';
import { useMemo } from 'react';

export interface TodayCards {
  /** Cards due now. */
  count: number;
  minutes: number;
  /** Cards reviewed today. */
  done: number;
  /** Drafts waiting for a yes. */
  drafts: number;
  /** "12 tekrar · 3 yeni", and the topics whose cards rest until tomorrow. */
  detail: string;
}

/**
 * The day's flashcards as one job beside the tasks (no capacity is taken).
 * The time is a rule: 35 s for a method or a twin card, 20 s for the rest. A
 * topic whose Feynman page or quiz went very well today keeps its cards for
 * tomorrow, and the job says that too.
 */
export function useTodayCards(): TodayCards {
  const today = useToday();
  const cards = useCards();
  const reviews = useCardReviews(addDays(today, -30));
  const profile = useProfile();
  const boosts = useExamBoosts(today);
  const rested = useRestedTopics(today);
  const off = useHiddenModules().includes('cards');

  return useMemo(() => {
    const none: TodayCards = { count: 0, minutes: 0, done: 0, drafts: 0, detail: '' };
    if (off || !cards.data || !reviews.data || !profile.data || !boosts.data || !rested.data) return none;
    const queue = buildQueue({
      cards: cards.data,
      now: new Date(),
      today,
      newPerDay: profile.data.cardNewPerDay ?? DEFAULT_NEW_PER_DAY,
      introducedToday: introducedOn(reviews.data, today),
      boosts: boosts.data,
      rested: rested.data,
    });
    const restedTitle = cards.data.find((card) => card.topicId === queue.rested.topicIds[0])?.topicTitle ?? 'iyi gittiğin konu';
    return {
      count: queue.items.length,
      minutes: queueMinutes(queue.items),
      done: new Set(reviews.data.filter((review) => review.reviewedOn === today).map((review) => review.cardId)).size,
      drafts: cards.data.filter((card) => card.status === 'draft').length,
      detail: [
        `${queue.counts.review + queue.counts.exam} tekrar`,
        queue.counts.new > 0 ? `${queue.counts.new} yeni` : null,
        queue.counts.learning > 0 ? `${queue.counts.learning} öğreniliyor` : null,
        queue.rested.cards > 0 ? `${queue.rested.cards} kart yarına kaldı (${restedTitle})` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  }, [boosts.data, cards.data, off, profile.data, rested.data, reviews.data, today]);
}
