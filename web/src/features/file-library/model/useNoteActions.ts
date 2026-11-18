import {
  dailyNoteBody,
  type Note,
  type NoteKind,
  type NoteOrigin,
  type NoteProperties,
  type NotePlace,
  studyDay,
  useCreateNote,
  useEnsureDailyNote,
  useRemoveNotes,
  useUpdateNotes,
} from '@entities/note';
import type { IsoDate } from '@contracts/enums.contract';
import { startOutsideAi } from '@entities/outside-ai';
import { assistantAskPath, notePath } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';

/** What a study shortcut asks the assistant about a note or several. */
export type NoteAskKind = 'check' | 'summary' | 'quiz' | 'cards' | 'ask';

/** "\"Carnot verimi\"" for one note, "3 not" for several. */
export function notesLabel(notes: readonly Pick<Note, 'title'>[]): string {
  const [only] = notes;
  return notes.length === 1 && only ? `"${only.title}"` : `${notes.length} not`;
}

export function noteAskText(kind: NoteAskKind, notes: readonly Pick<Note, 'title'>[]): string {
  const [only] = notes;
  const one = notes.length === 1 && only ? `"${only.title}"` : null;
  const subject = one ? `${one} notumu` : `Bu ${notes.length} notu`;
  const from = one ? `${one} notumdan` : `Bu ${notes.length} nottan`;
  switch (kind) {
    case 'check':
      return `${subject} kontrol et: yanlış, eksik ya da belirsiz olan yerleri söyle ve düzelt.`;
    case 'summary':
      return `${subject} kısaca özetle: ana fikirler, formüller ve sınavda dikkat edilecekler.`;
    case 'quiz':
      return `${from} 10 soruluk bir mini sınav hazırla.`;
    case 'cards':
      return `${from} kart çıkar: tanımlar, formüller ve dikkat edilecekler.`;
    case 'ask':
      return one ? `${one} notum hakkında: ` : 'Bu notlarım hakkında: ';
  }
}

/** "carnot-verimi.md": a note's own name when it leaves the app. */
function markdownName(note: Pick<Note, 'title'>): string {
  const base = note.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'not';
  return `${base}.md`;
}

export type NoteDialog = { kind: 'move'; notes: Note[] } | { kind: 'rename'; note: Note } | null;

/**
 * Everything that can be done with notes, one or several at a time: open,
 * star, move, rename, delete, download, ask the assistant about — and write
 * a new one where the student is.
 */
