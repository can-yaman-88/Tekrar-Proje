import { isStudyNote, matchesNote, type Note, NoteGlyph, NoteOriginBadge, notePreview, placeOfNote, useNotes } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { Button, Dialog, EmptyState, Skeleton, ToggleChip } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { Search, StickyNote } from 'lucide-react';
import { useMemo, useState } from 'react';

const MAX_SHOWN = 80;

/**
 * "Notlarımdan ekle": notes of the library — answers kept, the student's own
 * — ticked into the question, apart from the files. The assistant reads each
 * note's text whole (no scanning: a note is text).
 */
export function NotePickerDialog({
  open,
  onClose,
  pickedIds,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  /** Notes already in the question: shown ticked. */
  pickedIds: readonly string[];
  onPick: (notes: Note[]) => void;
}) {
  const notes = useNotes();
  const [query, setQuery] = useState('');
  const [courseId, setCourseId] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(pickedIds));
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setPicked(new Set(pickedIds));
      setQuery('');
    }
  }
  // A MAS project's notes are the project's: the study assistant's picker leaves them out, as it leaves the project's files.
  const all = useMemo(() => (notes.data ?? []).filter(isStudyNote), [notes.data]);
  const courses = useMemo(() => {
    const seen = new Map<string, string>();
    for (const note of all) if (note.courseId && note.courseName) seen.set(note.courseId, note.courseName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  }, [all]);
  const shown = useMemo(
    () => all.filter((note) => (courseId === 'all' || note.courseId === courseId) && matchesNote(note, query)),
    [all, courseId, query],
  );
  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Notlarımdan ekle"
      description="Seçtiğin notları asistan bu soruda okur: kaydettiğin cevaplar ve kendi notların."
      size="lg"
      flush
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            icon={StickyNote}
            onClick={() => {
              onPick(all.filter((note) => picked.has(note.id)));
              onClose();
            }}
          >
            {picked.size > 0 ? `${picked.size} notu ekle` : 'Ekle'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 border-b border-border px-5 py-3">
        <label className="flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-3 focus-within:border-primary">
          <Search className="size-4 text-fg-subtle" aria-hidden />
          <span className="sr-only">Ara</span>
          <input
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Notun adı ya da içinde geçen bir söz…"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          />
        </label>
        {courses.length > 1 ? (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            <ToggleChip selected={courseId === 'all'} onClick={() => setCourseId('all')}>
              Tümü
            </ToggleChip>
            {courses.map(([id, name]) => (
              <ToggleChip key={id} selected={courseId === id} onClick={() => setCourseId(id)}>
                {name}
              </ToggleChip>
            ))}
          </div>
        ) : null}
      </div>
      <div className="max-h-[55dvh] overflow-y-auto px-3 py-2">
        {notes.isPending ? (
          <div className="space-y-2 p-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={StickyNote}
            title={all.length === 0 ? 'Henüz not yok' : 'Eşleşen not yok'}
            message={all.length === 0 ? 'Bir cevabın altındaki “Not olarak kaydet” ile ya da Dosyalar’daki “Yeni not” ile not ekleyebilirsin.' : 'Başka bir sözle ara.'}
            className="py-8"
          />
        ) : (
          <ul className="space-y-0.5">
            {shown.slice(0, MAX_SHOWN).map((note) => {
              const checked = picked.has(note.id);
              return (
                <li key={note.id} className={cn('flex items-start gap-3 rounded-lg px-2 py-2', checked ? 'bg-primary-muted/50' : 'hover:bg-surface-hover')}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(note.id)} aria-label={`${note.title} seç`} className="mt-3 size-4 shrink-0 accent-primary" />
                  <button type="button" onClick={() => toggle(note.id)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                    <NoteGlyph />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">{note.title}</span>
                      <span className="block truncate text-xs text-fg-muted">{placeOfNote(note)}</span>
                      <span className="mt-0.5 line-clamp-1 block text-xs text-fg-subtle">
                        <MathText>{notePreview(note.body, 140, note.title)}</MathText>
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        <NoteOriginBadge origin={note.origin} />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {shown.length > MAX_SHOWN ? <li className="px-2 py-2 text-xs text-fg-muted">… {shown.length - MAX_SHOWN} not daha; aramayı daralt.</li> : null}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
