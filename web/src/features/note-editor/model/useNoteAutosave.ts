import { localStore } from '@shared/lib/storage';
import { useCallback, useEffect, useRef, useState } from 'react';

/** saved: nothing waits · waiting: a change waits for the pause · saving · error: the last try failed (the draft is kept). */
export type SaveState = 'saved' | 'waiting' | 'saving' | 'error';

export interface NoteText {
  title: string;
  body: string;
}

/** What is written to this browser while a change has not reached the server. */
export interface NoteDraft extends NoteText {
  /** The note's `updatedAt` the draft was written on. */
  base: string;
  at: number;
}

const DRAFT_PREFIX = 'tekrar.note-draft.';
const draftKey = (noteId: string): string => `${DRAFT_PREFIX}${noteId}`;

const isDraft = (value: unknown): value is NoteDraft =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as NoteDraft).title === 'string' &&
  typeof (value as NoteDraft).body === 'string' &&
  typeof (value as NoteDraft).base === 'string' &&
  typeof (value as NoteDraft).at === 'number';

/** A change of this note that never reached the server (the tab closed, the network fell), if there is one. */
export function readNoteDraft(noteId: string): NoteDraft | null {
  return localStore.get<NoteDraft | null>(draftKey(noteId), null, (value): value is NoteDraft | null => value === null || isDraft(value));
}

export const dropNoteDraft = (noteId: string): void => localStore.remove(draftKey(noteId));

/** Every unsaved note draft in this browser: dropped on sign-out, so the next account never sees them (security R-22). */
export function clearNoteDrafts(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStore.remove(key);
  } catch {
    // Blocked site data: nothing was stored either.
  }
}

export interface AutosaveOptions {
  noteId: string;
  /** The note as the server last had it when writing began; null until it is read. */
  base: (NoteText & { updatedAt: string }) | null;
  /** Writing: the text below is the editor's. */
  enabled: boolean;
  title: string;
  body: string;
  /** Sends the text; throws when the server says no. */
  save: (text: NoteText) => Promise<void>;
  /** Why this text cannot be sent as it is ("Nota bir ad ver."), or null. */
  check?: (text: NoteText) => string | null;
  /** The pause after the last keystroke before it is sent. */
  delay?: number;
}

type Phase = 'idle' | 'saving' | 'error';

/**
 * Obsidian's way: no Save button to forget. A change goes to the server a
 * moment after the student stops typing, when the tab is hidden and when the
 * editor closes; until it arrives it is kept in this browser too, so a closed
 * tab or a dropped connection loses nothing.
 */
export function useNoteAutosave({ noteId, base, enabled, title, body, save, check, delay = 1_500 }: AutosaveOptions) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  /** What the server has: the note when writing began, then each text it took. */
  const [kept, setKept] = useState<NoteText | null>(null);
  const [startedFor, setStartedFor] = useState<string | null>(null);
  if (enabled && base && startedFor !== noteId) {
    setStartedFor(noteId);
    setKept({ title: base.title, body: base.body });
  } else if (!enabled && startedFor !== null) {
    setStartedFor(null);
  }

  const dirty = enabled && kept !== null && (title !== kept.title || body !== kept.body);

  const keptRef = useRef<NoteText | null>(kept);
  const current = useRef<NoteText>({ title, body });
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const latest = useRef({ save, check, noteId });
  useEffect(() => {
    keptRef.current = kept;
    current.current = { title, body };
    latest.current = { save, check, noteId };
  });

  const flush = useCallback(async (): Promise<void> => {
    if (running.current) {
      // A change made while the last one travels goes right after it.
      again.current = true;
      return running.current;
    }
    /** One trip to the server with the text as it is now; false when there was nothing to send or it may not go. */
    const sendOnce = async (): Promise<boolean> => {
      const was = keptRef.current;
      const text = { ...current.current };
      if (!was || (was.title === text.title && was.body === text.body)) return false;
      const reason = latest.current.check?.(text) ?? null;
      if (reason) {
        setProblem(reason);
        setPhase('error');
        return false;
      }
      setPhase('saving');
      try {
        await latest.current.save(text);
        keptRef.current = text;
        setKept(text);
        setProblem(null);
        setSavedAt(Date.now());
        setPhase('idle');
        if (current.current.title === text.title && current.current.body === text.body) dropNoteDraft(latest.current.noteId);
        return true;
      } catch (error) {
        setProblem(error instanceof Error ? error.message : 'Kaydedilemedi.');
        setPhase('error');
        return false;
      }
    };
    const job = (async () => {
      let sent: boolean;
      do {
        again.current = false;
        sent = await sendOnce();
      } while (sent && again.current);
    })();
    running.current = job;
    try {
      await job;
    } finally {
      running.current = null;
    }
  }, []);

  // A change waits for the pause; meanwhile it is kept in this browser.
  const baseStamp = base?.updatedAt ?? '';
  useEffect(() => {
    if (!dirty) return;
    const keep = setTimeout(() => localStore.set(draftKey(noteId), { title, body, base: baseStamp, at: Date.now() } satisfies NoteDraft), 250);
    const send = setTimeout(() => void flush(), delay);
    return () => {
      clearTimeout(keep);
      clearTimeout(send);
    };
  }, [title, body, dirty, noteId, baseStamp, delay, flush]);

  // Hidden tab: send now. Leaving the page with a change unsent: the browser asks first.
  useEffect(() => {
    if (!enabled) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      const was = keptRef.current;
      if (!was || (was.title === current.current.title && was.body === current.current.body)) return;
      void flush();
      event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onLeave);
      // Closing the editor (or leaving the page) sends what is left.
      void flush();
    };
  }, [enabled, flush]);

  /**
   * The server's text changed on the student's word while writing (a version
   * brought back, corrections accepted): it is what the server has now, so
   * nothing waits to be sent. The caller puts the same text in the editor.
   */
  const adopt = useCallback(
    (text: NoteText) => {
      keptRef.current = text;
      current.current = text;
      setKept(text);
      setProblem(null);
      setPhase('idle');
      dropNoteDraft(noteId);
    },
    [noteId],
  );

  const state: SaveState = phase === 'saving' ? 'saving' : phase === 'error' ? 'error' : dirty ? 'waiting' : 'saved';
  return { state, problem, savedAt, dirty, flush, adopt };
}
