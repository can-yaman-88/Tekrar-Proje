import { type Note, NoteTypeBadge, noteDisplayTitle, useNotes } from '@entities/note';
import { NoteEditor, SaveStatus } from '@features/note-editor';
import { NoteReader, useLinkWorld } from '@features/note-links';
import { notePath } from '@shared/config';
import { Button, Card, Dialog, IconButton, Skeleton, TextField } from '@shared/ui';
import { ArrowLeftRight, Check, ExternalLink, PencilLine, X } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useBesideNote } from '../model/useBesideNote';

/** The second note of a split view: read beside the first, or written there with its own autosave. */
export function BesidePane({ noteId, onClose, onSwap }: { noteId: string; onClose: () => void; onSwap: () => void }) {
  const beside = useBesideNote(noteId);
  const world = useLinkWorld();
  const { note } = beside;
  if (beside.loading) return <Skeleton className="h-96 w-full" />;
  if (!note) {
    return (
      <Card className="p-4 text-sm text-fg-muted">
        Bu not bulunamadı.{' '}
        <button type="button" onClick={onClose} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
          Kapat
        </button>
      </Card>
    );
  }
  return (
    <Card className="flex min-w-0 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <NoteTypeBadge kind={note.kind} />
        <Link to={notePath(note.id)} className="min-w-0 flex-1 truncate font-semibold text-fg hover:text-primary" title="Kendi sayfasında aç">
          {noteDisplayTitle(note)}
        </Link>
        {beside.editing ? <SaveStatus state={beside.autosave.state} problem={beside.autosave.problem} /> : null}
        {beside.editing ? (
          <Button size="sm" icon={Check} onClick={() => void beside.finish()}>
            Bitti
          </Button>
        ) : note.kind === 'canvas' ? null : (
          <Button size="sm" variant="secondary" icon={PencilLine} onClick={beside.startEditing}>
            Yaz
          </Button>
        )}
        <IconButton size="sm" icon={ArrowLeftRight} label="Yer değiştir" onClick={onSwap} />
        <Link to={notePath(note.id)} aria-label="Kendi sayfasında aç">
          <IconButton size="sm" icon={ExternalLink} label="Kendi sayfasında aç" />
        </Link>
        <IconButton size="sm" icon={X} label="Yan notu kapat" onClick={onClose} />
      </div>
      {beside.editing ? (
        <Suspense fallback={<Skeleton className="m-4 h-[50dvh]" />}>
          <NoteEditor value={beside.body} onChange={beside.setBody} onSave={() => void beside.autosave.flush()} targets={world.targets} onFollowLink={() => undefined} autoFocus />
        </Suspense>
      ) : (
        <div className="min-w-0 px-4 py-4 sm:px-7">
          {note.body.trim() ? <NoteReader body={note.body} world={world} source={note} /> : <p className="text-sm text-fg-muted italic">Boş not.</p>}
        </div>
      )}
    </Card>
  );
}

/** "Yanına aç…": a note picked by its name to open beside this one. */
export function BesidePicker({ current, onPick, onClose }: { current: Note; onPick: (id: string) => void; onClose: () => void }) {
  const notes = useNotes();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
    const all = (notes.data ?? []).filter((note) => note.id !== current.id && !note.archivedAt);
    // The same topic's notes first: a concept note beside its Feynman sheet.
    const ranked = [...all].sort((a, b) => Number(b.topicId !== null && b.topicId === current.topicId) - Number(a.topicId !== null && a.topicId === current.topicId));
    return ranked.filter((note) => words.every((word) => note.title.toLocaleLowerCase('tr').includes(word))).slice(0, 12);
  }, [current.id, current.topicId, notes.data, query]);
  return (
    <Dialog open onClose={onClose} title="Yanına aç" description="İki not yan yana: biri okunurken öbürü yazılabilir (Kavram ↔ Feynman).">
      <div className="space-y-2">
        <TextField label="Not ara" hideLabel value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Notun adı…" data-autofocus />
        <ul className="max-h-80 overflow-y-auto">
          {shown.map((note) => (
            <li key={note.id}>
              <button type="button" onClick={() => onPick(note.id)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-hover">
                <NoteTypeBadge kind={note.kind} />
                <span className="min-w-0 flex-1 truncate text-fg">{noteDisplayTitle(note)}</span>
                {note.topicId !== null && note.topicId === current.topicId ? <span className="text-xs text-primary">aynı konu</span> : null}
              </button>
            </li>
          ))}
          {shown.length === 0 ? <li className="px-3 py-4 text-sm text-fg-muted">Not bulunamadı.</li> : null}
        </ul>
      </div>
    </Dialog>
  );
}