export function useNoteActions() {
  const navigate = useNavigate();
  const update = useUpdateNotes();
  const remove = useRemoveNotes();
  const create = useCreateNote();
  const ensureDaily = useEnsureDailyNote();
  const [dialog, setDialog] = useState<NoteDialog>(null);
  const onError = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);

  const change = useCallback(
    (notes: readonly Note[], changes: Parameters<typeof update.mutate>[0]['changes']) => {
      if (notes.length > 0) update.mutate({ ids: notes.map((note) => note.id), changes }, { onError });
    },
    [onError, update],
  );

  const removeMany = useCallback(
    async (notes: readonly Note[], after?: () => void) => {
      if (notes.length === 0) return;
      const confirmed = await confirmAction({
        title: notes.length === 1 ? 'Not silinsin mi?' : `${notes.length} not silinsin mi?`,
        message: `${notesLabel(notes)} silinecek; geri alınamaz.`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (!confirmed) return;
      remove.mutate(
        notes.map((note) => note.id),
        { onError, onSuccess: () => showToast(notes.length === 1 ? 'Not silindi.' : `${notes.length} not silindi.`, 'success') },
      );
      after?.();
    },
    [onError, remove],
  );

  /**
   * A new note, kept at once and opened on its page for writing. Returns its
   * id, or null when it could not be kept.
   */
  const createNote = useCallback(
    async (input: {
      title: string;
      body?: string;
      place: NotePlace;
      origin?: NoteOrigin;
      sourceMessageId?: string | null;
      kind?: Exclude<NoteKind, 'daily'>;
      tags?: readonly string[];
      open?: boolean;
      /** Opened for writing even with a template in it. */
      edit?: boolean;
    }): Promise<string | null> => {
      const id = crypto.randomUUID();
      try {
        await create.mutateAsync({
          id,
          title: input.title,
          body: input.body ?? '',
          origin: input.origin ?? 'own',
          place: input.place,
          sourceMessageId: input.sourceMessageId ?? null,
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.tags ? { tags: input.tags } : {}),
        });
      } catch (error) {
        onError(error);
        return null;
      }
      if (input.open) navigate(notePath(id, { edit: input.edit ?? (input.body ?? '').trim() === '' }));
      return id;
    },
    [create, navigate, onError],
  );

  /** The day's note (before 04:00 still yesterday's), written from its template the first time, opened for writing. */
  const openDaily = useCallback(
    async (date: IsoDate = studyDay()) => {
      try {
        const id = await ensureDaily.mutateAsync({ date, body: dailyNoteBody() });
        navigate(notePath(id, { edit: true }));
      } catch (error) {
        onError(error);
      }
    },
    [ensureDaily, navigate, onError],
  );

  return {
    dialog,
    closeDialog: () => setDialog(null),
    creating: create.isPending,
    openingDaily: ensureDaily.isPending,
    openDaily,
    archive: (notes: readonly Note[], on: boolean) => {
      change(notes, { archived: on });
      showToast(on ? `${notesLabel(notes)} arşive kaldırıldı.` : `${notesLabel(notes)} arşivden çıktı.`, 'success');
    },
    setKind: (note: Note, kind: Exclude<NoteKind, 'daily'>) => change([note], { kind }),
    setTags: (note: Note, tags: readonly string[]) => change([note], { tags }),
    setProperties: (note: Note, properties: NoteProperties) => change([note], { properties }),

    open: (note: Note) => navigate(notePath(note.id)),
    star: (notes: readonly Note[], on: boolean) => change(notes, { starred: on }),
    move: (notes: readonly Note[], place: NotePlace, label: string) => {
      change(notes, { place });
      setDialog(null);
      showToast(`${notesLabel(notes)} taşındı → ${label}`, 'success');
    },
    rename: (note: Note, title: string): string | null => {
      const clean = title.replace(/\s+/g, ' ').trim();
      if (!clean) return 'Bir ad yaz.';
      change([note], { title: clean });
      setDialog(null);
      return null;
    },
    remove: (notes: readonly Note[], after?: () => void) => void removeMany(notes, after),
    ask: (kind: NoteAskKind, notes: readonly Note[]) => {
      if (notes.length === 0) return;
      navigate(
        assistantAskPath(
          noteAskText(kind, notes),
          notes.slice(0, 10).map((note) => ({ kind: 'note' as const, id: note.id })),
          kind === 'quiz' || kind === 'cards' ? { needs: 'files' } : {},
        ),
      );
    },
    /** The same shortcut, to an outside AI over MCP. */
    askOutside: (kind: NoteAskKind, notes: readonly Note[]) => {
      if (notes.length === 0) return;
      const [only] = notes;
      startOutsideAi({
        text: kind === 'ask' ? `${notes.length === 1 && only ? `"${only.title}" notum` : 'Bu notlarım'} hakkında sorularım var; önce oku, sonra soruyu bana sor.` : noteAskText(kind, notes),
        refs: notes.slice(0, 10).map((note) => ({ kind: 'note' as const, id: note.id })),
        needs: kind === 'quiz' || kind === 'cards' ? 'files' : null,
      });
    },
    download: (note: Note) => {
      const url = URL.createObjectURL(new Blob([`# ${note.title}\n\n${note.body}\n`], { type: 'text/markdown;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = markdownName(note);
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    },
    copy: (note: Note) =>
      void navigator.clipboard.writeText(note.body).then(
        () => showToast('Notun metni kopyalandı.', 'success'),
        () => showToast('Kopyalanamadı; tarayıcı izin vermedi.', 'danger'),
      ),
    createNote,

    openMove: (notes: Note[]) => setDialog({ kind: 'move', notes }),
    openRename: (note: Note) => setDialog({ kind: 'rename', note }),
  };
}

export type NoteActions = ReturnType<typeof useNoteActions>;
