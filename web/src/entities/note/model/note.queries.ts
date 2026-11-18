import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IsoDate } from '@contracts/enums.contract';
import { noteRepository } from '../data/note.repository';
import { cleanTags, type NewNote, type Note, type NoteChanges, type NotePlace, type QuizNote } from '../domain/note';
import type { OwnNoteTemplate, SavedNoteView } from '../domain/views';

export const noteKeys = {
  all: ['notes'] as const,
  list: ['notes', 'list'] as const,
  /** Every [[link]] of every note: under `all`, so any note write reads them again. */
  links: ['notes', 'links'] as const,
  one: (id: string) => ['notes', 'one', id] as const,
  quiz: (quizId: string) => ['notes', 'quiz', quizId] as const,
  /** A note's earlier versions: under `all`, so every write reads them again. */
  snapshots: (id: string) => ['notes', 'snapshots', id] as const,
  views: ['note-views'] as const,
  templates: ['note-templates'] as const,
};

/** One queue for every note write: written, then renamed, then deleted reaches the server in that order. */
const NOTE_SCOPE = { id: 'notes' } as const;

/**
 * Every note of the student, read once and filtered where it is shown: the
 * library, a topic, a task, the composer's # menu.
 */
export function useNotes() {
  return useQuery({ queryKey: noteKeys.list, queryFn: () => noteRepository.list(), staleTime: 30_000 });
}

/**
 * Every [[link]] between the student's notes and to their rows, as the
 * database read them on save: backlinks, ghosts, counts and orphans come
 * from here.
 */
export function useNoteLinks() {
  return useQuery({ queryKey: noteKeys.links, queryFn: () => noteRepository.links(), staleTime: 30_000 });
}

/** Opens the day's note, written from `body` when the day has none; resolves to its id. */
export function useEnsureDailyNote() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: NOTE_SCOPE,
    mutationFn: ({ date, body }: { date: IsoDate; body: string }) => noteRepository.ensureDaily(date, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.all }),
  });
}

/** One note, for its page: from the list when it is there, else read by id. */
export function useNote(id: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: noteKeys.one(id ?? 'none'),
    queryFn: () => noteRepository.get(id ?? ''),
    enabled: id !== null,
    initialData: () => queryClient.getQueryData<Note[]>(noteKeys.list)?.find((note) => note.id === id),
    initialDataUpdatedAt: () => queryClient.getQueryState(noteKeys.list)?.dataUpdatedAt,
  });
}

/** The notes of a topic (and of its tasks), or of one task: what its screen lists. */
export function useNotesOf(place: { topicId?: string | null; taskId?: string | null }) {
  const notes = useNotes();
  const { topicId = null, taskId = null } = place;
  const data = (notes.data ?? []).filter((note) => (taskId ? note.taskId === taskId : topicId ? note.topicId === topicId : false));
  return { ...notes, data };
}

type ListSnapshot = Note[] | undefined;

/** A write shown in the list at once and put back if the server says no. */
function useNoteWrite<TVariables>(mutationFn: (variables: TVariables) => Promise<void>, apply: (list: Note[], variables: TVariables) => Note[]) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: ListSnapshot }>({
    scope: NOTE_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: noteKeys.list });
      const snapshot = queryClient.getQueryData<Note[]>(noteKeys.list);
      if (snapshot) queryClient.setQueryData<Note[]>(noteKeys.list, apply(snapshot, variables));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(noteKeys.list, context.snapshot);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.all }),
  });
}

export const useCreateNote = () =>
  useNoteWrite(
    (note: NewNote) => noteRepository.create(note),
    (list) => list,
  );

