import type { AssistantCitation, QuizArtifact } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { canvasText, isCanvasBody } from '@domain/note-canvas';
import { noteLinkText, type NoteRowKind, parseWikiLinks, rowLinkText, wikiLinkLabel } from '@domain/note-links';

/**
 * A note: material of its own kind, beside PDFs, photos and links — an
 * assistant answer the student kept ("Not olarak kaydet", as NotebookLM keeps
 * a reply), their own writing, or a quiz's notes gathered into one. Markdown,
 * formulas between $…$. It sits where a file sits: a topic, a course, or
 * nowhere ("Genel"), and optionally a task. (supabase/migrations/20261021000100)
 */
export type NoteOrigin = 'own' | 'assistant' | 'quiz';

/**
 * What a note is for (migration 20261101000100): a general note, a lecture's
 * notes, one idea (a concept), a Feynman sheet, or the day's note — one per
 * day, named by it, sitting nowhere.
 */
export type NoteKind = 'general' | 'lecture' | 'concept' | 'feynman' | 'daily' | 'canvas';

export const NOTE_KINDS: readonly NoteKind[] = ['general', 'lecture', 'concept', 'feynman', 'daily', 'canvas'];

/** A note's own fields (migration 20261101000300): a flat object of plain values. */
export type NotePropertyValue = string | number | boolean | null;
export type NoteProperties = Readonly<Record<string, NotePropertyValue>>;

export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  general: 'Genel not',
  lecture: 'Ders notu',
  concept: 'Kavram notu',
  feynman: 'Feynman kağıdı',
  daily: 'Günlük not',
  canvas: 'Beyaz tahta',
};

export interface Note {
  id: string;
  title: string;
  body: string;
  origin: NoteOrigin;
  courseId: string | null;
  courseName: string | null;
  courseColor: string | null;
  topicId: string | null;
  topicTitle: string | null;
  topicWeek: number | null;
  taskId: string | null;
  taskTitle: string | null;
  /** The MAS project it belongs to (migration 20261102000000): then it has no course, topic or task. */
  projectId: string | null;
  projectTitle: string | null;
  projectColor: string | null;
  /** The page of that project — a project's part, as a topic is a course's. */
  projectPageId: string | null;
  projectPageTitle: string | null;
  /** The answer it was kept from, or the answer whose quiz it gathers. */
  sourceMessageId: string | null;
  /** That answer's conversation, to go back to. */
  sourceThreadId: string | null;
  starredAt: string | null;
  kind: NoteKind;
  /** A daily note's day; null for every other kind. */
  dailyDate: IsoDate | null;
  /** The student's own words for it, tidied by the database: no #, spaces as -. */
  tags: string[];
  /** Put away: listed only under Arşiv on the notes page. */
  archivedAt: string | null;
  /** Its own fields: status, confidence, a date, or the student's own (empty on a database without them). */
  properties: NoteProperties;
  createdAt: string;
  updatedAt: string;
}

/**
 * Where a note goes: a topic (with, optionally, one of its tasks), a course as
 * a whole, a MAS project (or one of its pages), or nowhere (all null). A
 * project's note has no course or topic.
 */
export interface NotePlace {
  courseId: string | null;
  topicId: string | null;
  taskId?: string | null;
  projectId?: string | null;
  projectPageId?: string | null;
}

export interface NewNote {
  id: string;
  title: string;
  body: string;
  origin: NoteOrigin;
  place: NotePlace;
  sourceMessageId: string | null;
  kind?: Exclude<NoteKind, 'daily'>;
  tags?: readonly string[];
  properties?: NoteProperties;
}

/** What can change about one note or several, at once. */
export interface NoteChanges {
  title?: string;
  body?: string;
  place?: NotePlace;
  starred?: boolean;
  /** A daily note stays one; no other note becomes one. */
  kind?: Exclude<NoteKind, 'daily'>;
  tags?: readonly string[];
  archived?: boolean;
  /** Replaces the note's properties whole. */
  properties?: NoteProperties;
}

export const NOTE_TAGS_MAX = 20;
export const NOTE_TAG_MAX = 40;

/** A tag as the database keeps it: no leading #, spaces as -. Empty when nothing is left. */
export function cleanTag(tag: string): string {
  return tag.trim().replace(/^#+/, '').trim().replace(/\s+/g, '-');
}

/** Tags tidied and each once (case and Turkish letters aside), as the database will keep them. */
export function cleanTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const clean = cleanTag(tag);
    const key = foldNoteText(clean);
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, NOTE_TAG_MAX));
  }
  return out.slice(0, NOTE_TAGS_MAX);
}

