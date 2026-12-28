import {
  ATTACHMENT_CATEGORIES,
  ATTACHMENT_QUOTA_BYTES,
  attachmentKeys,
  attachmentRepository,
  type AttachmentCategory,
  breadcrumbsOf,
  courseFolders,
  examFolders,
  filesInFolder,
  type FileType,
  filterFiles,
  folderParam,
  type FolderRef,
  isCategory,
  isFiltered,
  isSort,
  type LibraryFile,
  type LibraryFilter,
  type LibrarySort,
  matchesQuery,
  parseFolder,
  projectFolders,
  projectPageFolders,
  sortFiles,
  topicFolders,
  useAttachmentSpace,
  useFileLibrary,
  useFileSearch,
  useFileThumbnails,
  useLibraryPlaces,
} from '@entities/attachment';
import { noteSnippet, useNotes, type Note } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { destinationFor, useLibraryActions, useNoteActions } from '@features/file-library';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { localStore } from '@shared/lib/storage';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { filterNotes, notesInFolder, sortNotes } from './notes';

export type LibraryView = 'list' | 'grid';
/** The type filter: a kind of file, or notes — which are not files and are listed apart. */
export type LibraryType = FileType | 'note' | 'all';
const SORT_KEY = 'tekrar.files.sort';
const VIEW_KEY = 'tekrar.files.view';
const isView = (value: unknown): value is LibraryView => value === 'list' || value === 'grid';
const FILE_TYPES: readonly FileType[] = ['pdf', 'image', 'link'];

/** PDFs read for search at a time, and how many rounds a visit does at most. */
const INDEX_BATCH = 3;
const INDEX_ROUNDS = 20;

/**
 * Reads the text layers of PDFs the library has not read yet, a few at a
 * time, so search finds what is written in them. Free: no model involved. A
 * server without the function (not deployed yet) is asked once per visit.
 */
function useIndexer(files: readonly LibraryFile[] | undefined) {
  const queryClient = useQueryClient();
  const tried = useRef(new Set<string>());
  const rounds = useRef(0);
  const unavailable = useRef(false);
  const running = useRef(false);

  useEffect(() => {
    if (!files || running.current || unavailable.current || rounds.current >= INDEX_ROUNDS) return;
    const batch = files
      .filter((file) => file.kind === 'file' && file.mimeType === 'application/pdf' && file.textStatus === 'none' && !tried.current.has(file.id))
      .slice(0, INDEX_BATCH);
    if (batch.length === 0) return;
    running.current = true;
    rounds.current += 1;
    for (const file of batch) tried.current.add(file.id);
    attachmentRepository
      .index(batch.map((file) => file.id))
      .then(
        () => queryClient.invalidateQueries({ queryKey: attachmentKeys.library }),
        () => {
          // Not deployed yet, or the server is busy: search knows less until the next visit.
          unavailable.current = true;
        },
      )
      .finally(() => {
        running.current = false;
      });
  }, [files, queryClient]);
}

/**
 * The Dosyalar page: the folder on screen, the search, the filters and the
 * order — all kept in the address, so the back button and a shared link
 * land in the same place — and what is selected.
 */
