import type { IsoDate } from '@contracts/enums.contract';
import { foldNoteText, matchesNote, type Note, NOTE_KINDS, type NoteKind, notePlaceKey, notePlaceName } from '@entities/note';
import { addDays } from '@shared/lib/date';

/** What the notes page shows: everything, starred, daily notes, notes no link ties in, the archive, or one kind. */
export type HubView = 'all' | 'starred' | 'daily' | 'orphans' | 'archive' | `kind:${Exclude<NoteKind, 'daily'>}`;
export type HubSort = 'updated' | 'created' | 'name' | 'links';

export const HUB_SORT_LABEL: Record<HubSort, string> = {
  updated: 'Son değişen',
  created: 'Yeni yazılan',
  name: 'Ada göre',
  links: 'En çok bağlanan',
};

const KIND_VIEWS = NOTE_KINDS.filter((kind): kind is Exclude<NoteKind, 'daily'> => kind !== 'daily').map((kind) => `kind:${kind}` as const);

export function isHubView(value: string | null): value is HubView {
  return value === 'all' || value === 'starred' || value === 'daily' || value === 'orphans' || value === 'archive' || (KIND_VIEWS as readonly string[]).includes(value ?? '');
}

export const isHubSort = (value: string | null): value is HubSort => value === 'updated' || value === 'created' || value === 'name' || value === 'links';

export interface HubFilter {
  view: HubView;
  /** A tag the list is narrowed to. */
  tag: string | null;
  /** A course, a MAS project as `project:<id>`, or "general" (neither). */
  course: string | null;
  query: string;
}

/** The notes a filter keeps. The archive is seen only under Arşiv; the rest never shows archived notes. */
export function filterHub(notes: readonly Note[], filter: HubFilter, orphans: ReadonlySet<string>): Note[] {
  const tag = filter.tag ? foldNoteText(filter.tag) : null;
  return notes.filter((note) => {
    if (filter.view === 'archive' ? note.archivedAt === null : note.archivedAt !== null) return false;
    if (filter.view === 'starred' && !note.starredAt) return false;
    if (filter.view === 'daily' && note.kind !== 'daily') return false;
    if (filter.view === 'orphans' && !orphans.has(note.id)) return false;
    if (filter.view.startsWith('kind:') && note.kind !== filter.view.slice(5)) return false;
    if (tag && !note.tags.some((one) => foldNoteText(one) === tag)) return false;
    if (filter.course && notePlaceKey(note) !== filter.course) return false;
    return matchesNote(note, filter.query);
  });
}

export function sortHub(notes: readonly Note[], sort: HubSort, backlinks: ReadonlyMap<string, number>): Note[] {
  const byNewest = (a: Note, b: Note) => b.updatedAt.localeCompare(a.updatedAt);
  const copy = [...notes];
  switch (sort) {
    case 'updated':
      return copy.sort(byNewest);
    case 'created':
      return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case 'name':
      return copy.sort((a, b) => a.title.localeCompare(b.title, 'tr', { numeric: true, sensitivity: 'base' }));
    case 'links':
      return copy.sort((a, b) => (backlinks.get(b.id) ?? 0) - (backlinks.get(a.id) ?? 0) || byNewest(a, b));
  }
}

export interface Facet<T extends string = string> {
  value: T;
  label: string;
  count: number;
}

/** How many notes each view, kind, course, project and tag holds (the archive aside, but for its own count). */
export function hubFacets(notes: readonly Note[], orphans: ReadonlySet<string>) {
  const live = notes.filter((note) => note.archivedAt === null);
  const kinds = new Map<NoteKind, number>();
  const places = new Map<string, { label: string; count: number }>();
  const tags = new Map<string, { label: string; count: number }>();
  for (const note of live) {
    kinds.set(note.kind, (kinds.get(note.kind) ?? 0) + 1);
    const place = notePlaceKey(note);
    const known = places.get(place);
    places.set(place, { label: known?.label ?? notePlaceName(note), count: (known?.count ?? 0) + 1 });
    for (const tag of note.tags) {
      const key = foldNoteText(tag);
      const was = tags.get(key);
      tags.set(key, { label: was?.label ?? tag, count: (was?.count ?? 0) + 1 });
    }
  }
  return {
    all: live.length,
    starred: live.filter((note) => note.starredAt).length,
    daily: kinds.get('daily') ?? 0,
    orphans: live.filter((note) => orphans.has(note.id)).length,
    archive: notes.length - live.length,
    kinds,
    /** Courses, "Genel" last. */
    courses: [...places]
      .filter(([value]) => !value.startsWith('project:'))
      .map(([value, { label, count }]) => ({ value, label, count }))
      .sort((a, b) => (a.value === 'general' ? 1 : b.value === 'general' ? -1 : a.label.localeCompare(b.label, 'tr'))),
    /** MAS projects that hold notes, by name; each `project:<id>`. */
    projects: [...places]
      .filter(([value]) => value.startsWith('project:'))
      .map(([value, { label, count }]) => ({ value, label, count }))
      .sort((a, b) => a.label.localeCompare(b.label, 'tr')),
    tags: [...tags.values()].map(({ label, count }) => ({ value: label, label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'tr')),
  };
}

export interface DayCell {
  date: IsoDate;
  noteId: string | null;
}

/** The last `days` study days, today last, each with its daily note if it has one. */
export function dailyStrip(notes: readonly Note[], today: IsoDate, days = 7): DayCell[] {
  const byDate = new Map(notes.filter((note) => note.dailyDate && note.archivedAt === null).map((note) => [note.dailyDate as IsoDate, note.id]));
  return Array.from({ length: days }, (_, index) => {
    const date = addDays(today, index - days + 1);
    return { date, noteId: byDate.get(date) ?? null };
  });
}

/** Existing daily notes scheduled after `today`, nearest future day first. */
export function futureDailyNotes(notes: readonly Note[], today: IsoDate): DayCell[] {
  return notes
    .filter((note) => note.archivedAt === null && note.kind === 'daily' && note.dailyDate !== null && note.dailyDate > today)
    .sort((a, b) => (a.dailyDate as string).localeCompare(b.dailyDate as string))
    .map((note) => ({ date: note.dailyDate as IsoDate, noteId: note.id }));
}
