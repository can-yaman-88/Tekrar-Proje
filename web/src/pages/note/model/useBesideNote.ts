import { NOTE_BODY_MAX, useNote, useSaveNoteText } from '@entities/note';
import { type NoteText, useNoteAutosave } from '@features/note-editor';
import { useCallback, useState } from 'react';

/**
 * The note open beside another (split view): read, or written in its own
 * editor with its own autosave — independent of the main note's.
 */
export function useBesideNote(noteId: string | null) {
  const query = useNote(noteId);
  const note = query.data ?? null;
  const saveText = useSaveNoteText();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [startedFor, setStartedFor] = useState<string | null>(null);
  if (note && editing && startedFor !== note.id) {
    setStartedFor(note.id);
    setTitle(note.title);
    setBody(note.body);
  }
  if (!editing && startedFor !== null) setStartedFor(null);

  const save = useCallback(
    async (text: NoteText) => {
      if (!note) return;
      await saveText.mutateAsync({ id: note.id, body: text.body, ...(note.kind === 'daily' ? {} : { title: text.title }) });
    },
    [note, saveText],
  );
  const autosave = useNoteAutosave({
    noteId: noteId ?? 'none',
    base: note && startedFor === note.id ? { title: note.title, body: note.body, updatedAt: note.updatedAt } : null,
    enabled: editing && startedFor !== null,
    title,
    body,
    save,
    check: (text) => (text.body.length > NOTE_BODY_MAX ? 'Not çok uzun.' : !text.title.trim() ? 'Nota bir ad ver.' : null),
  });

  return {
    note,
    loading: query.isPending && noteId !== null,
    editing,
    startEditing: () => setEditing(true),
    finish: async () => {
      await autosave.flush();
      setEditing(false);
    },
    body: editing ? body : (note?.body ?? ''),
    setBody,
    autosave,
  };
}