/** A note's place as the list shows it at once after a move (names come with the next read). */
function movedTo(note: Note, place: NotePlace): Partial<Note> {
  const projectId = place.projectId ?? null;
  if (projectId || place.projectPageId) {
    return {
      courseId: null,
      courseName: null,
      courseColor: null,
      topicId: null,
      topicTitle: null,
      taskId: null,
      projectId,
      projectTitle: projectId === note.projectId ? note.projectTitle : null,
      projectColor: projectId === note.projectId ? note.projectColor : null,
      projectPageId: place.projectPageId ?? null,
      projectPageTitle: place.projectPageId === note.projectPageId ? note.projectPageTitle : null,
    };
  }
  return {
    topicId: place.topicId,
    courseId: place.topicId ? note.courseId : place.courseId,
    taskId: place.taskId ?? null,
    projectId: null,
    projectTitle: null,
    projectColor: null,
    projectPageId: null,
    projectPageTitle: null,
  };
}

export interface UpdateNotesVariables {
  ids: readonly string[];
  changes: NoteChanges;
}

export const useUpdateNotes = () =>
  useNoteWrite(
    ({ ids, changes }: UpdateNotesVariables) => noteRepository.update(ids, changes),
    (list, { ids, changes }) =>
      list.map((note) =>
        ids.includes(note.id)
          ? {
              ...note,
              ...(changes.title !== undefined ? { title: changes.title.replace(/\s+/g, ' ').trim() || note.title } : {}),
              ...(changes.body !== undefined ? { body: changes.body } : {}),
              ...(changes.starred !== undefined ? { starredAt: changes.starred ? new Date().toISOString() : null } : {}),
              ...(changes.kind !== undefined ? { kind: changes.kind } : {}),
              ...(changes.tags !== undefined ? { tags: cleanTags(changes.tags) } : {}),
              ...(changes.archived !== undefined ? { archivedAt: changes.archived ? new Date().toISOString() : null } : {}),
              ...(changes.properties !== undefined ? { properties: changes.properties } : {}),
              ...(changes.place ? movedTo(note, changes.place) : {}),
            }
          : note,
      ),
  );

export const useRemoveNotes = () =>
  useNoteWrite(
    (ids: readonly string[]) => noteRepository.remove(ids),
    (list, ids) => list.filter((note) => !ids.includes(note.id)),
  );

/** The notes the student wrote on a quiz's questions. */
export function useQuizNotes(quizId: string) {
  return useQuery({ queryKey: noteKeys.quiz(quizId), queryFn: () => noteRepository.quizNotes(quizId), staleTime: 60_000 });
}

export interface SaveQuizNoteVariables {
  messageId: string;
  quizId: string;
  questionId: string;
  body: string;
}

/** Writes one question's note (blank takes it away); the quiz's list shows it at once. */
export function useSaveQuizNote() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, SaveQuizNoteVariables, { snapshot: QuizNote[] | undefined }>({
    scope: { id: 'quiz-notes' },
    mutationFn: (variables) => noteRepository.saveQuizNote(variables),
    onMutate: async ({ quizId, questionId, body }) => {
      const key = noteKeys.quiz(quizId);
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<QuizNote[]>(key);
      const others = (snapshot ?? []).filter((note) => note.questionId !== questionId);
      queryClient.setQueryData<QuizNote[]>(
        key,
        body.trim() ? [...others, { questionId, body: body.trim(), updatedAt: new Date().toISOString() }] : others,
      );
      return { snapshot };
    },
    onError: (_error, { quizId }, context) => queryClient.setQueryData(noteKeys.quiz(quizId), context?.snapshot),
    onSettled: (_data, _error, { quizId }) => queryClient.invalidateQueries({ queryKey: noteKeys.quiz(quizId) }),
  });
}

export interface SaveNoteTextVariables {
  id: string;
  title?: string;
  body: string;
}

/**
 * The editor's save, every pause in typing: the note's own caches take the
 * text at once and only its links are read again — the whole list is read
 * again only when the title changed (the database may then rewrite links to
 * it in other notes).
 */