export function useFilesPage() {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const library = useFileLibrary();
  const places = useLibraryPlaces(today);
  const space = useAttachmentSpace();
  useIndexer(library.data);
  const notesQuery = useNotes();
  /** Off in Ayarlar: the library lists files only. */
  const notesOpen = useModuleOpen('notes');
  const noteActions = useNoteActions();

  const folder = useMemo(() => {
    const asked = parseFolder(params.get('in'));
    return asked.kind === 'notes' && !notesOpen ? parseFolder(null) : asked;
  }, [notesOpen, params]);
  // Typed here, written to the address a moment later: the address is for the
  // back button and a shared link, not for every keystroke (it would drop letters).
  const [query, setQueryState] = useState(() => params.get('q') ?? '');
  const deferredQuery = useDeferredValue(query);
  const search = useFileSearch(deferredQuery);
  const typeParam = params.get('type');
  const categoryParam = params.get('cat');
  const courseParam = params.get('course');
  const starredParam = params.get('starred') === '1';
  const onlyNotes = notesOpen && typeParam === 'note';
  const filter: LibraryFilter = useMemo(
    () => ({
      type: FILE_TYPES.includes(typeParam as FileType) ? (typeParam as FileType) : 'all',
      category: isCategory(categoryParam) ? categoryParam : 'all',
      courseId: courseParam ?? 'all',
      starred: starredParam,
    }),
    [categoryParam, courseParam, starredParam, typeParam],
  );
  const [sort, setSortState] = useState<LibrarySort>(() => {
    const fromAddress = params.get('sort');
    return isSort(fromAddress) ? fromAddress : localStore.get(SORT_KEY, 'newest', isSort);
  });
  const [view, setViewState] = useState<LibraryView>(() => localStore.get(VIEW_KEY, 'list', isView));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const setParam = useCallback(
    (changes: Record<string, string | null>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === '') next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: 'q' in changes },
      ),
    [setParams],
  );

  const addressQuery = params.get('q') ?? '';
  useEffect(() => {
    if (addressQuery === query) return;
    const timer = setTimeout(() => setParam({ q: query }), 400);
    return () => clearTimeout(timer);
  }, [addressQuery, query, setParam]);

  const goTo = useCallback(
    (next: FolderRef) => {
      setSelected(new Set());
      setQueryState('');
      setParams((current) => {
        const params = new URLSearchParams(current);
        const value = folderParam(next);
        if (value) params.set('in', value);
        else params.delete('in');
        // A new folder starts unsearched; filters the student set stay.
        params.delete('q');
        return params;
      });
    },
    [setParams],
  );

  const files = useMemo(() => library.data ?? [], [library.data]);
  const placesData = places.data;
  const emptyPlaces = useMemo(() => ({ courses: [], topics: [], exams: [] }), []);
  const knownPlaces = placesData ?? emptyPlaces;
  const actions = useLibraryActions({ folder, places: placesData });

  const hits = useMemo(() => new Map((deferredQuery.trim().length >= 2 ? (search.data ?? []) : []).map((hit) => [hit.id, hit])), [deferredQuery, search.data]);
  const scoped = useMemo(() => filesInFolder(files, folder, knownPlaces), [files, folder, knownPlaces]);
  const searched = useMemo(
    () => (deferredQuery.trim() ? scoped.filter((file) => matchesQuery(file, deferredQuery) || hits.has(file.id)) : scoped),
    [deferredQuery, hits, scoped],
  );
  const shown = useMemo(() => sortFiles(filterFiles(searched, filter), sort), [searched, filter, sort]);
  const categoryCounts = useMemo(() => {
    const counts = Object.fromEntries(ATTACHMENT_CATEGORIES.map((category) => [category, 0])) as Record<AttachmentCategory, number>;
    for (const file of filterFiles(searched, { ...filter, category: 'all' })) counts[file.category] += 1;
    return counts;
  }, [filter, searched]);
  const thumbnails = useFileThumbnails(shown);

  // Notes: where the folder is, by the course and star filters and the search; never under a file type or a category.
  const allNotes = useMemo(() => (notesOpen ? (notesQuery.data ?? []) : []), [notesOpen, notesQuery.data]);
  const notesHere = useMemo(() => notesInFolder(allNotes, folder, knownPlaces), [allNotes, folder, knownPlaces]);
  const notesShown = useMemo(
    () => (filter.type === 'all' && filter.category === 'all' ? sortNotes(filterNotes(notesHere, filter, deferredQuery), sort) : []),
    [deferredQuery, filter, notesHere, sort],
  );
  /** The notes folder, or "Not" picked as the type: notes only, no files. */
  const notesOnly = folder.kind === 'notes' || onlyNotes;

  const overview = folder.kind === 'root' && !query.trim() && !isFiltered(filter) && !onlyNotes;
  const selectedFiles = useMemo(() => files.filter((file) => selected.has(file.id)), [files, selected]);
  const recent = useMemo(() => sortFiles(files, 'newest').slice(0, 8), [files]);
  const courses = useMemo(() => courseFolders(files, knownPlaces), [files, knownPlaces]);
  const exams = useMemo(() => examFolders(files, knownPlaces, today), [files, knownPlaces, today]);
  const projects = useMemo(() => projectFolders(files, knownPlaces), [files, knownPlaces]);
  const projectPages = useMemo(
    () => (folder.kind === 'project' ? projectPageFolders(files, folder.id, knownPlaces) : []),
    [files, folder, knownPlaces],
  );
  const topics = useMemo(
    () => (folder.kind === 'course' ? topicFolders(files, folder.id, knownPlaces) : folder.kind === 'exam' ? examTopicFolders(files, folder.id, knownPlaces) : []),
    [files, folder, knownPlaces],
  );

  return {
    today,
    isLoading: library.isPending || places.isPending,
    error: library.isError && !library.data ? describeError(library.error) : null,
    retry: () => void library.refetch(),
    places: placesData,
    files,
    folder,
    crumbs: breadcrumbsOf(folder, knownPlaces),
    goTo,

    query,
    setQuery: setQueryState,
    // Typed but not asked yet (deferred) counts as searching too: "nothing found" waits for the server.
    searching: query.trim().length >= 2 && (search.isFetching || deferredQuery !== query || search.data === undefined),
    snippetOf: (file: LibraryFile) => hits.get(file.id)?.snippet ?? null,

    filter,
    filtered: isFiltered(filter) || onlyNotes,
    /** The type control's value: a kind of file, notes, or everything. */
    type: (onlyNotes ? 'note' : filter.type) as LibraryType,
    setType: (type: LibraryType) => setParam({ type: type === 'all' ? null : type, ...(type === 'note' ? { cat: null } : {}) }),
    setCategory: (category: AttachmentCategory | 'all') => setParam({ cat: category === 'all' ? null : category }),
    setCourse: (courseId: string) => setParam({ course: courseId === 'all' ? null : courseId }),
    setStarred: (on: boolean) => setParam({ starred: on ? '1' : null }),
    clearFilters: () => {
      setQueryState('');
      setParam({ type: null, cat: null, course: null, starred: null, q: null });
    },
    categoryCounts,

    sort,
    setSort: (next: LibrarySort) => {
      setSortState(next);
      localStore.set(SORT_KEY, next);
    },
    view,
    setView: (next: LibraryView) => {
      setViewState(next);
      localStore.set(VIEW_KEY, next);
    },

    overview,
    shown: notesOnly ? [] : shown,
    scopedCount: scoped.length,

    notes: {
      open: notesOpen,
      all: allNotes,
      loading: notesQuery.isPending,
      shown: notesShown,
      only: notesOnly,
      /** The overview lists the newest few; a folder, a search or the notes folder lists them all. */
      limit: overview ? 6 : null,
      snippetOf: (note: Note) => (deferredQuery.trim().length >= 2 ? noteSnippet(note.body, deferredQuery) : null),
      actions: noteActions,
      /** "Yeni not": written in the folder on screen and opened for writing. */
      writeNew: () => {
        const destination = destinationFor(folder, placesData);
        void noteActions.createNote({ title: 'Yeni not', place: destination, open: true });
      },
    },
    recent,
    starredCount: files.filter((file) => file.starredAt !== null).length,
    assistantCount: files.filter((file) => file.origin === 'assistant_doc').length,
    generalCount: files.filter((file) => file.courseId === null && file.projectId === null).length,
    courseFolders: courses,
    projectFolders: projects,
    projectPageFolders: projectPages,
    /** A project's folder holds files only: its writing lives on its pages. */
    inProject: folder.kind === 'project' || folder.kind === 'projectPage',
    examFolders: exams,
    topicFolders: topics,
    thumbnailOf: (file: LibraryFile) => (file.storagePath ? (thumbnails.data?.[file.storagePath] ?? null) : null),

    space: { used: space.data ?? null, quota: ATTACHMENT_QUOTA_BYTES },

    selected,
    selectedFiles,
    toggleSelected: (id: string) =>
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    selectAll: (on: boolean) => setSelected(on ? new Set(shown.map((file) => file.id)) : new Set()),
    clearSelection: () => setSelected(new Set()),

    actions,
  };
}

/** An exam's topics that hold files, in syllabus order. */
function examTopicFolders(files: readonly LibraryFile[], examId: string, places: Parameters<typeof topicFolders>[2]) {
  const exam = places.exams.find((row) => row.id === examId);
  if (!exam) return [];
  const covered = new Set(exam.topicIds);
  return topicFolders(files, exam.courseId, places).filter((topic) => covered.has(topic.id));
}

export type FilesPageModel = ReturnType<typeof useFilesPage>;
