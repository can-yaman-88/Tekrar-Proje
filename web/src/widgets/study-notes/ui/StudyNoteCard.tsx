import { NOTE_KIND_LABEL, noteTemplate, studyDay, useNotes } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import type { Task } from '@entities/task';
import { useNoteActions } from '@features/file-library';
import { NoteReader, useLinkWorld } from '@features/note-links';
import { notePath } from '@shared/config';
import { Button, Card, CardHeader, SegmentedControl } from '@shared/ui';
import { BookOpen, Columns2, NotebookPen, PencilLine, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { type StudyKind, studyKindsOf, studyNoteOf } from '../model/studyNote';

const TITLE: Record<StudyKind, string> = { concept: 'Konunun kavram notu', feynman: 'Feynman kağıdın' };
const EMPTY: Record<StudyKind, string> = {
  concept: 'Bu konunun kavram notu yok. Tanım, sezgi, formül ve sık yapılan hatalarla bir şablondan başla.',
  feynman: 'Bu konunun Feynman kağıdı yok. Konuyu bir yeni başlayana anlatır gibi yaz; boşlukları sonra asistan bulur.',
};

/**
 * A Concepts or Feynman task opens with its note beside it: the topic's
 * concept note or Feynman sheet as it reads, ready to write — or, when there
 * is none yet, made from its template on the task.
 */
function OpenStudyNoteCard({ task }: { task: Task }) {
  const kinds = studyKindsOf(task);
  const notes = useNotes();
  const world = useLinkWorld();
  const actions = useNoteActions();
  const [shown, setShown] = useState<StudyKind>(kinds[0] ?? 'concept');
  const note = useMemo(() => studyNoteOf(notes.data ?? [], task, shown), [notes.data, shown, task]);
  const other = useMemo(() => (shown === 'concept' ? studyNoteOf(notes.data ?? [], task, 'feynman') : studyNoteOf(notes.data ?? [], task, 'concept')), [notes.data, shown, task]);
  if (kinds.length === 0) return null;

  const write = () => {
    const template = noteTemplate(shown);
    const context = { date: studyDay(), courseName: task.course.name, topicTitle: task.topic.title };
    void actions.createNote({
      title: template.title(context),
      body: template.body(context),
      kind: shown,
      tags: template.tags,
      place: { courseId: task.course.id, topicId: task.topic.id, taskId: task.id },
      open: true,
      edit: true,
    });
  };

  return (
    <Card>
      <CardHeader
        icon={shown === 'concept' ? BookOpen : NotebookPen}
        title={TITLE[shown]}
        description={note ? `${NOTE_KIND_LABEL[note.kind]} · ${note.taskId === task.id ? 'bu göreve bağlı' : 'konunun notu'}` : undefined}
        actions={
          kinds.length > 1 ? (
            <SegmentedControl<StudyKind>
              label="Not"
              value={shown}
              onChange={setShown}
              options={[
                { value: 'concept', label: 'Kavram' },
                { value: 'feynman', label: 'Feynman' },
              ]}
            />
          ) : undefined
        }
      />
      <div className="px-4 pb-4">
        {note ? (
          <>
            <div className="max-h-[26rem] overflow-y-auto rounded-xl border border-border px-4 py-4">
              {note.body.trim() ? <NoteReader body={note.body} world={world} source={note} compact /> : <p className="text-sm text-fg-muted italic">Not boş.</p>}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to={notePath(note.id, { edit: true })}>
                <Button size="sm" variant="secondary" icon={PencilLine}>
                  Yaz
                </Button>
              </Link>
              <Link to={notePath(note.id)}>
                <Button size="sm" variant="secondary">
                  Not sayfasında aç
                </Button>
              </Link>
              {other ? (
                <Link to={notePath(note.id, { beside: other.id })}>
                  <Button size="sm" variant="ghost" icon={Columns2}>
                    {shown === 'concept' ? 'Feynman kağıdıyla yan yana' : 'Kavram notuyla yan yana'}
                  </Button>
                </Link>
              ) : null}
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-center">
            <p className="mb-3 text-sm text-fg-muted">{EMPTY[shown]}</p>
            <Button variant="secondary" size="sm" icon={Plus} onClick={write} loading={actions.creating}>
              {shown === 'concept' ? 'Kavram notunu yaz' : 'Feynman kağıdını yaz'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** With Notlar turned off in Ayarlar there is no such list: its notes open on a page of Notlar. */
export function StudyNoteCard(props: { task: Task }) {
  return useModuleOpen('notes') ? <OpenStudyNoteCard {...props} /> : null;
}
