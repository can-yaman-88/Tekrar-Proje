import { safeStringStorage } from '@shared/lib/storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * A source of the exam being put together. Like the desktop app's "Son
 * oturumdan N kaynak yüklendi", the sources (and the message) are kept in
 * this browser until the exam is asked for — except files from the
 * computer, which cannot be stored here and last for this visit.
 */
export type DraftSource =
  | { key: string; type: 'job'; id: string; name: string }
  | { key: string; type: 'attachment'; id: string; name: string; pages: string; pageCount: number | null; sizeBytes: number | null }
  | { key: string; type: 'file'; file: File; name: string; pages: string };

interface ExamDraftState {
  sources: DraftSource[];
  extra: string;
  add: (sources: DraftSource[]) => number;
  remove: (key: string) => void;
  setPages: (key: string, pages: string) => void;
  setExtra: (extra: string) => void;
  clear: () => void;
}

export const sourceKey = (source: Pick<DraftSource, 'type'> & { id?: string; name: string; file?: File }): string =>
  source.type === 'file' ? `file:${source.name}:${source.file?.size ?? 0}:${source.file?.lastModified ?? 0}` : `${source.type}:${source.id}`;

export const useExamDraft = create<ExamDraftState>()(
  persist(
    (set, get) => ({
      sources: [],
      extra: '',
      /** Adds what is not there yet; answers how many were new. */
      add: (incoming) => {
        const known = new Set(get().sources.map((source) => source.key));
        const fresh = incoming.filter((source) => !known.has(source.key));
        if (fresh.length > 0) set({ sources: [...get().sources, ...fresh] });
        return fresh.length;
      },
      remove: (key) => set({ sources: get().sources.filter((source) => source.key !== key) }),
      setPages: (key, pages) =>
        set({ sources: get().sources.map((source) => (source.key === key && source.type !== 'job' ? { ...source, pages } : source)) }),
      setExtra: (extra) => set({ extra }),
      clear: () => set({ sources: [], extra: '' }),
    }),
    {
      name: 'tekrar.automation.exam-draft',
      version: 1,
      storage: createJSONStorage(() => safeStringStorage),
      // A File cannot be stored: those stay for this visit only.
      partialize: (state) => ({ sources: state.sources.filter((source) => source.type !== 'file'), extra: state.extra }),
    },
  ),
);

/** Forgets the exam being put together (sign-out: never into the next account). */
export const clearAutomationDrafts = (): void => useExamDraft.getState().clear();
