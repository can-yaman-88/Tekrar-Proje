// Links between notes, and from a note to the app's own rows — the grammar
// the web app draws and the database reads (migration 20261101000100,
// `public.parse_note_links`). Both must agree; note-links.test.ts and
// supabase/tests/note_center.test.sql hold the same cases.
//
//   [[Carnot Çevrimi]]              a note, by its title
//   [[Carnot Çevrimi|verim]]        … drawn as "verim"
//   [[Carnot Çevrimi#Verim]]        … at one of its headings
//   ![[Carnot Çevrimi]]             … embedded (drawn as a link for now)
//   [[#Verim]]                      a heading of the same note
//   [[topic:<uuid>|Gauss Yasası]]   a row of the app: course, topic, task, exam, mistake, file
//
// A link inside code (``` fences, `inline`) is text. A note is found by its
// title with case and Turkish letters folded and [ ] | # ^ read as spaces, so
// a title holding them can still be linked; two notes with one title: the
// older is the one a link means.

export const NOTE_ROW_KINDS = ['course', 'topic', 'task', 'exam', 'mistake', 'file'] as const;
export type NoteRowKind = (typeof NOTE_ROW_KINDS)[number];
export type NoteLinkKind = 'note' | NoteRowKind;

export interface WikiLink {
  /** Where the link stands in the text, `[[` (or `![[`) to `]]`. */
  from: number;
  to: number;
  /** `![[…]]`: the target shown inside the note. */
  embed: boolean;
  /** `heading`: `[[#Başlık]]`, a heading of the same note. */
  kind: NoteLinkKind | 'heading';
  /** A note's title as written (spaces tidied), a row's id (lower case), or '' for a heading of the same note. */
  target: string;
  /** For a note: the title folded, as the database matches it. */
  key: string | null;
  heading: string | null;
  alias: string | null;
}

/** The most links one note keeps in the database; more stay text. */
export const MAX_NOTE_LINKS = 500;

const FOLD_FROM = 'İIıÇĞÖŞÜÂÎÛçğöşüâîû';
const FOLD_TO = 'iiicgosuaiucgosuaiu';

/** Lower case with Turkish letters folded (ı→i, ş→s…), one character for one — the database's fold_tr. */
export function foldTr(text: string): string {
  let out = '';
  for (const char of text) {
    const at = FOLD_FROM.indexOf(char);
    if (at >= 0) {
      out += FOLD_TO[at];
      continue;
    }
    const lower = char.toLowerCase();
    out += lower.length === char.length ? lower : char;
  }
  return out;
}

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A title as it can stand inside [[ ]]: the marks a link reads ([ ] | # ^) become spaces. */
export function linkTitle(title: string): string {
  return tidy(title.replace(/[[\]|#^]/g, ' '));
}

/** What a link to a note is matched by: its title as a link writes it, folded. */
export function noteLinkKey(title: string): string {
  return foldTr(linkTitle(title));
}

/** `[[Carnot Çevrimi]]`, or `[[Carnot Çevrimi|verim]]` when it should read otherwise. */
export function noteLinkText(title: string, alias: string | null = null): string {
  const target = linkTitle(title);
  const shown = alias === null ? '' : tidy(alias.replace(/[[\]|]/g, ' '));
  return shown && shown !== target ? `[[${target}|${shown}]]` : `[[${target}]]`;
}

/** `[[topic:<id>|Gauss Yasası]]`: a row of the app, by id, drawn with its name. */
export function rowLinkText(kind: NoteRowKind, id: string, label: string): string {
  const shown = tidy(label.replace(/[[\]|]/g, ' ')) || ROW_KIND_WORD[kind];
  return `[[${kind}:${id.toLowerCase()}|${shown}]]`;
}

/** What each kind of row is called in a sentence. */
export const ROW_KIND_WORD: Record<NoteRowKind, string> = {
  course: 'ders',
  topic: 'konu',
  task: 'görev',
  exam: 'sınav',
  mistake: 'hata defteri maddesi',
  file: 'dosya',
};

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const INLINE_CODE = /`[^`\n]*`/g;

/**
 * Where code stands: fenced blocks (``` or ~~~, closed by a fence of the same
 * mark at least as long, or open to the end) and `inline` spans.
 */
export function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let offset = 0;
  let fence: string | null = null;
  let fenceStart = 0;
  for (const line of text.split('\n')) {
    const end = offset + line.length;
    if (fence !== null) {
      const close = FENCE_CLOSE.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) {
        ranges.push([fenceStart, end]);
        fence = null;
      }
    } else {
      const open = FENCE_OPEN.exec(line)?.[1];
      if (open) {
        fence = open;
        fenceStart = offset;
      } else {
        for (const span of line.matchAll(INLINE_CODE)) {
          const at = offset + (span.index ?? 0);
          ranges.push([at, at + span[0].length]);
        }
      }
    }
    offset = end + 1;
  }
  if (fence !== null) ranges.push([fenceStart, text.length]);
  return ranges;
}

