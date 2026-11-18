import { dropNoteDraft, type NoteDraft, type NoteEditorHandle, type NoteParts, type NoteText, readNoteDraft, useNoteAutosave } from '@features/note-editor';
import { noteBlocks } from '@domain/note-blocks';
import { noteLinkKey, noteOutline, type OutlineItem, type WikiLink } from '@domain/note-links';
import { useLibraryPlaces } from '@entities/attachment';
import {
  checkinTextOf,
  findTaskLines,
  NOTE_BODY_MAX,
  neighbourDays,
  type Note,
  type NoteSnapshot,
  useNote,
  useNotes,
  useRestoreNoteSnapshot,
  useSaveNoteText,
  useWriteNoteBody,
} from '@entities/note';
import { CHECKIN_MAX_LENGTH, prefillCheckin } from '@features/daily-check-in';
import { useNoteActions } from '@features/file-library';
import { resolveLink, scrollToHeading, useCreateLinkedNote, useNoteConnections } from '@features/note-links';
import { paths } from '@shared/config';
import { localStore } from '@shared/lib/storage';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { type RefObject, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

export type EditorView = 'write' | 'both' | 'preview';

const LIVE_PREVIEW_KEY = 'tekrar.note-live-preview';

const checkText = ({ title, body }: NoteText): string | null => {
  if (!title.replace(/\s+/g, ' ').trim()) return 'Nota bir ad ver.';
  if (body.length > NOTE_BODY_MAX) return `Not en çok ${NOTE_BODY_MAX.toLocaleString('tr-TR')} karakter olabilir.`;
  return null;
};

/**
 * A note's page: read with its [[links]], callouts and folding headings, or
 * written in the Markdown editor — saved a moment after each pause, with a
 * copy in this browser until the server has it. Beside it: its outline, the
 * notes linking here and the ones that mention it, and the assistant.
 */
export interface NotePageRefs {
  editor: RefObject<NoteEditorHandle | null>;
  reader: RefObject<HTMLDivElement | null>;
}

export function useNotePage(noteId: string, { editor, reader }: NotePageRefs) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const today = useToday();
  const query = useNote(noteId || null);
  const notes = useNotes();
  const places = useLibraryPlaces(today);
  const actions = useNoteActions();
  const saveText = useSaveNoteText();
  const restoreSnapshot = useRestoreNoteSnapshot();
  const writeBody = useWriteNoteBody();
  const createLinked = useCreateLinkedNote();
  const note = query.data ?? null;
  const daily = note?.kind === 'daily';

  const [editing, setEditing] = useState(params.get('edit') === '1');
  // Live Preview is remembered per browser; on unless the student turned it off.
  const [livePreview, setLivePreviewState] = useState(() => localStore.get<boolean>(LIVE_PREVIEW_KEY, true, (value): value is boolean => typeof value === 'boolean'));
  const [view, setView] = useState<EditorView>('write');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [started, setStarted] = useState(false);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  // Writing starts from the note as it is — and offers back a change that never reached the server.
  if (note && editing && !started) {
    setStarted(true);
    setTitle(note.title);
    setBody(note.body);
    const kept = readNoteDraft(note.id);
    if (kept && (kept.title !== note.title || kept.body !== note.body)) setDraft(kept);
  }
  if (!editing && started) setStarted(false);

  const save = useCallback(
    async (text: NoteText) => {
      if (!note) return;
      await saveText.mutateAsync({ id: note.id, body: text.body, ...(note.kind === 'daily' ? {} : { title: text.title }) });
    },
    [note, saveText],
  );
  const autosave = useNoteAutosave({
    noteId,
    base: note && started ? { title: note.title, body: note.body, updatedAt: note.updatedAt } : null,
    enabled: editing && started,
    title,
    body,
    save,
    check: checkText,
  });

  const shownBody = editing ? body : (note?.body ?? '');
  const outline = useMemo(() => noteOutline(shownBody), [shownBody]);
  const connections = useNoteConnections(note, shownBody);

  // ?h=Heading (a [[Note#Heading]] link): the reading view goes there once it is drawn.
  const heading = params.get('h');
  useEffect(() => {
    if (!heading || !note || editing) return;
    const timer = setTimeout(() => scrollToHeading(reader.current, heading), 120);
    return () => clearTimeout(timer);
  }, [editing, heading, note, reader]);

  const dropEditParam = useCallback(() => {
    if (!params.get('edit')) return;
    const next = new URLSearchParams(params);
    next.delete('edit');
    setParams(next, { replace: true });
  }, [params, setParams]);

  const finish = useCallback(async () => {
    await autosave.flush();
    setEditing(false);
    dropEditParam();
  }, [autosave, dropEditParam]);

  /** Ctrl/⌘+click on a [[link]] in the editor: it opens (the text is saved on the way out). */
  const followLink = useCallback(
    (link: WikiLink) => {
      const resolved = resolveLink(connections.world, link);
      switch (resolved.kind) {
        case 'note':
          navigate(resolved.path);
          return;
        case 'row':
          navigate(resolved.row.path);
          return;
        case 'ghost':
          void createLinked(resolved.title, note);
          return;
        case 'heading': {
          const target = outline.find((item) => item.text.toLocaleLowerCase('tr') === resolved.heading.toLocaleLowerCase('tr'));
          if (target) editor.current?.jumpTo(target.from);
          return;
        }
        case 'missing':
          showToast('Bu bağlantının gösterdiği kayıt artık yok.', 'info');
      }
    },
    [connections.world, createLinked, editor, navigate, note, outline],
  );

  const jump = useCallback(
    (item: OutlineItem, index: number) => {
      if (editing && view !== 'preview') editor.current?.jumpTo(item.from);
      else scrollToHeading(reader.current, item.text, index);
    },
    [editing, editor, reader, view],
  );

  /** An earlier version back: what is being written goes first (it becomes a version too), then the editor takes the old text. */
  const restore = useCallback(
    async (snapshot: NoteSnapshot) => {
      if (!note) return;
      if (editing) await autosave.flush();
      await restoreSnapshot.mutateAsync(snapshot.id);
      const text = { title: daily ? note.title : snapshot.title, body: snapshot.body };
      if (editing) {
        autosave.adopt(text);
        setTitle(text.title);
        setBody(text.body);
      }
      showToast('Sürüm geri yüklendi. Notun önceki hali de sürümlerde duruyor.', 'success');
    },
    [autosave, daily, editing, note, restoreSnapshot],
  );

  /**
   * The text rewritten on the student's word — corrections accepted, tasks
   * taken out of its lines — leaving a version; the editor, when open, takes it.
   */
  const rewrite = useCallback(
    async (next: string, reason: 'assistant' | 'tasks') => {
      if (!note) return;
      if (editing) await autosave.flush();
      await writeBody.mutateAsync({ id: note.id, body: next, reason });
      if (editing) {
        autosave.adopt({ title, body: next });
        setBody(next);
      }
    },
    [autosave, editing, note, title, writeBody],
  );

  /**
   * A block from outside the text — a quote from a PDF, a sketch — put in:
   * at the cursor while writing, else at the end of the note (saved at once).
   */
  const appendBlock = useCallback(
    async (block: string) => {
      if (!note) return;
      if (editing && editor.current) {
        editor.current.insertBlock(block);
        return;
      }
      const next = `${note.body.trimEnd()}${note.body.trim() ? '\n\n' : ''}${block}\n`;
      await saveText.mutateAsync({ id: note.id, body: next, ...(note.kind === 'daily' ? {} : { title: note.title }) });
      showToast('Nota eklendi.', 'success');
    },
    [editing, editor, note, saveText],
  );

  /** "Değerlendirmeye gönder": the note, as sentences, into the check-in being written. */
  const sendToCheckin = useCallback(async () => {
    if (editing) await autosave.flush();
    const text = checkinTextOf(shownBody, CHECKIN_MAX_LENGTH);
    if (text.length < 10) {
      showToast('Gönderilecek kadar yazı yok: önce günün notunu doldur.', 'info');
      return;
    }
    prefillCheckin(text);
    navigate(paths.checkIn);
  }, [autosave, editing, navigate, shownBody]);

  const taskLineCount = useMemo(() => findTaskLines(shownBody, note?.dailyDate ?? today).length, [note?.dailyDate, shownBody, today]);

  /** `[[Not#` in the editor: that note's headings and its blocks with an id ('' = the note being written). */
  const parts = useCallback(
    (title: string): NoteParts | null => {
      const text = title ? connections.world.notesByKey.get(noteLinkKey(title))?.body : body;
      if (text === undefined) return null;
      return {
        headings: noteOutline(text).map((item) => item.text),
        blocks: noteBlocks(text).flatMap((block) => (block.id ? [{ id: block.id, preview: block.text.replace(/\s*\^[\w-]+\s*$/, '').replace(/\s+/g, ' ').slice(0, 60) }] : [])),
      };
    },
    [body, connections.world.notesByKey],
  );

  const dailyDate = note?.dailyDate ?? null;
  const days = useMemo(() => (dailyDate ? neighbourDays(notes.data ?? [], dailyDate) : null), [dailyDate, notes.data]);

  return {
    noteId,
    today,
    note,
    daily,
    isLoading: query.isPending,
    error: query.isError ? describeError(query.error) : null,
    retry: () => void query.refetch(),
    places: places.data,
    actions,

    editing,
    startEditing: () => setEditing(true),
    finish: () => void finish(),
    view,
    setView,
    title,
    setTitle,
    body,
    setBody,
    autosave,
    saveNow: () => void autosave.flush(),
    draft,
    restoreDraft: () => {
      if (!draft) return;
      if (!daily) setTitle(draft.title);
      setBody(draft.body);
      setDraft(null);
      showToast('Kaydedilmemiş değişiklikler geri geldi.', 'success');
    },
    dismissDraft: () => {
      dropNoteDraft(noteId);
      setDraft(null);
    },

    outline,
    jump,
    followLink,
    connections,
    days,
    star: (target: Note) => actions.star([target], target.starredAt === null),
    /** The note as it reads now: the editor's text while writing. */
    current: { title: editing && !daily ? title : (note?.title ?? ''), body: shownBody },
    restore,
    rewrite,
    sendToCheckin: () => void sendToCheckin(),
    appendBlock: (block: string) => void appendBlock(block).catch((error: unknown) => showToast(describeError(error).message, 'danger')),
    livePreview,
    setLivePreview: (on: boolean) => {
      setLivePreviewState(on);
      localStore.set(LIVE_PREVIEW_KEY, on);
    },
    parts,
    taskLineCount,
  };
}

export type NotePageModel = ReturnType<typeof useNotePage>;
