import { useSyncExternalStore } from 'react';
import type { TurnInFlight } from '../domain/assistant';

/**
 * The questions this tab is waiting on, by thread. Kept outside any screen:
 * a student who asks in one conversation and opens another (or leaves the
 * assistant) still sees the first one working when they come back, and only
 * that conversation waits — the others take questions meanwhile.
 *
 * Written the moment a question is sent, before the request goes out, so the
 * screen that opens the new conversation already knows it is on its way.
 */
let turns: ReadonlyMap<string, TurnInFlight> = new Map();
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, TurnInFlight>): void {
  turns = next;
  for (const listener of listeners) listener();
}

export const turnsInFlight = {
  current: (): ReadonlyMap<string, TurnInFlight> => turns,
  has: (threadId: string | null): boolean => threadId !== null && turns.has(threadId),
  start(turn: TurnInFlight): void {
    publish(new Map(turns).set(turn.threadId, turn));
  },
  /** Only the turn that finished: a newer one on the same thread stays. */
  finish(turn: TurnInFlight): void {
    if (turns.get(turn.threadId) !== turn) return;
    const next = new Map(turns);
    next.delete(turn.threadId);
    publish(next);
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useTurnsInFlight(): ReadonlyMap<string, TurnInFlight> {
  return useSyncExternalStore(turnsInFlight.subscribe, turnsInFlight.current, turnsInFlight.current);
}
