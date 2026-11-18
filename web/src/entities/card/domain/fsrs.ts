// The schedule: FSRS (ts-fsrs), the algorithm modern Anki uses. A card's
// next review is where the model says the student will still remember it
// nine times out of ten; a lapse brings it back within the session.
//
// The app computes the next schedule and the server writes it
// (record_card_review). Every answer goes through `previewSchedule` first —
// the rating buttons show where each answer would send the card — and the
// tapped button writes exactly what it showed.
import type { CardRating } from '@contracts/cards.contract';
import { type Card as FsrsCard, fsrs, generatorParameters, type Grade, Rating, type State } from 'ts-fsrs';
import { asState, type CardSchedule } from './card';

export const REQUEST_RETENTION = 0.9;

const scheduler = fsrs(generatorParameters({ request_retention: REQUEST_RETENTION, maximum_interval: 3650, enable_fuzz: true }));

const GRADES: Record<CardRating, Grade> = { 1: Rating.Again, 2: Rating.Hard, 3: Rating.Good, 4: Rating.Easy };

export function toFsrsCard(schedule: CardSchedule): FsrsCard {
  return {
    due: new Date(schedule.due),
    stability: schedule.stability,
    difficulty: schedule.difficulty,
    elapsed_days: schedule.elapsedDays,
    scheduled_days: schedule.scheduledDays,
    learning_steps: schedule.learningSteps,
    reps: schedule.reps,
    lapses: schedule.lapses,
    state: schedule.state as State,
    last_review: schedule.lastReview ? new Date(schedule.lastReview) : undefined,
  };
}

export function fromFsrsCard(card: FsrsCard): CardSchedule {
  return {
    state: asState(card.state),
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: Math.max(0, Math.round(card.elapsed_days)),
    scheduledDays: Math.max(0, Math.round(card.scheduled_days)),
    learningSteps: Math.max(0, card.learning_steps),
    reps: card.reps,
    lapses: card.lapses,
    lastReview: card.last_review ? card.last_review.toISOString() : null,
  };
}

/** Where each of the four answers would send the card, answered at `now`. */
export function previewSchedule(schedule: CardSchedule, now: Date): Record<CardRating, CardSchedule> {
  const preview = scheduler.repeat(toFsrsCard(schedule), now);
  return {
    1: fromFsrsCard(preview[GRADES[1]].card),
    2: fromFsrsCard(preview[GRADES[2]].card),
    3: fromFsrsCard(preview[GRADES[3]].card),
    4: fromFsrsCard(preview[GRADES[4]].card),
  };
}

/** The chance the student still remembers the card at `at` (0–1); a new card has none to lose. */
export function retrievability(schedule: CardSchedule, at: Date): number {
  if (schedule.state === 0 || schedule.lastReview === null) return 0;
  return scheduler.get_retrievability(toFsrsCard(schedule), at, false);
}

/** The schedule of a card that was never answered. */
export function newSchedule(now: Date): CardSchedule {
  return {
    state: 0,
    due: now.toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
  };
}
