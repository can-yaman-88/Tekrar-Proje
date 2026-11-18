import type { AppErrorKind } from '@shared/lib/errors';
import { safeStringStorage } from '@shared/lib/storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { RecordDebriefVariables } from './useRecordDebrief';

/** A note written but not yet confirmed by the server, kept for the account that wrote it. */
export interface OutboxEntry extends RecordDebriefVariables {
  userId: string;
  queuedAt: string;
}

/** More than this unsent is a stuck queue, not a day of study: the oldest go. */
const MAX_ENTRIES = 50;

interface OutboxState {
  entries: OutboxEntry[];
  /** The same note again replaces itself. */
  add: (entry: OutboxEntry) => void;
  remove: (noteId: string) => void;
  clear: () => void;
}

/**
 * Yarış Mühendisi notes on their way to the server. A note written offline
 * waits in the mistake book's queue; this keeps it through a reload or a
 * closed tab too, and the app sends it again when it opens. The write is
 * idempotent on the note's id, so a note that did land before the tab closed
 * is not written twice. Cleared on sign-out (core/bootstrap/useAuthListener).
 */
export const useDebriefOutbox = create<OutboxState>()(
  persist(
    (set) => ({
      entries: [],
      add: (entry) =>
        set((state) => ({
          entries: [...state.entries.filter((item) => item.input.id !== entry.input.id), entry].slice(-MAX_ENTRIES),
        })),
      remove: (noteId) => set((state) => ({ entries: state.entries.filter((item) => item.input.id !== noteId) })),
      clear: () => set({ entries: [] }),
    }),
    {
      name: 'tekrar.session-debrief-outbox',
      version: 1,
      storage: createJSONStorage(() => safeStringStorage),
      partialize: ({ entries }) => ({ entries }),
    },
  ),
);

/** This account's unsent notes, oldest first. */
export const outboxFor = (entries: readonly OutboxEntry[], userId: string | null): OutboxEntry[] =>
  userId === null ? [] : entries.filter((entry) => entry.userId === userId);

/**
 * Whether a failed write is worth sending again later. A dropped connection,
 * a busy server or an expired session: yes. A refusal (the task is gone, the
 * note is malformed): no — it would be refused every time.
 */
export const keepAfterFailure = (kind: AppErrorKind): boolean =>
  kind === 'network' || kind === 'server' || kind === 'rate_limited' || kind === 'unauthorized' || kind === 'unknown';

/** Signed out: nothing of this account stays in the browser. */
export const clearDebriefOutbox = (): void => useDebriefOutbox.getState().clear();
