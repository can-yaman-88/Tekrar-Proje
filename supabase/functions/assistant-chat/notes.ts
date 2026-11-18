// A note as the model reads it: its links as words (no row id reaches the
// model), one heading's section when asked for one, and — when it is too long
// for the room it has — cut heading by heading: whole sections in order while
// they fit, then the headings left out, so the model can ask for one of them.
import { canvasText, isCanvasBody } from '../_shared/domain/note-canvas.ts';
import { headingSection, noteOutline, readableNoteText } from '../_shared/domain/note-links.ts';
import { sanitiseForPrompt } from '../_shared/llm/guards.ts';

export interface NoteSection {
  heading: string | null;
  level: number;
  text: string;
}

/** The note cut at its headings: what comes before the first one, then each heading with what follows it. */
export function noteSections(body: string): NoteSection[] {
  const outline = noteOutline(body);
  if (outline.length === 0) return [{ heading: null, level: 0, text: body }];
  const sections: NoteSection[] = [];
  const first = outline[0]?.from ?? 0;
  if (body.slice(0, first).trim()) sections.push({ heading: null, level: 0, text: body.slice(0, first) });
  outline.forEach((item, index) => {
    const end = outline[index + 1]?.from ?? body.length;
    sections.push({ heading: item.text, level: item.level, text: body.slice(item.from, end) });
  });
  return sections;
}

/** The section under a heading (down to the next heading as high), or null when the note has no such heading. */
export const sectionOf = headingSection;

/**
 * A note's text for the prompt, within `max` characters: one heading's
 * section when one is asked for, else the whole note — cut at its headings
 * when it does not fit, never in the middle of a section unless the first
 * section alone is too long.
 */
export function noteForPrompt(body: string, options: { heading?: string | null; max: number }): { text: string; missingHeading: boolean } {
  // A whiteboard is read as its cards' words and its arrows, not as JSON.
  const readable = readableNoteText(isCanvasBody(body) ? canvasText(body) : body);
  let source = readable;
  let missingHeading = false;
  if (options.heading) {
    const section = sectionOf(readable, options.heading);
    if (section === null) missingHeading = true;
    else source = section;
  }
  const clean = sanitiseForPrompt(source, Number.MAX_SAFE_INTEGER);
  if (clean.length <= options.max) return { text: clean || '(boş not)', missingHeading };

  const sections = noteSections(source);
  const kept: string[] = [];
  const left: string[] = [];
  let used = 0;
  // Room for the closing line naming what was left out.
  const room = Math.max(200, options.max - 400);
  for (const section of sections) {
    const text = section.text.trim();
    if (left.length === 0 && used + text.length + 2 <= room) {
      kept.push(text);
      used += text.length + 2;
    } else if (kept.length === 0) {
      kept.push(sanitiseForPrompt(text, room));
      used = room;
    } else if (section.heading) {
      left.push(section.heading);
    }
  }
  const tail = left.length
    ? `\n\n…[kısaltıldı — okunmayan bölümler: ${left.slice(0, 20).map((heading) => `"${heading}"`).join(', ')}${left.length > 20 ? ` ve ${left.length - 20} bölüm daha` : ''}; birini noteReads ile heading vererek oku]`
    : '\n…[kısaltıldı]';
  return { text: `${kept.join('\n\n')}${tail}`, missingHeading };
}

/** One line of NOTES: what the note is, where it sits, its tags, when it last changed — never its text. */
export function noteIndexCells(note: { title: string; kind: string; tags: readonly string[] }): string[] {
  return [`"${sanitiseForPrompt(note.title, 120).replace(/"/g, "'")}"`, NOTE_KIND_WORD[note.kind] ?? 'not', note.tags.length ? note.tags.slice(0, 6).map((tag) => `#${tag}`).join(' ') : '-'];
}

const NOTE_KIND_WORD: Record<string, string> = {
  general: 'not',
  lecture: 'ders notu',
  concept: 'kavram notu',
  feynman: 'Feynman kağıdı',
  daily: 'günlük not',
  canvas: 'beyaz tahta',
};
