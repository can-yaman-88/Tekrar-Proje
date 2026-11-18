import type { IsoDate } from '@contracts/enums.contract';
import { safeStringStorage } from '@shared/lib/storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** A report already written to the server but not processed yet: retried, never duplicated. */
export interface PendingLog {
  id: string;
  date: IsoDate;
  text: string;
  /** Files already uploaded for this log (by fileKey) — a retry must not upload them twice. */
  uploadedKeys: string[];
}

interface CheckinDraftState {
  draft: string;
  pending: PendingLog | null;
  setDraft: (draft: string) => void;
  setPending: (pending: PendingLog | null) => void;
  reset: () => void;
}

/**
 * What is being written survives a reload or a closed tab, and so does the
 * half-sent report. Cleared on sign-out (core/bootstrap/useAuthListener), so
 * nothing of one account is left for the next one in this browser.
 */
export const useCheckinDraftStore = create<CheckinDraftState>()(
  persist(
    (set) => ({
      draft: '',
      pending: null,
      setDraft: (draft) => set({ draft }),
      setPending: (pending) => set({ pending }),
      reset: () => set({ draft: '', pending: null }),
    }),
    {
      name: 'tekrar.checkin-draft',
      version: 1,
      storage: createJSONStorage(() => safeStringStorage),
      partialize: ({ draft, pending }) => ({ draft, pending }),
    },
  ),
);

/** Forgets the draft and any half-sent report: on sign-out, never mid-session. */
export const clearCheckinDraft = (): void => useCheckinDraftStore.getState().reset();

/**
 * Puts text into the check-in being written — a daily note sent "to be
 * evaluated": after what is there already, so nothing typed is lost.
 */
export function prefillCheckin(text: string): void {
  const { draft, setDraft } = useCheckinDraftStore.getState();
  const clean = text.trim();
  if (!clean) return;
  setDraft(draft.trim() ? `${draft.trim()}\n\n${clean}` : clean);
}
