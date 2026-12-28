import { useLibraryPlaces } from '@entities/attachment';
import { noteProjectsReady, useNotes } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { notesPath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { Button, Skeleton } from '@shared/ui';
import { ChevronRight, Plus, StickyNote } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useNoteActions } from '../model/useNoteActions';
import { NewNoteDialog, type NewNoteRequest, NoteMoveDialog, RenameNoteDialog } from './NoteDialogs';
import { NoteList } from './NoteViews';

const SHOWN = 8;

export interface ProjectNotesProps {
  projectId: string;
  /** On a page's screen: that page's notes only, and a new note goes on the page. */
  pageId?: string | null;
}

/**
 * "Notlar" in a MAS project's room or on one of its pages: the notes that sit
 * there, as a topic's page lists its notes. "Yeni not" starts one here from a
 * template; a note written elsewhere comes here with "Başka yere taşı".
 */
function OpenProjectNotes({ projectId, pageId = null }: ProjectNotesProps) {
  const today = useToday();
  const notes = useNotes();
  const places = useLibraryPlaces(today);
  const actions = useNoteActions();
  const [request, setRequest] = useState<NewNoteRequest | null>(null);
  const mine = useMemo(
    () => (notes.data ?? []).filter((note) => note.projectId === projectId && note.archivedAt === null && (pageId === null || note.projectPageId === pageId)),
    [notes.data, pageId, projectId],
  );
  // A database without note projects (db push pending) has none to list or write.
  if (noteProjectsReady() === false) return null;

  return (
    <section aria-labelledby={`project-notes-${pageId ?? projectId}`} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StickyNote className="size-[18px] text-fg-muted" aria-hidden />
        <h2 id={`project-notes-${pageId ?? projectId}`} className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Notlar <span className="text-fg-muted">· {mine.length}</span>
        </h2>
        <Button
          size="sm"
          variant="secondary"
          icon={Plus}
          className="ml-auto"
          onClick={() => setRequest({ place: { courseId: null, topicId: null, projectId, projectPageId: pageId } })}
        >
          Yeni not
        </Button>
      </div>
      {notes.isPending ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : mine.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-4 text-xs text-fg-muted">
          {pageId ? 'Bu sayfanın notu yok.' : 'Bu projenin notu yok.'} “Yeni not” ile bir şablonla başla ya da bir notu “Başka yere taşı” ile buraya getir.
        </p>
      ) : (
        <div className="neon-panel overflow-hidden">
          <NoteList notes={mine.slice(0, SHOWN)} today={today} actions={actions} compact placeLabel={pageId ? undefined : (note) => note.projectPageTitle} />
        </div>
      )}
      {mine.length > SHOWN ? (
        <Link to={notesPath({ course: `project:${projectId}` })} className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-primary">
          Tüm notlar ({mine.length})
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : null}
      <NewNoteDialog request={request} actions={actions} onClose={() => setRequest(null)} />
      <NoteMoveDialog actions={actions} places={places.data} />
      <RenameNoteDialog actions={actions} />
    </section>
  );
}

/** With Notlar turned off in Ayarlar there is no such list: its notes open on a page of Notlar. */
export function ProjectNotes(props: ProjectNotesProps) {
  return useModuleOpen('notes') ? <OpenProjectNotes {...props} /> : null;
}