/** The text with the given ranges blanked (newlines kept), so a search finds nothing inside them and positions still hold. */
function masked(text: string, ranges: readonly (readonly [number, number])[]): string {
  if (ranges.length === 0) return text;
  const chars = text.split('');
  for (const [from, to] of ranges) {
    for (let at = from; at < to && at < chars.length; at++) if (chars[at] !== '\n') chars[at] = ' ';
  }
  return chars.join('');
}

const WIKI = /(!?)\[\[([^[\]\n]+)\]\]/g;
const ROW = /^(course|topic|task|exam|mistake|file):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** What one `[[…]]` says; null when it says nothing (`[[ ]]`, `[[|x]]`). */
function readLink(inner: string, embed: boolean): Omit<WikiLink, 'from' | 'to'> | null {
  const bar = inner.indexOf('|');
  const ref = bar >= 0 ? inner.slice(0, bar) : inner;
  const alias = bar >= 0 ? tidy(inner.slice(bar + 1)) || null : null;
  const hash = ref.indexOf('#');
  const target = tidy(hash >= 0 ? ref.slice(0, hash) : ref);
  const heading = hash >= 0 ? tidy(ref.slice(hash + 1)) || null : null;
  if (!target) return heading ? { embed, kind: 'heading', target: '', key: null, heading, alias } : null;
  const row = ROW.exec(target);
  if (row?.[1] && row[2]) {
    return { embed, kind: row[1].toLowerCase() as NoteRowKind, target: row[2].toLowerCase(), key: null, heading, alias };
  }
  return { embed, kind: 'note', target, key: noteLinkKey(target), heading, alias };
}

/** Every link of a note's text, in order; links inside code are text. */
export function parseWikiLinks(text: string): WikiLink[] {
  const plain = masked(text, codeRanges(text));
  const links: WikiLink[] = [];
  for (const match of plain.matchAll(WIKI)) {
    const link = readLink(match[2] ?? '', match[1] === '!');
    if (!link) continue;
    const from = match.index ?? 0;
    links.push({ ...link, from, to: from + match[0].length });
  }
  return links;
}

/** How a link reads as words: its alias, else the note's title (› its heading), else what the row is. */
export function wikiLinkLabel(link: Pick<WikiLink, 'kind' | 'target' | 'heading' | 'alias'>): string {
  if (link.alias) return link.alias;
  if (link.kind === 'heading') return link.heading ?? '';
  if (link.kind === 'note') return link.heading ? `${link.target} › ${link.heading}` : link.target;
  return ROW_KIND_WORD[link.kind];
}

/**
 * A note's text for a reader that cannot open links — the assistant: a row's
 * link becomes its name ("Gauss Yasası"), so no id reaches the model; links
 * between notes stay as written, which reads well.
 */
export function readableNoteText(text: string): string {
  const links = parseWikiLinks(text).filter((link) => link.kind !== 'note' && link.kind !== 'heading');
  let out = '';
  let last = 0;
  for (const link of links) {
    out += text.slice(last, link.from) + wikiLinkLabel(link);
    last = link.to;
  }
  return out + text.slice(last);
}

// ---------------------------------------------------------------------------
// Mentions not linked yet
// ---------------------------------------------------------------------------

export interface TextRange {
  from: number;
  to: number;
}

