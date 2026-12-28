import { useLibraryPlaces } from '@entities/attachment';
import { useNotes } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { filesPath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { Button, buttonStyles, Card, CardHeader, Skeleton } from '@shared/ui';
import { ChevronRight, Plus, StickyNote } from 'lucide-react';
import { Link } from 'react-router';
import { useNoteActions } from '../model/useNoteActions';
import { NoteMoveDialog, RenameNoteDialog } from './NoteDialogs';
import { NoteList } from './NoteViews';

export interface NotesSectionProps {
  topicId: string;
  /** On a task's page: that task's notes first, then the rest of the topic's. */
  taskId?: string | null;
  taskTitle?: string | null;
  /** The topic's course: a new note's place, and the folder "Tümü" opens. */
  courseId: string | null;
  title?: string;
}

/**
 * "Notlar": the notes on a topic — answers the student kept from the
 * assistant, their own writing, a quiz's notes — in a list of their own, apart
 * from the topic's files. "Yeni not" writes one here and opens it.
 */
function OpenNotesSection({ topicId, taskId = null, taskTitle = null, courseId, title = 'Notlar' }: NotesSectionProps) {
  const today = useToday();
  const notes = useNotes();
  const places = useLibraryPlaces(today);
  const actions = useNoteActions();
  const mine = (notes.data ?? []).filter((note) => note.topicId === topicId);
  const ordered = taskId ? [...mine.filter((note) => note.taskId === taskId), ...mine.filter((note) => note.taskId !== taskId)] : mine;

  const writeNew = () =>
    void actions.createNote({
      title: taskTitle ? `${taskTitle} — notlarım` : 'Yeni not',
      place: { courseId, topicId, taskId },
      open: true,
    });

  return (
    <Card>
      <CardHeader
        icon={StickyNote}
        title={ordered.length > 0 ? `${title} · ${ordered.length}` : title}
        actions={
          <Button size="sm" variant="secondary" icon={Plus} loading={actions.creating} onClick={writeNew}>
            Yeni not
          </Button>
        }
      />
      <div className="border-t border-border px-2 py-2">
        {notes.isPending ? (
          <div className="space-y-2 px-2 py-1">
            <Skeleton className="h-11 w-full" />
          </div>
        ) : ordered.length === 0 ? (
          <p className="px-3 py-3 text-xs text-fg-muted">
            Henüz not yok. Asistanın bir cevabının altındaki <span className="font-medium text-fg">“Not olarak kaydet”</span> ile ya da “Yeni not” ile
            kendi notunu buraya ekleyebilirsin; notlar dosyalardan ayrı tutulur ve asistana # ile verilir.
          </p>
        ) : (
          <NoteList notes={ordered.slice(0, 8)} today={today} actions={actions} compact />
        )}
      </div>
      {ordered.length > 8 ? (
        <div className="border-t border-border px-4 py-2">
          <Link to={filesPath(`topic:${topicId}`)} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
            Tüm notlar ({ordered.length})
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      ) : null}
      <NoteMoveDialog actions={actions} places={places.data} />
      <RenameNoteDialog actions={actions} />
    </Card>
  );
}

/** With Notlar turned off in Ayarlar there is no such list: its notes open on a page of Notlar. */
export function NotesSection(props: NotesSectionProps) {
  return useModuleOpen('notes') ? <OpenNotesSection {...props} /> : null;
}
