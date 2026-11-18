// What the answers say: how well learned cards are recalled, day by day and
// topic by topic, and how many days in a row the student studied them.
// "Recalled" is any answer but "Tekrar" on a card that was already learned —
// FSRS's own measure; a new card being learned does not count.
import type { IsoDate } from '@contracts/enums.contract';
import { addDays } from '@shared/lib/date';
import type { CardReview } from './card';

export interface RecallTally {
  answers: number;
  /** Answers on learned cards. */
  learned: number;
  /** Of those, the ones not answered "Tekrar". */
  recalled: number;
  /** Cards answered for the first time. */
  introduced: number;
}

const empty = (): RecallTally => ({ answers: 0, learned: 0, recalled: 0, introduced: 0 });

function add(tally: RecallTally, review: CardReview): void {
  tally.answers++;
  if (review.stateBefore === 0) tally.introduced++;
  if (review.stateBefore >= 2) {
    tally.learned++;
    if (review.rating >= 2) tally.recalled++;
  }
}

export function tally(reviews: readonly CardReview[]): RecallTally {
  const total = empty();
  for (const review of reviews) add(total, review);
  return total;
}

/** null until there is something to measure. */
export const recallOf = (value: RecallTally): number | null => (value.learned === 0 ? null : value.recalled / value.learned);

/** Each topic's tally (null key: cards without a topic). */
export function byTopic(reviews: readonly CardReview[]): Map<string | null, RecallTally> {
  const out = new Map<string | null, RecallTally>();
  for (const review of reviews) {
    const entry = out.get(review.topicId) ?? empty();
    add(entry, review);
    out.set(review.topicId, entry);
  }
  return out;
}

/** One entry per day from `from` to `to`, days without answers included. */
export function byDay(reviews: readonly CardReview[], from: IsoDate, to: IsoDate): { day: IsoDate; tally: RecallTally }[] {
  const days = new Map<IsoDate, RecallTally>();
  for (let day = from; day <= to; day = addDays(day, 1)) days.set(day, empty());
  for (const review of reviews) {
    const entry = days.get(review.reviewedOn);
    if (entry) add(entry, review);
  }
  return [...days].map(([day, value]) => ({ day, tally: value }));
}

/** Days in a row with at least one answer, ending today (or yesterday, while today is still open). */
export function streak(reviews: readonly CardReview[], today: IsoDate): number {
  const days = new Set(reviews.map((review) => review.reviewedOn));
  let day = days.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (days.has(day)) {
    count++;
    day = addDays(day, -1);
  }
  return count;
}
