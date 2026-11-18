// Blanks in a note — `{{gizli}}` — for self-testing: the reading view hides
// what stands between the braces until it is tapped, and "Karta çevir" turns
// a block with blanks into a cloze card ({{c1::…}}, the Kartlar syntax).
// Braces inside code and formulas ($x^{{2}}$) are not blanks.
import { codeRanges } from './note-links.ts';

export interface ClozeMark {
  /** `{{` to `}}`. */
  from: number;
  to: number;
  /** What the blank hides (an Anki-style `c2::` and a `::hint` left out). */
  answer: string;
  /** The card number it was written with ({{c2::…}}), else null. */
  number: number | null;
}

const MATH = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g;
/** {{…}}: a formula inside may hold braces of its own. */
const BLANK = /\{\{((?:\$[^$\n]+\$|[^{}\n])+?)\}\}/g;

function masked(text: string, ranges: readonly (readonly [number, number])[]): string {
  if (ranges.length === 0) return text;
  const chars = text.split('');
  for (const [from, to] of ranges) for (let at = from; at < to && at < chars.length; at++) if (chars[at] !== '\n') chars[at] = ' ';
  return chars.join('');
}

/** Where math stands, outside code. */
function mathRanges(text: string, code: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  for (const match of masked(text, code).matchAll(MATH)) {
    const at = match.index ?? 0;
    out.push([at, at + match[0].length]);
  }
  return out;
}

/** The blanks of a text, in order; braces in code and inside formulas are not blanks. */
export function clozeMarks(text: string): ClozeMark[] {
  if (!text.includes('{{')) return [];
  const code = codeRanges(text);
  const math = mathRanges(text, code);
  // A blank may hold a formula ({{$E=mc^2$}}): only its braces must stand outside math.
  const inMath = (at: number) => math.some(([from, to]) => at >= from && at < to);
  const plain = masked(text, code);
  const out: ClozeMark[] = [];
  for (const match of plain.matchAll(BLANK)) {
    const from = match.index ?? 0;
    const to = from + match[0].length;
    if (inMath(from) || inMath(to - 1)) continue;
    const inner = text.slice(from + 2, to - 2);
    const numbered = /^c(\d{1,2})::/.exec(inner);
    const answer = (numbered ? inner.slice(numbered[0].length) : inner).split('::')[0]?.trim() ?? '';
    if (!answer) continue;
    out.push({ from, to, answer, number: numbered ? Number(numbered[1]) : null });
  }
  return out;
}

/** A block with blanks as a cloze card's text: each `{{x}}` becomes `{{c1::x}}`, `{{c2::x}}`… (a numbered one keeps its number). */
export function toCardCloze(text: string): string {
  const marks = clozeMarks(text);
  if (marks.length === 0) return text;
  const used = new Set(marks.flatMap((mark) => (mark.number === null ? [] : [mark.number])));
  let next = 1;
  let out = '';
  let last = 0;
  for (const mark of marks) {
    out += text.slice(last, mark.from);
    if (mark.number !== null) {
      out += text.slice(mark.from, mark.to);
    } else {
      while (used.has(next)) next++;
      used.add(next);
      // What was written between the braces stays whole: a ::hint goes with it.
      out += `{{c${next}::${text.slice(mark.from + 2, mark.to - 2).trim()}}}`;
    }
    last = mark.to;
  }
  return out + text.slice(last);
}
