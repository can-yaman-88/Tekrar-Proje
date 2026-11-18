import { contextAround, noteLinkKey, type NoteLinkKind, parseWikiLinks, type TextRange, unlinkedMentions } from '@domain/note-links';
import { foldNoteText, type Note } from './note';

/**
 * One [[link]] of a note as the database keeps it (note_links, migration
 * 20261101000100): written by the notes' own triggers on every save.
 */
export interface NoteLinkRow {
  sourceId: string;
  kind: NoteLinkKind;
  /** For a note: the title it was written with, folded. */
  key: string | null;
  /** The note it points at; null while no note has that title. */
  targetNoteId: string | null;
  /** The course, topic, task, exam, mistake or file it points at. */
  targetRowId: string | null;
  heading: string | null;
  embed: boolean;
}

/** The words around one place in a note, for a row that shows where it was found. */
export interface LinkContext {
  before: string;
  match: string;
  after: string;
  range: TextRange;
}

/**
 * Notes by the key a [[title]] is matched with: the oldest note of a title is
 * the one meant — the database's rule, so the page and the backlinks agree.
 */
export function notesByLinkKey(notes: readonly Note[]): Map<string, Note> {
  const byKey = new Map<string, Note>();
  for (const note of notes) {
    const key = noteLinkKey(note.title);
    const known = byKey.get(key);
    if (!known || note.createdAt < known.createdAt || (note.createdAt === known.createdAt && note.id < known.id)) byKey.set(key, note);
  }
  return byKey;
}

const MAX_CONTEXTS = 3;

/** The places in `body` where a link to the note with `key` stands. */
function linkContexts(body: string, key: string): LinkContext[] {
  return parseWikiLinks(body)
    .filter((link) => link.kind === 'note' && link.key === key)
    .slice(0, MAX_CONTEXTS)
    .map((link) => ({ ...contextAround(body, link), range: { from: link.from, to: link.to } }));
}

export interface Backlink {
  note: Note;
  contexts: LinkContext[];
}

/** The notes that link to `note`, newest first, each with the lines the link stands on. */
export function backlinksOf(note: Note, links: readonly NoteLinkRow[], notesById: ReadonlyMap<string, Note>): Backlink[] {
  const keys = new Map<string, Set<string>>();
  for (const link of links) {
    if (link.targetNoteId !== note.id || link.sourceId === note.id || !link.key) continue;
    const set = keys.get(link.sourceId) ?? new Set<string>();
    set.add(link.key);
    keys.set(link.sourceId, set);
  }
  const out: Backlink[] = [];
  for (const [sourceId, sourceKeys] of keys) {
    const source = notesById.get(sourceId);
    if (!source) continue;
    out.push({ note: source, contexts: [...sourceKeys].flatMap((key) => linkContexts(source.body, key)).slice(0, MAX_CONTEXTS) });
  }
  return out.sort((a, b) => b.note.updatedAt.localeCompare(a.note.updatedAt));
}

export interface Mention {
  note: Note;
  /** Every place the title stands unlinked; the first few with their lines. */
  count: number;
  contexts: LinkContext[];
}

/**
 * The other notes that write `note`'s title as words without linking it —
 * Obsidian's "unlinked mentions" — and the places, so each can be linked with
 * one click. Notes that already link to it are left out.
 */
export function mentionsOf(note: Note, notes: readonly Note[], linkingIds: ReadonlySet<string>): Mention[] {
  const firstWord = noteLinkKey(note.title).split(' ')[0] ?? '';
  if (noteLinkKey(note.title).length < 3) return [];
  const out: Mention[] = [];
  for (const other of notes) {
    if (other.id === note.id || linkingIds.has(other.id) || !other.body) continue;
    if (!foldNoteText(other.body).includes(firstWord)) continue;
    const found = unlinkedMentions(other.body, note.title);
    if (found.length === 0) continue;
    out.push({
      note: other,
      count: found.length,
      contexts: found.slice(0, MAX_CONTEXTS).map((range) => ({ ...contextAround(other.body, range), range })),
    });
  }
  return out.sort((a, b) => b.note.updatedAt.localeCompare(a.note.updatedAt));
}

/**
 * The notes that link to one row of the app — "Bu konudan bahseden notlar":
 * every note whose text writes `[[topic:<id>|…]]` (or a task's, an exam's…),
 * newest first, each with the lines the link stands on.
 */
export function notesLinkingRow(kind: Exclude<NoteLinkKind, 'note'>, rowId: string, links: readonly NoteLinkRow[], notesById: ReadonlyMap<string, Note>): Backlink[] {
  const sources = new Set(links.filter((link) => link.kind === kind && link.targetRowId === rowId).map((link) => link.sourceId));
  const out: Backlink[] = [];
  for (const sourceId of sources) {
    const source = notesById.get(sourceId);
    if (!source || source.archivedAt) continue;
    const contexts = parseWikiLinks(source.body)
      .filter((link) => link.kind === kind && link.target === rowId.toLowerCase())
      .slice(0, MAX_CONTEXTS)
      .map((link) => ({ ...contextAround(source.body, link), range: { from: link.from, to: link.to } }));
    out.push({ note: source, contexts });
  }
  return out.sort((a, b) => b.note.updatedAt.localeCompare(a.note.updatedAt));
}

/** How many notes link to each note (a note linking to itself aside). */
export function backlinkCounts(links: readonly NoteLinkRow[]): Map<string, number> {
  const sources = new Map<string, Set<string>>();
  for (const link of links) {
    if (!link.targetNoteId || link.targetNoteId === link.sourceId) continue;
    const set = sources.get(link.targetNoteId) ?? new Set<string>();
    set.add(link.sourceId);
    sources.set(link.targetNoteId, set);
  }
  return new Map([...sources].map(([id, set]) => [id, set.size]));
}

/** Notes with no link in or out: what the knowledge base has not tied in yet. */
export function orphanIds(notes: readonly Note[], links: readonly NoteLinkRow[]): Set<string> {
  const tied = new Set<string>();
  for (const link of links) {
    tied.add(link.sourceId);
    if (link.targetNoteId) tied.add(link.targetNoteId);
  }
  return new Set(notes.filter((note) => !tied.has(note.id)).map((note) => note.id));
}

/**
 * Something a [[link]] can point at, as the editor offers it after `[[`: a
 * note by its title, or a row of the app by id (`topic:<id>|Gauss`).
 */
export interface LinkTarget {
  kind: NoteLinkKind;
  id: string;
  label: string;
  /** Where it sits: "Fizik II › 3. hafta", "görev · 4 Kas". */
  detail: string;
  /** What goes between [[ and ]]. */
  insert: string;
}
