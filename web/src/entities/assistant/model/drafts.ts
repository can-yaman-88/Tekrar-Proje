import { type AssistantIntent, AssistantIntentSchema, ContextRefKindSchema } from '@contracts/assistant.contract';
import { safeStringStorage } from '@shared/lib/storage';
import { z } from 'zod';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { ComposerFile } from '../domain/assistant';
import type { MentionOption } from '../domain/mentionables';

/**
 * What the student left half done in the assistant: the question being
 * written in each conversation, and each canvas quiz being solved. Leaving
 * the page (or reloading it) must not throw either away, so both live in
 * this browser until they are sent or finished. Cleared on sign-out
 * (core/bootstrap/useAuthListener), like the check-in draft.
 */

/** The box of one conversation — "new" before it has one — as it was left. */
export interface ComposerDraftValue {
  text: string;
  refs: MentionOption[];
  intent: AssistantIntent;
  /** Files already uploaded for the question; one still uploading is not kept. */
  files: { name: string; file: ComposerFile; textOnly: boolean }[];
}

/** One question's answer on a canvas quiz, not sent yet. */
export interface QuizDraftAnswer {
  choiceIndex: number | null;
  selfCorrect: boolean | null;
  revealed: boolean;
  openAnswer: string;
}

/** A canvas quiz, half solved: where the student was and what they marked. */
export interface QuizProgress {
  index: number;
  answers: Record<string, QuizDraftAnswer>;
  practice: boolean;
}

/** The key of the box before a conversation exists. */
export const NEW_THREAD_DRAFT = 'new';
/** Kept per kind; the oldest go first. */
const MAX_KEPT = 40;

const MentionSchema = z.object({
  kind: ContextRefKindSchema,
  id: z.string(),
  label: z.string(),
  detail: z.string(),
  group: z.string(),
  tag: z.string().optional(),
});
const ComposerDraftSchema = z.object({
  text: z.string(),
  refs: z.array(MentionSchema),
  intent: AssistantIntentSchema,
  files: z.array(
    z.object({
      name: z.string(),
      file: z.object({ id: z.string(), filename: z.string(), mimeType: z.string(), sizeBytes: z.number() }),
      textOnly: z.boolean(),
    }),
  ),
  at: z.number(),
});
const QuizProgressSchema = z.object({
  index: z.number().int().min(0),
  answers: z.record(
    z.string(),
    z.object({ choiceIndex: z.number().int().nullable(), selfCorrect: z.boolean().nullable(), revealed: z.boolean(), openAnswer: z.string() }),
  ),
  practice: z.boolean(),
  at: z.number(),
});
const StoredSchema = z.object({
  composer: z.record(z.string(), ComposerDraftSchema),
  quizzes: z.record(z.string(), QuizProgressSchema),
});
type Stored = z.infer<typeof StoredSchema>;

interface DraftsState extends Stored {
  setComposer: (key: string, draft: ComposerDraftValue | null) => void;
  setQuiz: (quizId: string, progress: QuizProgress | null) => void;
  reset: () => void;
}

/** The newest MAX_KEPT entries, with `key` set to `value` (or removed). */
function keep<T extends { at: number }>(entries: Record<string, T>, key: string, value: T | null): Record<string, T> {
  const others = Object.entries(entries).filter(([entry]) => entry !== key);
  const sorted = [...(value === null ? [] : [[key, value] as const]), ...others].sort(([, a], [, b]) => b.at - a.at);
  return Object.fromEntries(sorted.slice(0, MAX_KEPT));
}

const isEmptyComposer = (draft: ComposerDraftValue): boolean =>
  draft.text.trim().length === 0 && draft.refs.length === 0 && draft.files.length === 0 && draft.intent === 'chat';

const isEmptyQuiz = (progress: QuizProgress): boolean =>
  progress.index === 0 && !progress.practice && Object.keys(progress.answers).length === 0;

const useDraftsStore = create<DraftsState>()(
  persist(
    (set) => ({
      composer: {},
      quizzes: {},
      setComposer: (key, draft) =>
        set((state) => ({
          composer: keep(state.composer, key, draft === null || isEmptyComposer(draft) ? null : { ...draft, at: Date.now() }),
        })),
      setQuiz: (quizId, progress) =>
        set((state) => ({
          quizzes: keep(state.quizzes, quizId, progress === null || isEmptyQuiz(progress) ? null : { ...progress, at: Date.now() }),
        })),
      reset: () => set({ composer: {}, quizzes: {} }),
    }),
    {
      name: 'tekrar.assistant.drafts',
      version: 1,
      storage: createJSONStorage(() => safeStringStorage),
      partialize: ({ composer, quizzes }) => ({ composer, quizzes }),
      // Whatever another version (or a hand) left there is read as nothing rather than trusted.
      merge: (persisted, current) => {
        const parsed = StoredSchema.safeParse(persisted);
        return parsed.success ? { ...current, ...parsed.data } : current;
      },
    },
  ),
);

/** The box of `key` as it was left; null when nothing was. */
export function readComposerDraft(key: string): ComposerDraftValue | null {
  const stored = useDraftsStore.getState().composer[key];
  if (!stored) return null;
  const { at: _at, ...draft } = stored;
  return draft;
}

/** Keeps the box of `key`; an empty box (or null) forgets it. */
export function saveComposerDraft(key: string, draft: ComposerDraftValue | null): void {
  useDraftsStore.getState().setComposer(key, draft);
}

/** Where the student was on quiz `quizId`; null when they had not started. */
export function readQuizProgress(quizId: string): QuizProgress | null {
  const stored = useDraftsStore.getState().quizzes[quizId];
  if (!stored) return null;
  const { at: _at, ...progress } = stored;
  return progress;
}

/**
 * Where the student is on quiz `quizId`, live: the canvas, the peek and the
 * quiz's page read the same answers, so one marked in any of them shows in
 * the others at once.
 */
export function useQuizProgress(quizId: string): QuizProgress | null {
  // The stored row itself (with its `at`): the same object until it changes, so no re-render loops.
  return useDraftsStore((state) => state.quizzes[quizId]) ?? null;
}

/** Keeps quiz `quizId`'s answers; null (once it is sent) forgets them. */
export function saveQuizProgress(quizId: string, progress: QuizProgress | null): void {
  useDraftsStore.getState().setQuiz(quizId, progress);
}

/** Forgets every draft and half-solved quiz: on sign-out, never mid-session. */
export const clearAssistantDrafts = (): void => useDraftsStore.getState().reset();
