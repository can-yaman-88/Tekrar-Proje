import type { FolderRef, LibraryFilter, LibraryPlaces, LibrarySort } from '@entities/attachment';
import { matchesNote, type Note } from '@entities/note';

/** The notes a folder holds, all the way down — the same places as its files. */
export function notesInFolder(notes: readonly Note[], folder: FolderRef, places: LibraryPlaces): Note[] {
  switch (folder.kind) {
    case 'root':
    case 'notes':
      return [...notes];
    case 'course':
      return notes.filter((note) => note.courseId === folder.id);
    case 'topic':
      return notes.filter((note) => note.topicId === folder.id);
    case 'exam': {
      const exam = places.exams.find((row) => row.id === folder.id);
      if (!exam) return [];
      const topics = new Set(exam.topicIds);
      return notes.filter((note) => (note.topicId !== null && topics.has(note.topicId)) || (note.topicId === null && note.courseId === exam.courseId));
    }
    case 'general':
      return notes.filter((note) => note.courseId === null && note.projectId === null);
    case 'starred':
      return notes.filter((note) => note.starredAt !== null);
    case 'assistant':
      return notes.filter((note) => note.origin === 'assistant');
    case 'project':
      return notes.filter((note) => note.projectId === folder.id);
    case 'projectPage':
      return notes.filter((note) => note.projectPageId === folder.id);
  }
}

/** The library's course and star filters, and its search, applied to notes (a note has no file type or category). */
export function filterNotes(notes: readonly Note[], filter: LibraryFilter, query: string): Note[] {
  return notes.filter(
    (note) =>
      (filter.courseId === 'all' || (filter.courseId === 'none' ? note.courseId === null : note.courseId === filter.courseId)) &&
      (!filter.starred || note.starredAt !== null) &&
      matchesNote(note, query),
  );
}

const byName = (a: Note, b: Note): number => a.title.localeCompare(b.title, 'tr', { numeric: true, sensitivity: 'base' });
const byNewest = (a: Note, b: Note): number => b.updatedAt.localeCompare(a.updatedAt);

/** The library's order for notes: newest is the last changed; size is the length of the text. */
export function sortNotes(notes: readonly Note[], sort: LibrarySort): Note[] {
  const list = [...notes];
  switch (sort) {
    case 'oldest':
      return list.sort((a, b) => -byNewest(a, b));
    case 'name':
      return list.sort((a, b) => byName(a, b) || byNewest(a, b));
    case 'name_desc':
      return list.sort((a, b) => byName(b, a) || byNewest(a, b));
    case 'largest':
      return list.sort((a, b) => b.body.length - a.body.length || byNewest(a, b));
    case 'smallest':
      return list.sort((a, b) => a.body.length - b.body.length || byNewest(a, b));
    case 'course':
      return list.sort(
        (a, b) =>
          Number(a.courseName === null) - Number(b.courseName === null) ||
          (a.courseName ?? '').localeCompare(b.courseName ?? '', 'tr') ||
          (a.topicWeek ?? 99) - (b.topicWeek ?? 99) ||
          byNewest(a, b),
      );
    default:
      return list.sort(byNewest);
  }
}