export function useSaveNoteText() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, SaveNoteTextVariables, { list: Note[] | undefined; one: Note | null | undefined }>({
    scope: NOTE_SCOPE,
    mutationFn: ({ id, title, body }) => noteRepository.update([id], title === undefined ? { body } : { title, body }),
    onMutate: async ({ id, title, body }) => {
      await Promise.all([queryClient.cancelQueries({ queryKey: noteKeys.list }), queryClient.cancelQueries({ queryKey: noteKeys.one(id) })]);
      const list = queryClient.getQueryData<Note[]>(noteKeys.list);
      const one = queryClient.getQueryData<Note | null>(noteKeys.one(id));
      const updatedAt = new Date().toISOString();
      const apply = (note: Note): Note => ({ ...note, body, updatedAt, ...(title !== undefined ? { title: title.replace(/\s+/g, ' ').trim() || note.title } : {}) });
      if (list) queryClient.setQueryData<Note[]>(noteKeys.list, list.map((note) => (note.id === id ? apply(note) : note)));
      if (one) queryClient.setQueryData<Note | null>(noteKeys.one(id), apply(one));
      return { list, one };
    },
    onError: (_error, { id }, context) => {
      if (context?.list) queryClient.setQueryData(noteKeys.list, context.list);
      if (context?.one) queryClient.setQueryData(noteKeys.one(id), context.one);
    },
    onSettled: (_data, error, { id, title }, snapshot) => {
      const before = snapshot?.one?.title ?? snapshot?.list?.find((note) => note.id === id)?.title;
      const renamed = title !== undefined && before !== undefined && title.replace(/\s+/g, ' ').trim() !== before;
      void queryClient.invalidateQueries({ queryKey: noteKeys.links });
      if (error || renamed) void queryClient.invalidateQueries({ queryKey: noteKeys.list });
    },
  });
}

/** A note's earlier versions, newest first. */
export function useNoteSnapshots(noteId: string | null) {
  return useQuery({
    queryKey: noteKeys.snapshots(noteId ?? 'none'),
    queryFn: () => noteRepository.snapshots(noteId ?? ''),
    enabled: noteId !== null,
    staleTime: 10_000,
  });
}

/** Brings an earlier version of a note back (the note as it stood stays as a version). */
export function useRestoreNoteSnapshot() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: NOTE_SCOPE,
    mutationFn: (snapshotId: string) => noteRepository.restoreSnapshot(snapshotId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.all }),
  });
}

export interface WriteNoteBodyVariables {
  id: string;
  body: string;
  reason: 'assistant' | 'tasks';
}

/** A note's text rewritten on the student's word — the assistant's corrections, tasks taken out — leaving a version. */
export function useWriteNoteBody() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, WriteNoteBodyVariables>({
    scope: NOTE_SCOPE,
    mutationFn: ({ id, body, reason }) => noteRepository.writeBody(id, body, reason),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.all }),
  });
}

/** The Feynman check of a note: read on demand, never cached (the note changes as it is fixed). */
export function useNoteReview() {
  return useMutation({
    mutationFn: ({ noteId, focus }: { noteId: string; focus: string | null }) => noteRepository.review(noteId, focus),
  });
}

/** The student's saved views of the notes page. */
export function useNoteViews() {
  return useQuery({ queryKey: noteKeys.views, queryFn: () => noteRepository.views(), staleTime: 60_000 });
}

export function useSaveNoteView() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (view: SavedNoteView) => noteRepository.saveView(view),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.views }),
  });
}

export function useRemoveNoteView() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => noteRepository.removeView(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.views }),
  });
}

/** The student's own note templates. */
export function useNoteTemplates() {
  return useQuery({ queryKey: noteKeys.templates, queryFn: () => noteRepository.templates(), staleTime: 60_000 });
}

export function useSaveNoteTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (template: OwnNoteTemplate) => noteRepository.saveTemplate(template),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.templates }),
  });
}

export function useRemoveNoteTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => noteRepository.removeTemplate(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: noteKeys.templates }),
  });
}

/** Ctrl+K's search over everything; a query under two letters asks nothing. */
export function useEverythingSearch(query: string) {
  const clean = query.trim();
  return useQuery({
    queryKey: ['search-everything', clean],
    queryFn: () => noteRepository.searchEverything(clean),
    enabled: clean.length >= 2,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
}