/** The student's note on one question of a canvas quiz, written while solving it. */
export interface QuizNote {
  questionId: string;
  body: string;
  updatedAt: string;
}

export const NOTE_TITLE_MAX = 200;
export const NOTE_BODY_MAX = 100_000;
export const QUIZ_NOTE_MAX = 2_000;

export const NOTE_ORIGIN_LABEL: Record<NoteOrigin, string> = {
  own: 'Kendi notun',
  assistant: 'Asistanın cevabından',
  quiz: 'Sınav notlarından',
};

type PlacedNote = Pick<Note, 'courseName' | 'topicTitle'> & Partial<Pick<Note, 'projectId' | 'projectTitle' | 'projectPageTitle'>>;

/** "Fizik II › Gauss Yasası", "Fizik II · dersin geneli", "Uygulama › Giriş akışı", "Uygulama · projenin geneli", "Genel". */
export function placeOfNote(note: PlacedNote): string {
  if (note.projectId) {
    const project = note.projectTitle ?? 'Proje';
    return note.projectPageTitle ? `${project} › ${note.projectPageTitle}` : `${project} · projenin geneli`;
  }
  if (!note.courseName) return 'Genel';
  return note.topicTitle ? `${note.courseName} › ${note.topicTitle}` : `${note.courseName} · dersin geneli`;
}

/**
 * The note's place one level up, as a key the notes page groups and filters
 * by: its course's id, `project:<id>` for a project's note, or "general".
 */
export function notePlaceKey(note: Pick<Note, 'courseId'> & Partial<Pick<Note, 'projectId'>>): string {
  if (note.projectId) return `project:${note.projectId}`;
  return note.courseId ?? 'general';
}

/** That place's name and colour: the course's, the project's, or "Genel". */
export function notePlaceName(note: Pick<Note, 'courseName'> & Partial<Pick<Note, 'projectId' | 'projectTitle'>>): string {
  if (note.projectId) return note.projectTitle ?? 'Proje';
  return note.courseName ?? 'Genel';
}

export const notePlaceColor = (note: Pick<Note, 'courseColor'> & Partial<Pick<Note, 'projectId' | 'projectColor'>>): string | null =>
  note.projectId ? (note.projectColor ?? null) : note.courseColor;

/**
 * A MAS project's note is the project's own: the study assistant never lists
 * it (its @ list, its note picker), as it never lists a project's files.
 */
export const isStudyNote = (note: Pick<Note, 'projectId'>): boolean => !note.projectId;

/** Lower case with Turkish letters folded (ı→i, ş→s…), for matching. */
export function foldNoteText(text: string | null | undefined): string {
  const from = 'İIıÇĞÖŞÜÂÎÛçğöşüâîû';
  const to = 'iiicgosuaiucgosuaiu';
  let out = '';
  for (const char of text ?? '') {
    const at = from.indexOf(char);
    out += at >= 0 ? to[at] : char;
  }
  return out.toLowerCase();
}

/** A formula in Markdown: $$…$$ or $…$ on one line. */
const MATH = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;

/** Markdown without its marks — headings, emphasis, links, list marks — outside formulas. */
function stripMarks(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\|/g, ' ');
}

/**
 * [[links]] as the words they show (no id of a topic or a task); callout marks
 * (`[!ipucu]-`), block ids (` ^abc`) and to-do boxes gone; a blank's braces
 * gone and its answer kept.
 */
function withoutNoteMarks(markdown: string): string {
  const links = parseWikiLinks(markdown);
  let out = '';
  let last = 0;
  for (const link of links) {
    out += markdown.slice(last, link.from) + wikiLinkLabel(link);
    last = link.to;
  }
  return (out + markdown.slice(last))
    .replace(/^(\s*>\s*)\[![\p{L}\p{N}_-]+\][+-]?/gmu, '$1')
    .replace(/\s\^[A-Za-z0-9][A-Za-z0-9-]{0,39}[ \t]*$/gm, '')
    .replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]\s+/gm, '$1')
    .replace(/\{\{(?:c\d{1,2}::)?((?:\$[^$\n]+\$|[^{}\n])+?)(?:::[^{}\n]*)?\}\}/g, '$1');
}

