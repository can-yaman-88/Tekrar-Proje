import {
  backlinkCounts,
  type Note,
  noteCenterReady,
  NOTE_LAYOUTS,
  type NoteLayout,
  noteSnippet,
  noteViewsReady,
  orphanIds,
  type SavedNoteView,
  studyDay,
  useNoteLinks,
  useNotes,
  useNoteViews,
  useRemoveNoteView,
  useSaveNoteView,
  useUpdateNotes,
} from '@entities/note';
import { showToast } from '@shared/lib/toast';
import { type NewNoteRequest, useNoteActions } from '@features/file-library';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useDeferredValue, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { applyConditions, type Condition, parseConditions } from './conditions';
import { dailyStrip, filterHub, futureDailyNotes, hubFacets, type HubFilter, type HubSort, type HubView, isHubSort, isHubView, sortHub } from './hub';

/** What the board's columns are made of. */
export type BoardGroup = 'status' | 'kind' | 'course';
const isBoardGroup = (value: string | null): value is BoardGroup => value === 'status' || value === 'kind' || value === 'course';
/** The address keys a saved view keeps. */
const VIEW_KEYS = ['view', 'tag', 'course', 'q', 'sort', 'layout', 'group', 'f'] as const;

/**
 * Not merkezi: every note in one place — searched (Turkish letters and case
 * aside, #tags too), narrowed by kind, course, tag, starred, daily notes,
 * notes no link ties in yet and the archive — with the last week's daily
 * notes on top. The view lives in the address, so it can be linked.
 */
