import type { IsoDate } from '@contracts/enums.contract';
import type { DebriefTrigger } from '@contracts/session-coach.contract';
import type { CoachStep } from '@domain/session-coach';
import { create } from 'zustand';

/**
 * A stop that asked for a debrief: everything the Yarış Mühendisi card needs,
 * taken at the moment the clock stopped — the full-screen clock that stopped
 * it may already be gone.
 */
export interface PendingDebrief {
  /** One per stop. */
  key: string;
  /** The task or step the clock ran for. */
  taskId: string;
  /** The page it lives on: a step's group. */
  pageTaskId: string;
  title: string;
  groupTitle: string | null;
  topicId: string;
  topicTitle: string;
  courseLabel: string;
  step: CoachStep;
  estimate: number | null;
  /** Measured on it in all, this session included. */
  actual: number;
  /** This session alone. */
  session: number;
  trigger: DebriefTrigger;
  /** Marked done when the clock stopped. */
  done: boolean;
  /** The study day the note is filed under. */
  on: IsoDate;
}

interface DebriefQueueState {
  pending: PendingDebrief[];
  /** A newer stop on the same work replaces the one still waiting. */
  push: (debrief: PendingDebrief) => void;
  dismiss: (key: string) => void;
  clear: () => void;
}

/** Stops waiting for their Yarış Mühendisi card, oldest first; one card at a time. */
export const useDebriefQueue = create<DebriefQueueState>()((set) => ({
  pending: [],
  push: (debrief) =>
    set((state) => ({ pending: [...state.pending.filter((item) => item.taskId !== debrief.taskId), debrief].slice(-5) })),
  dismiss: (key) => set((state) => ({ pending: state.pending.filter((item) => item.key !== key) })),
  clear: () => set({ pending: [] }),
}));

/** Signed out: another account must not be asked about this one's sessions. */
export const clearPendingDebriefs = (): void => useDebriefQueue.getState().clear();
