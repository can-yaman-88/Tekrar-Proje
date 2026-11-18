import type { IsoDate } from '@contracts/enums.contract';
import type { Card, CardReview } from '@entities/card';
import type { Task } from '@entities/task';
import type { TaskSession } from '@entities/task-session';
import { localDateOf } from '@shared/lib/date';

export interface DaySummary {
  done: Pick<Task, 'id' | 'title'>[];
  open: Pick<Task, 'id' | 'title'>[];
  /** Minutes measured that day: the stopwatch and the Focus Timer. */
  minutes: number;
  /** Cards answered that day, and cards waiting by its end. */
  cardsReviewed: number;
  cardsDue: number;
}

const OPEN = new Set(['pending', 'in_progress']);

/**
 * A day as the daily note's header reads it — worked out each time from the
 * plan, the sessions and the cards, never stored: what was planned and
 * finished, what is still open, the minutes studied, the cards.
 */
export function daySummary(input: {
  date: IsoDate;
  tasks: readonly Pick<Task, 'id' | 'title' | 'status' | 'dueDate' | 'parentTaskId'>[];
  sessions: readonly Pick<TaskSession, 'startedAt' | 'minutes'>[];
  cards: readonly Pick<Card, 'status' | 'schedule'>[];
  reviews: readonly Pick<CardReview, 'reviewedOn'>[];
}): DaySummary {
  const { date } = input;
  const ofDay = input.tasks.filter((task) => task.dueDate === date && task.parentTaskId === null);
  const end = new Date(`${date}T23:59:59`).getTime();
  return {
    done: ofDay.filter((task) => task.status === 'completed').map(({ id, title }) => ({ id, title })),
    open: ofDay.filter((task) => OPEN.has(task.status)).map(({ id, title }) => ({ id, title })),
    minutes: Math.round(input.sessions.filter((session) => localDateOf(session.startedAt) === date).reduce((sum, session) => sum + (session.minutes ?? 0), 0)),
    cardsReviewed: input.reviews.filter((review) => review.reviewedOn === date).length,
    cardsDue: input.cards.filter((card) => card.status === 'active' && card.schedule.state !== 0 && new Date(card.schedule.due).getTime() <= end).length,
  };
}
