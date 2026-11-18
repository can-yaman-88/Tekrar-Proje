// Kartlar on the day's plan: how long the due cards take, and which topics
// rest from them today.
//
// The estimate is a rule, not a model's guess: a card that asks for a method
// or a worked twin (first_step, quiz_variant) takes 35 seconds, any other 20.
//
// A topic whose Feynman page or quiz the student finished today with high
// success (at least 90 % right, or confidence 4 of 5) has proved its recall
// for the day: its due cards wait for tomorrow, so the same topic does not
// tire the student twice in one day. Cards in their learning steps still come
// (a step is minutes, not a day), and a session the student opens for that
// very topic still asks them.
import type { CardType } from '../contracts/cards.contract.ts';
import type { TaskType } from '../contracts/enums.contract.ts';
import { stepsDoneBy } from './study-loop.ts';

/** first_step and quiz_variant: a method to name or a twin to work. */
export const SLOW_CARD_SECONDS = 35;
/** Every other card. */
export const CARD_SECONDS = 20;

export function cardSeconds(type: CardType | null | undefined): number {
  return type === 'first_step' || type === 'quiz_variant' ? SLOW_CARD_SECONDS : CARD_SECONDS;
}

/** Seconds the cards take, one after the other. */
export function reviewSeconds(types: readonly (CardType | null | undefined)[]): number {
  return types.reduce<number>((total, type) => total + cardSeconds(type), 0);
}

/** "~3 dk": whole minutes, rounded up, at least one — none for no cards. */
export function reviewMinutes(types: readonly (CardType | null | undefined)[]): number {
  if (types.length === 0) return 0;
  return Math.max(1, Math.ceil(reviewSeconds(types) / 60));
}

/** At least this share right: the topic's recall is proved for the day. */
export const REST_ACCURACY = 0.9;
/** Or at least this confidence (1–5). */
export const REST_CONFIDENCE = 4;

/** A task finished today, as much of it as the rule reads. */
export interface FinishedTask {
  topicId: string;
  type: TaskType;
  /** Problems solved (the denominator of correctCount). */
  completedCount: number | null;
  correctCount: number | null;
  /** 1–5. */
  confidence: number | null;
}

/** A Feynman page or a quiz (or what stands in for them), finished with high success. */
export function provesRecall(task: FinishedTask): boolean {
  const steps = stepsDoneBy(task.type);
  if (!steps.includes('feynman') && !steps.includes('quiz')) return false;
  const solved = task.completedCount ?? 0;
  const accurate = task.correctCount !== null && solved > 0 && task.correctCount / solved >= REST_ACCURACY;
  const confident = task.confidence !== null && task.confidence >= REST_CONFIDENCE;
  return accurate || confident;
}

/** The topics whose due cards rest today, from the tasks finished today. */
export function restedTopicIds(finishedToday: readonly FinishedTask[]): Set<string> {
  return new Set(finishedToday.filter(provesRecall).map((task) => task.topicId));
}