export function useNotesHub() {
  const [params, setParams] = useSearchParams();
  const today = useToday();
  const notes = useNotes();
  const links = useNoteLinks();
  const actions = useNoteActions();
  const [newNote, setNewNote] = useState<NewNoteRequest | null>(null);
  // ?yeni=1 (Ctrl+K › Yeni not): the dialog opens, and the address forgets it.
  if (params.get('yeni') && newNote === null) {
    setNewNote({});
    const next = new URLSearchParams(params);
    next.delete('yeni');
    setParams(next, { replace: true });
  }

  const viewParam = params.get('view');
  const view: HubView = isHubView(viewParam) ? viewParam : 'all';
  const sortParam = params.get('sort');
  const sort: HubSort = isHubSort(sortParam) ? sortParam : 'updated';
  const tag = params.get('tag');
  const course = params.get('course');
  const [query, setQueryState] = useState(params.get('q') ?? '');
  const deferredQuery = useDeferredValue(query);
  const layoutParam = params.get('layout');
  const layout: NoteLayout = (NOTE_LAYOUTS as readonly string[]).includes(layoutParam ?? '') ? (layoutParam as NoteLayout) : 'list';
  const groupParam = params.get('group');
  const group: BoardGroup = isBoardGroup(groupParam) ? groupParam : 'status';
  const conditionsParam = params.get('f');
  const conditions = useMemo(() => parseConditions(conditionsParam), [conditionsParam]);
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? (params.get('month') as string) : today.slice(0, 7);
  const savedViewId = params.get('sv');
  const views = useNoteViews();
  const saveViewMutation = useSaveNoteView();
  const removeViewMutation = useRemoveNoteView();
  const update = useUpdateNotes();

  const all = useMemo(() => notes.data ?? [], [notes.data]);
  const orphans = useMemo(() => orphanIds(all, links.data ?? []), [all, links.data]);
  const backlinks = useMemo(() => backlinkCounts(links.data ?? []), [links.data]);
  const facets = useMemo(() => hubFacets(all, orphans), [all, orphans]);
  const filter: HubFilter = { view, tag, course, query: deferredQuery };
  // "Changed within N days" is read against when the notes came.
  const now = notes.dataUpdatedAt;
  const shown = useMemo(() => {
    const filteredList = filterHub(all, { view, tag, course, query: deferredQuery }, orphans);
    const sorted =
      view === 'daily' && sort === 'updated'
        ? [...filteredList].sort((a, b) => (b.dailyDate ?? '').localeCompare(a.dailyDate ?? '') || b.updatedAt.localeCompare(a.updatedAt))
        : sortHub(filteredList, sort, backlinks);
    return applyConditions(sorted, conditions, { backlinks, now });
  }, [all, backlinks, conditions, course, deferredQuery, now, orphans, sort, tag, view]);
  const day = studyDay();
  const strip = useMemo(() => dailyStrip(all, day), [all, day]);
  const futureStrip = useMemo(() => futureDailyNotes(all, day), [all, day]);
  const todayNoteId = useMemo(
    () => all.find((note) => note.archivedAt === null && note.kind === 'daily' && note.dailyDate === day)?.id ?? null,
    [all, day],
  );

  const set = (changes: Record<string, string | null>, keepView = false) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    // A change of what is shown leaves the saved view it came from (its name stays until it is saved again).
    if (!keepView && Object.keys(changes).some((key) => (VIEW_KEYS as readonly string[]).includes(key))) next.delete('sv');
    setParams(next, { replace: true });
  };

  /** The page as it is now, as a saved view's config. */
  const currentConfig = (): Record<string, string> => {
    const config: Record<string, string> = {};
    for (const key of VIEW_KEYS) {
      const value = params.get(key);
      if (value) config[key] = value;
    }
    return config;
  };

  const applyView = (saved: SavedNoteView) => {
    const next = new URLSearchParams();
    for (const key of VIEW_KEYS) {
      const value = key === 'layout' ? saved.layout : saved.config[key];
      if (typeof value === 'string' && value && !(key === 'layout' && value === 'list')) next.set(key, value);
    }
    next.set('sv', saved.id);
    setQueryState(typeof saved.config.q === 'string' ? saved.config.q : '');
    setParams(next, { replace: true });
  };

  const saveView = async (name: string, replace: SavedNoteView | null) => {
    const id = replace?.id ?? crypto.randomUUID();
    try {
      await saveViewMutation.mutateAsync({
        id,
        name: name.trim() || replace?.name || 'Görünüm',
        layout,
        config: currentConfig(),
        position: replace?.position ?? (views.data?.length ?? 0),
      });
      set({ sv: id }, true);
      showToast(replace ? `“${replace.name}” güncellendi.` : 'Görünüm kaydedildi.', 'success');
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };

  return {
    today,
    studyDay: day,
    isLoading: notes.isPending,
    error: notes.isError ? describeError(notes.error) : null,
    retry: () => void notes.refetch(),
    /** False on a database without Not merkezi's migration. */
    centerMissing: noteCenterReady() === false,
    total: all.length,
    notes: shown,
    facets,
    backlinks,
    strip,
    futureStrip,
    todayNoteId,
    filter,
    sort,
    filtered: view !== 'all' || tag !== null || course !== null || deferredQuery.trim() !== '' || conditions.length > 0,
    actions,

    query,
    setQuery: (value: string) => {
      setQueryState(value);
      set({ q: value.trim() || null });
    },
    snippetOf: (note: Note) => (deferredQuery.trim().length >= 2 ? noteSnippet(note.body, deferredQuery) : null),
    setView: (value: HubView) => set({ view: value === 'all' ? null : value }),
    setTag: (value: string | null) => set({ tag: value === tag ? null : value }),
    setCourse: (value: string | null) => set({ course: value === course ? null : value }),
    setSort: (value: HubSort) => set({ sort: value === 'updated' ? null : value }),
    clear: () => {
      setQueryState('');
      // The layout stays: clearing the filter is not leaving the table.
      setParams(layout === 'list' ? new URLSearchParams() : new URLSearchParams({ layout }), { replace: true });
    },

    newNote,
    openNew: (request: NewNoteRequest = {}) => setNewNote(request),
    closeNew: () => setNewNote(null),

    layout,
    setLayout: (value: NoteLayout) => set({ layout: value === 'list' ? null : value }),
    group,
    setGroup: (value: BoardGroup) => set({ group: value === 'status' ? null : value }),
    conditions,
    setConditions: (value: readonly Condition[]) => set({ f: value.length > 0 ? JSON.stringify(value) : null }),
    month,
    setMonth: (value: string) => set({ month: value }, true),
    /** Changes notes from the board and the table: a status, a kind, a confidence. */
    update: (ids: readonly string[], changes: Parameters<typeof update.mutate>[0]['changes']) =>
      update.mutate({ ids, changes }, { onError: (error) => showToast(describeError(error).message, 'danger') }),

    views: views.data ?? [],
    viewsReady: noteViewsReady() !== false,
    savedView: (views.data ?? []).find((saved) => saved.id === savedViewId) ?? null,
    applyView,
    saveView: (name: string, replace: SavedNoteView | null = null) => void saveView(name, replace),
    savingView: saveViewMutation.isPending,
    removeView: (saved: SavedNoteView) =>
      removeViewMutation.mutate(saved.id, {
        onSuccess: () => {
          if (saved.id === savedViewId) set({ sv: null }, true);
          showToast(`“${saved.name}” silindi.`, 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
  };
}

export type NotesHubModel = ReturnType<typeof useNotesHub>;
