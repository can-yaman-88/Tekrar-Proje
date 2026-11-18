import { linkTitle, noteLinkKey, type NoteRowKind, rowLinkText, type WikiLink } from '@domain/note-links';
import type { Mentionables } from '@entities/assistant';
import { dailyLabel, type LinkTarget, type Note, NOTE_KIND_LABEL, notesByLinkKey, placeOfNote } from '@entities/note';
import { coursePath, examPath, filePath, notebookPath, notePath, taskPath, topicPath } from '@shared/config';

/** A row of the app a [[link]] can point at, with where it opens. */
export interface LinkRow {
  kind: NoteRowKind;
  id: string;
  label: string;
  detail: string;
  path: string;
}

/** Everything a note's [[links]] can mean: the notes by title, and the student's rows by id. */
export interface LinkWorld {
  targets: LinkTarget[];
  notesByKey: Map<string, Note>;
  rows: Map<string, LinkRow>;
}

/** What one [[link]] points at now. */
export type ResolvedLink =
  | { kind: 'note'; note: Note; path: string }
  | { kind: 'ghost'; title: string }
  | { kind: 'heading'; heading: string }
  | { kind: 'row'; row: LinkRow }
  /** A row that is gone, or was never the student's: drawn as its words. */
  | { kind: 'missing'; label: string };

const short = (text: string, max = 70): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** What [[ offers and how each link of a note is read — built once from the notes and the @/# lists. */
export function buildLinkWorld(notes: readonly Note[], source: Mentionables | undefined): LinkWorld {
  const courseName = new Map((source?.courses ?? []).map((course) => [course.id, course.name]));
  const topicById = new Map((source?.topics ?? []).map((topic) => [topic.id, topic]));
  const topicLine = (topicId: string | null) => {
    const topic = topicId ? topicById.get(topicId) : undefined;
    return topic ? `${courseName.get(topic.courseId) ?? ''} › ${topic.title}` : '';
  };
  const rows = new Map<string, LinkRow>();
  const add = (row: LinkRow) => rows.set(row.id, row);

  for (const course of source?.courses ?? []) add({ kind: 'course', id: course.id, label: course.name, detail: course.code ?? 'ders', path: coursePath(course.id) });
  for (const topic of source?.topics ?? []) {
    add({
      kind: 'topic',
      id: topic.id,
      label: topic.title,
      detail: `${courseName.get(topic.courseId) ?? 'konu'}${topic.week === null ? '' : ` · ${topic.week}. hafta`}`,
      path: topicPath(topic.id),
    });
  }
  for (const exam of source?.exams ?? []) {
    add({ kind: 'exam', id: exam.id, label: exam.title, detail: `${courseName.get(exam.courseId) ?? 'sınav'} · ${exam.date}`, path: examPath(exam.id) });
  }
  for (const task of source?.tasks ?? []) add({ kind: 'task', id: task.id, label: task.title, detail: `${topicLine(task.topicId) || 'görev'} · ${task.dueDate}`, path: taskPath(task.id) });
  for (const mistake of source?.mistakes ?? []) {
    add({
      kind: 'mistake',
      id: mistake.id,
      label: short(mistake.body),
      detail: `hata defteri · ${topicLine(mistake.topicId)}${mistake.resolved ? ' · çözüldü' : ''}`,
      path: topicById.has(mistake.topicId) ? topicPath(mistake.topicId) : notebookPath('mistakes'),
    });
  }
  for (const file of source?.attachments ?? []) {
    add({ kind: 'file', id: file.id, label: file.title, detail: `dosya · ${file.topicId ? topicLine(file.topicId) : file.courseId ? (courseName.get(file.courseId) ?? '') : 'Genel'}`, path: filePath(file.id) });
  }

  const noteTargets: LinkTarget[] = notes
    .filter((note) => !note.archivedAt)
    .map((note) => ({
      kind: 'note' as const,
      id: note.id,
      label: note.title,
      detail: note.kind === 'daily' && note.dailyDate ? `${NOTE_KIND_LABEL.daily} · ${dailyLabel(note.dailyDate)}` : `${note.kind === 'general' ? 'not' : NOTE_KIND_LABEL[note.kind]} · ${placeOfNote(note)}`,
      insert: linkTitle(note.title),
    }));
  // Open tasks and open mistakes first: those are what a note is written about.
  const rowTargets: LinkTarget[] = [...rows.values()]
    .filter((row) => row.kind !== 'task' || (source?.tasks.find((task) => task.id === row.id)?.status ?? 'pending') !== 'completed')
    .sort((a, b) => Number(a.detail.endsWith('çözüldü')) - Number(b.detail.endsWith('çözüldü')))
    .map((row) => ({ kind: row.kind, id: row.id, label: row.label, detail: row.detail, insert: rowLinkText(row.kind, row.id, row.label).slice(2, -2) }));

  return { targets: [...noteTargets, ...rowTargets], notesByKey: notesByLinkKey(notes), rows };
}

/** What a [[link]] points at in this world. */
export function resolveLink(world: LinkWorld, link: WikiLink): ResolvedLink {
  if (link.kind === 'heading') return { kind: 'heading', heading: link.heading ?? '' };
  if (link.kind === 'note') {
    const note = world.notesByKey.get(link.key ?? noteLinkKey(link.target));
    return note ? { kind: 'note', note, path: notePath(note.id, { heading: link.heading }) } : { kind: 'ghost', title: link.target };
  }
  const row = world.rows.get(link.target);
  return row && row.kind === link.kind ? { kind: 'row', row } : { kind: 'missing', label: link.alias ?? link.target };
}