/** Inline math ($…$, $$…$$), Markdown links and bare web addresses: places a title is not "mentioned". */
const NOT_PROSE = /\$\$[\s\S]*?\$\$|\$[^$\n]+\$|!?\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+/g;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where `title` is written in `text` as words but not linked: outside code,
 * links, formulas and web addresses, never inside another word. Titles under
 * three letters are not looked for — they would be found everywhere.
 */
export function unlinkedMentions(text: string, title: string): TextRange[] {
  const words = noteLinkKey(title).split(' ').filter(Boolean);
  if (words.join(' ').length < 3) return [];
  const skip: [number, number][] = [...codeRanges(text), ...parseWikiLinks(text).map((link): [number, number] => [link.from, link.to])];
  const prose = masked(text, skip);
  for (const match of prose.matchAll(NOT_PROSE)) {
    const at = match.index ?? 0;
    skip.push([at, at + match[0].length]);
  }
  const folded = foldTr(masked(text, skip));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${words.map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}_])`, 'gu');
  return [...folded.matchAll(pattern)].map((match) => ({ from: match.index ?? 0, to: (match.index ?? 0) + match[0].length }));
}

/**
 * The text with one mention turned into a link to the note: `[[Title]]` when
 * it is written as the title is, else `[[Title|as written]]`, so the sentence
 * reads the same.
 */
export function linkMention(text: string, mention: TextRange, title: string): string {
  const written = tidy(text.slice(mention.from, mention.to));
  return `${text.slice(0, mention.from)}${noteLinkText(title, written)}${text.slice(mention.to)}`;
}

/** The words around a place in a text, for a row that shows where it was found. */
export function contextAround(text: string, range: TextRange, around = 60): { before: string; match: string; after: string } {
  const lineStart = text.lastIndexOf('\n', range.from - 1) + 1;
  const lineEndAt = text.indexOf('\n', range.to);
  const lineEnd = lineEndAt < 0 ? text.length : lineEndAt;
  let before = text.slice(Math.max(lineStart, range.from - around), range.from);
  let after = text.slice(range.to, Math.min(lineEnd, range.to + around));
  if (range.from - around > lineStart) before = `…${before.replace(/^\S*\s/, '')}`;
  if (range.to + around < lineEnd) after = `${after.replace(/\s\S*$/, '')}…`;
  return { before: before.replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/, ''), match: text.slice(range.from, range.to), after };
}

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

export interface OutlineItem {
  level: number;
  /** The heading as written, Markdown and formulas kept. */
  text: string;
  /** Its line, from 1. */
  line: number;
  /** Where the line starts in the text. */
  from: number;
}

const ATX = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;

/** The note's headings (# … ######) in order, outside code. */
export function noteOutline(text: string): OutlineItem[] {
  const code = codeRanges(text);
  const items: OutlineItem[] = [];
  let from = 0;
  text.split('\n').forEach((line, index) => {
    const inCode = code.some(([start, end]) => from >= start && from < end);
    const heading = inCode ? null : ATX.exec(line);
    if (heading?.[1] && heading[2]) items.push({ level: heading[1].length, text: heading[2].trim(), line: index + 1, from });
    from += line.length + 1;
  });
  return items;
}

/**
 * The section under one heading — the heading itself down to the next
 * heading as high — or null when the text has no such heading (case and
 * Turkish letters aside). What `[[Not#Başlık]]` and `![[Not#Başlık]]` mean.
 */
export function headingSection(text: string, heading: string): string | null {
  const wanted = foldTr(heading.replace(/^#+\s*/, '').trim());
  const outline = noteOutline(text);
  const at = outline.findIndex((item) => foldTr(item.text) === wanted);
  const item = outline[at];
  if (!item) return null;
  const next = outline.slice(at + 1).find((other) => other.level <= item.level);
  return text.slice(item.from, next?.from ?? text.length).replace(/\s+$/, '');
}

/** The PDF page a file link points at — `[[file:<id>#s=12]]` — or null. */
export function filePageOf(heading: string | null): number | null {
  const page = Number(/^s=(\d{1,5})$/.exec(heading?.trim() ?? '')?.[1] ?? NaN);
  return Number.isInteger(page) && page >= 1 ? page : null;
}