/** Markdown as words: headings, emphasis, links and list marks gone; formulas kept whole, as written. */
export function plainNoteText(markdown: string): string {
  // A whiteboard's JSON reads as its cards' words.
  return withoutNoteMarks(isCanvasBody(markdown) ? canvasText(markdown) : markdown)
    .split(MATH)
    .map((part, index) => (index % 2 === 1 ? part.replace(/\s+/g, ' ') : stripMarks(part)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The first lines of a note, for a row: "Verim $\eta = 1 - T_C/T_H$; sıcaklıklar
 * Kelvin…" — formulas whole (a cut never falls inside one), so the row can
 * draw them. A first heading that only repeats the title is left out.
 */
export function notePreview(body: string, max = 160, title: string | null = null): string {
  let text = body;
  const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text.trimStart());
  if (heading && title !== null && foldNoteText(heading[1]).trim() === foldNoteText(title).trim()) text = text.trimStart().slice(heading[0].length);
  const plain = plainNoteText(text);
  if (plain.length <= max) return plain;
  let out = '';
  for (const [index, part] of plain.split(MATH).entries()) {
    const room = max - 1 - out.length;
    if (room <= 0) break;
    if (index % 2 === 1) {
      if (part.length > room) break;
      out += part;
    } else {
      out += part.slice(0, room);
    }
  }
  return `${out.trimEnd()}…`;
}

/** A title for a note from its text: its first heading, else its first sentence, cut short. */
export function noteTitleFrom(markdown: string, fallback = 'Not'): string {
  const heading = /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/m.exec(markdown)?.[1];
  const source = heading ?? plainNoteText(markdown).split(/(?<=[.!?:])\s/)[0] ?? '';
  const clean = plainNoteText(source).replace(/\$+/g, '').trim();
  if (!clean) return fallback;
  return clean.length > 80 ? `${clean.slice(0, 79).trimEnd()}…` : clean;
}

/** Every word of `query` in the note's title, text, place or tags ("#formül" finds the tag). */
export function matchesNote(
  note: Pick<Note, 'title' | 'body' | 'courseName' | 'topicTitle' | 'taskTitle'> & Partial<Pick<Note, 'projectTitle' | 'projectPageTitle'>> & { tags?: readonly string[] },
  query: string,
): boolean {
  const words = foldNoteText(query)
    .split(/\s+/)
    .map((word) => word.replace(/^#+/, ''))
    .filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldNoteText(
    [note.title, note.body, note.courseName, note.topicTitle, note.taskTitle, note.projectTitle, note.projectPageTitle, ...(note.tags ?? [])].filter(Boolean).join(' '),
  );
  return words.every((word) => haystack.includes(word));
}

/** Where in the text the query was found, as a line around it; null when it is only in the title or place. */
export function noteSnippet(body: string, query: string, around = 70): string | null {
  const words = foldNoteText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const plain = plainNoteText(body);
  const folded = foldNoteText(plain);
  const hits = words.map((word) => folded.indexOf(word)).filter((at) => at >= 0);
  if (hits.length === 0) return null;
  const at = Math.min(...hits);
  let start = Math.max(0, at - around);
  let end = Math.min(plain.length, at + around * 2);
  // A formula is never cut in half: the line widens to take it whole.
  for (const match of plain.matchAll(MATH)) {
    const from = match.index ?? 0;
    const to = from + match[0].length;
    if (start > from && start < to) start = from;
    if (end > from && end < to) end = to;
  }
  let line = plain.slice(start, end);
  if (start > 0 && plain[start - 1] !== ' ' && !line.startsWith('$')) line = line.replace(/^\S*\s/, '');
  return line.trim();
}

/** Which kind of row a cited handle opens as a [[link]]: the rows a note can link to (a library attachment is a "file"). */
const CITED_ROW: Partial<Record<AssistantCitation['kind'], NoteRowKind>> = {
  task: 'task',
  topic: 'topic',
  course: 'course',
  exam: 'exam',
  mistake: 'mistake',
  attachment: 'file',
};

/**
 * An answer as a note that stands on its own: the thread's handles ("[K4]",
 * "[T12]") mean nothing outside the conversation, so each becomes a link into
 * the student's knowledge base — a topic, a task, an exam, a file as
 * `[[topic:<id>|Ad]]`, another note as `[[Başlık]]` — and the saved answer
 * joins the graph and the backlinks. What a note cannot link to (a memory, a
 * card) becomes its name; a web source becomes a link, and the sources are
 * listed at the end.
 */
export function answerAsNote(markdown: string, citations: readonly Pick<AssistantCitation, 'ref' | 'label' | 'url' | 'kind' | 'targetId'>[]): string {
  const byRef = new Map(citations.map((citation) => [citation.ref, citation]));
  const usedWeb: Pick<AssistantCitation, 'ref' | 'label' | 'url'>[] = [];
  const body = markdown.replace(/\[([TKDSHFEPMQCNZW](?:[0-9a-f]{8}|[1-9][0-9]{0,4}))\]/g, (whole, ref: string) => {
    const citation = byRef.get(ref);
    if (!citation) return whole;
    if (citation.url) {
      if (!usedWeb.some((item) => item.ref === ref)) usedWeb.push(citation);
      return `[${citation.label.replace(/[[\]]/g, '')}](${citation.url})`;
    }
    const row = CITED_ROW[citation.kind];
    if (row && citation.targetId) return rowLinkText(row, citation.targetId, citation.label);
    if (citation.kind === 'note' && citation.label.trim()) return noteLinkText(citation.label);
    return `**${citation.label.replace(/\*/g, '')}**`;
  });
  if (usedWeb.length === 0) return body.trim();
  const sources = usedWeb.map((source) => `- [${source.label.replace(/[[\]]/g, '')}](${source.url})`);
  return `${body.trim()}\n\n### Kaynaklar\n\n${sources.join('\n')}`;
}

const LETTER = ['A', 'B', 'C', 'D', 'E', 'F'];

/**
 * A quiz's notes as one note for the library: every noted question with what
 * the student marked, the key and why, and their note under it.
 */
export function quizNotesAsMarkdown(quiz: QuizArtifact, notes: readonly Pick<QuizNote, 'questionId' | 'body'>[]): string {
  const noteOf = new Map(notes.map((note) => [note.questionId, note.body]));
  const answerOf = new Map((quiz.result?.answers ?? []).map((answer) => [answer.questionId, answer]));
  const parts: string[] = [];
  if (quiz.result) parts.push(`Sonuç: **${quiz.result.correct}/${quiz.result.total}** doğru.`);
  quiz.questions.forEach((question, index) => {
    const note = noteOf.get(question.id);
    if (!note) return;
    const answer = answerOf.get(question.id);
    const lines = [`## Soru ${index + 1}`, '', question.prompt.trim()];
    if (question.choices.length > 0) {
      lines.push('', ...question.choices.map((choice, at) => `- **${LETTER[at] ?? '?'})** ${choice.replace(/\s*\n+\s*/g, ' ')}`));
    }
    if (answer) {
      const marked =
        question.choices.length > 0
          ? answer.choiceIndex === null
            ? 'boş bıraktım'
            : `${LETTER[answer.choiceIndex] ?? '?'} işaretledim`
          : answer.selfCorrect === null
            ? 'boş bıraktım'
            : 'kendim değerlendirdim';
      lines.push('', `Cevabım: ${marked} — ${answer.correct ? 'doğru' : 'yanlış'}.`);
    }
    const key = question.choices.length > 0 && question.answerIndex !== null ? `${LETTER[question.answerIndex] ?? '?'}) ` : '';
    lines.push('', `**Doğru cevap:** ${key}${question.answer.trim()}`);
    if (question.explanation.trim()) lines.push('', question.explanation.trim());
    lines.push('', `> **Notum:** ${note.trim().replace(/\n+/g, '\n> ')}`);
    parts.push(lines.join('\n'));
  });
  return parts.join('\n\n');
}

/** Why a note changed after one of its earlier versions (note_snapshots.reason, migration 20261101000200). */
export type NoteSnapshotReason = 'edit' | 'rename' | 'restore' | 'assistant' | 'tasks';

export const NOTE_SNAPSHOT_REASON_LABEL: Record<NoteSnapshotReason, string> = {
  edit: 'Senin düzenlemen',
  rename: 'Bağlı bir notun adı değişti',
  restore: 'Eski bir sürüm geri yüklendi',
  assistant: 'Asistanın düzeltmesi uygulandı',
  tasks: 'Satırlardan görev çıkarıldı',
};

/** How a note stood before it changed: kept by the database, newest 50 a note. */
export interface NoteSnapshot {
  id: string;
  noteId: string;
  title: string;
  body: string;
  /** What changed it afterwards. */
  reason: NoteSnapshotReason;
  createdAt: string;
}
