import { notesLinkingRow, useNoteLinks, useNotes } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { notePath } from '@shared/config';
import { Card, CardHeader } from '@shared/ui';
import { Link2, StickyNote } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';

export interface MentioningNotesProps {
  kind: 'topic' | 'task';
  id: string;
}

const SHOWN = 8;

/**
 * "Bu konudan bahseden notlar": every note whose text links this topic (or
 * task) with [[…]] — wherever the note itself sits — and the line it stands
 * on. Nothing when no note links here.
 */
function OpenMentioningNotes({ kind, id }: MentioningNotesProps) {
  const notes = useNotes();
  const links = useNoteLinks();
  const rows = useMemo(
    () => notesLinkingRow(kind, id, links.data ?? [], new Map((notes.data ?? []).map((note) => [note.id, note]))),
    [id, kind, links.data, notes.data],
  );
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader
        icon={Link2}
        title={kind === 'topic' ? 'Bu konudan bahseden notlar' : 'Bu görevden bahseden notlar'}
        description={`${rows.length} not [[bağlantı]] ile buraya işaret ediyor.`}
      />
      <ul className="space-y-1 px-3 pb-4">
        {rows.slice(0, SHOWN).map(({ note, contexts }) => (
          <li key={note.id}>
            <Link to={notePath(note.id)} className="block rounded-lg px-2 py-2 hover:bg-surface-hover">
              <span className="flex items-center gap-2 text-xs font-medium text-fg">
                <StickyNote className="size-4 shrink-0 text-warning" aria-hidden />
                <span className="truncate">{note.title}</span>
              </span>
              {contexts[0] ? (
                <span className="mt-0.5 block truncate pl-5.5 text-xs text-fg-muted">
                  {contexts[0].before}
                  <mark className="rounded bg-primary-muted px-0.5 text-fg">{contexts[0].match.replace(/^!?\[\[[^|\]]*\|?/, '').replace(/\]\]$/, '') || '…'}</mark>
                  {contexts[0].after}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN ? <p className="px-4 pb-4 text-xs text-fg-muted">ve {rows.length - SHOWN} not daha</p> : null}
    </Card>
  );
}

/** With Notlar turned off in Ayarlar there is no such list: its notes open on a page of Notlar. */
export function MentioningNotes(props: MentioningNotesProps) {
  return useModuleOpen('notes') ? <OpenMentioningNotes {...props} /> : null;
}
