// Boşluk doldurma (cloze) cards.
//
// One text, several blanks: "Gauss yasası {{c1::kapalı}} bir yüzeyden geçen
// {{c2::elektrik akısını}} verir." makes two cards — c1 asks the first blank
// with the second shown, c2 the other way round. A blank may carry a hint
// after a second "::" ("{{c1::kapalı::ne tür yüzey?}}"). The same number may
// appear more than once: those blanks are asked together.
//
// A blank is read with its braces counted, not by a pattern: LaTeX is full of
// "}}" ("{{c1::$\frac{Q}{\varepsilon_0}$}}"), and a blank ends only at the
// first "}}" outside every brace its answer opened. A blank may hold a whole
// formula ($…$ inside it) or sit inside one ("$\Phi = {{c1::Q/\varepsilon_0}}$"):
// inside math it is drawn as a box, which KaTeX can show; […] there would
// break the formula.

/** The blank shown in place of the asked text. */
export const CLOZE_BLANK = '[…]';

export interface ClozePart {
  index: number;
  answer: string;
  hint: string | null;
}

interface ClozeMatch extends ClozePart {
  start: number;
  /** Just past the closing "}}". */
  end: number;
  /** The blank sits inside a formula ($…$, $$…$$, \(…\), \[…\]). */
  inMath: boolean;
}

const OPEN = /\{\{c(\d{1,2})::/y;

/**
 * Where math is: for every character, whether it sits inside $…$, $$…$$,
 * \(…\) or \[…\]. An escaped "\$" is a dollar, not a delimiter. Also says
 * whether the text leaves a formula open at its end.
 */
function mathMask(text: string): { mask: boolean[]; open: boolean } {
  const mask = new Array<boolean>(text.length).fill(false);
  let open: '$' | '$$' | '\\(' | '\\[' | null = null;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      const next = text[i + 1];
      if (open === null && (next === '(' || next === '[')) {
        open = next === '(' ? '\\(' : '\\[';
        mask[i] = mask[i + 1] = true;
      } else if ((open === '\\(' && next === ')') || (open === '\\[' && next === ']')) {
        mask[i] = mask[i + 1] = true;
        open = null;
      } else if (open !== null) {
        mask[i] = true;
        if (i + 1 < text.length) mask[i + 1] = true;
      }
      i += 2;
      continue;
    }
    if (ch === '$') {
      const double = text[i + 1] === '$';
      if (open === null) {
        open = double ? '$$' : '$';
        mask[i] = true;
        if (double) mask[i + 1] = true;
        i += double ? 2 : 1;
        continue;
      }
      if (open === '$$' && double) {
        mask[i] = mask[i + 1] = true;
        open = null;
        i += 2;
        continue;
      }
      if (open === '$') {
        mask[i] = true;
        open = null;
        i += 1;
        continue;
      }
    }
    if (open !== null) mask[i] = true;
    i += 1;
  }
  return { mask, open: open !== null };
}

/** Every blank, with where it is: braces counted, an escaped "\{" or "\}" left out of the count. */
function scan(text: string): ClozeMatch[] {
  const found: ClozeMatch[] = [];
  let math: boolean[] | null = null;
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf('{{c', from);
    if (at < 0) break;
    OPEN.lastIndex = at;
    const head = OPEN.exec(text);
    if (!head) {
      from = at + 1;
      continue;
    }
    const bodyStart = at + head[0].length;
    let depth = 0;
    let separator = -1;
    let close = -1;
    for (let j = bodyStart; j < text.length; j++) {
      const ch = text[j];
      if (ch === '\\' && (text[j + 1] === '{' || text[j + 1] === '}')) {
        j++;
        continue;
      }
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        if (depth > 0) depth--;
        else if (text[j + 1] === '}') {
          close = j;
          break;
        }
      } else if (ch === ':' && text[j + 1] === ':' && depth === 0 && separator < 0) {
        separator = j;
        j++;
      }
    }
    const answer = close < 0 ? '' : text.slice(bodyStart, separator >= 0 ? separator : close).trim();
    if (close < 0 || answer.length === 0) {
      from = at + 1;
      continue;
    }
    math ??= mathMask(text).mask;
    const hint = separator >= 0 ? text.slice(separator + 2, close).trim() : '';
    found.push({ start: at, end: close + 2, index: Number(head[1]), answer, hint: hint || null, inMath: math[at] ?? false });
    from = close + 2;
  }
  return found;
}

/** The text with each blank replaced by what `draw` makes of it. */
function rebuild(text: string, draw: (match: ClozeMatch) => string): string {
  let out = '';
  let last = 0;
  for (const match of scan(text)) {
    out += text.slice(last, match.start) + draw(match);
    last = match.end;
  }
  return out + text.slice(last);
}

/** Every blank of a text, in order. */
export function clozeParts(text: string): ClozePart[] {
  return scan(text).map(({ index, answer, hint }) => ({ index, answer, hint }));
}

/** The card numbers a text makes: 1, 2… each once, in order, within 1–20. */
export function clozeNumbers(text: string): number[] {
  return [...new Set(clozeParts(text).map((part) => part.index))].filter((index) => index >= 1 && index <= 20).sort((a, b) => a - b);
}

export function isCloze(text: string): boolean {
  return clozeNumbers(text).length > 0;
}

/** A hint as plain words inside \text{…}: the characters TeX would read as commands go. */
const texText = (text: string): string => text.replace(/[\\{}$&#^_%~]/g, '').trim();

export interface RenderClozeOptions {
  /** The hidden blank in bold too, so a screen can draw it as a gap ("**[…]**"). */
  markBlank?: boolean;
}

/**
 * The text as card `index` shows it: its own blanks hidden ([…] or the
 * hint), every other blank as plain words. `reveal` shows the answers in
 * bold where the blanks were. Inside a formula, the hidden blank is a box
 * ($\boxed{\ldots}$) and the revealed answer a boxed term.
 */
export function renderCloze(text: string, index: number, reveal: boolean, options: RenderClozeOptions = {}): string {
  return rebuild(text, (match) => {
    if (match.index !== index) return match.answer;
    if (match.inMath) {
      if (reveal) return `\\boxed{${match.answer}}`;
      return match.hint ? `\\boxed{\\text{${texText(match.hint)}}}` : '\\boxed{\\,\\ldots\\,}';
    }
    if (reveal) return `**${match.answer}**`;
    const blank = match.hint ? `[${match.hint}]` : CLOZE_BLANK;
    return options.markBlank ? `**${blank}**` : blank;
  });
}

export interface ClozeAnswerOptions {
  /** An answer that sat inside a formula comes back as one ($…$), so a screen can draw it. */
  asMath?: boolean;
}

/** What card `index` asks for: its answers, joined. */
export function clozeAnswer(text: string, index: number, options: ClozeAnswerOptions = {}): string {
  return scan(text)
    .filter((match) => match.index === index)
    .map((match) => (options.asMath && match.inMath ? `$${match.answer}$` : match.answer))
    .join(' · ');
}

/** The text with every blank as plain words: what a search or a list shows. */
export function clozePlain(text: string): string {
  return rebuild(text, (match) => match.answer);
}

/** Every blank renumbered as c1: one card asking all of them together. */
export function collapseCloze(text: string): string {
  return rebuild(text, (match) => `{{c1::${match.answer}${match.hint ? `::${match.hint}` : ''}}}`);
}

/** Card `index` alone: its blanks kept (as c1), every other blank as plain words — one card of a note. */
export function isolateCloze(text: string, index: number): string {
  return rebuild(text, (match) =>
    match.index === index ? `{{c1::${match.answer}${match.hint ? `::${match.hint}` : ''}}}` : match.answer,
  );
}

/**
 * A blank that cuts a formula in two — "{{c1::$x}} + y$" — opens math in the
 * answer and closes it outside: neither half can be drawn. A blank around a
 * whole formula, or wholly inside one, is fine.
 */
export function clozeSplitsMath(text: string): boolean {
  return scan(text).some((match) => mathMask(match.answer).open || (match.hint !== null && mathMask(match.hint).open));
}

/**
 * "{{c1::…}}" written as "{{c::…}}", "{{ c1 :: … }}" or with the numbers
 * missing — what a writer (or a hurried student) may hand in — mended into
 * the one shape the cards read. Unnumbered blanks get the next free number.
 */
export function normalizeCloze(text: string): string {
  const numbered = text.replace(/\{\{\s*c(\d{1,2})\s*::\s*/g, '{{c$1::').replace(/\s*\}\}/g, '}}');
  let next = Math.max(0, ...clozeParts(numbered).map((part) => part.index));
  return numbered.replace(/\{\{\s*c?\s*::\s*/g, () => `{{c${++next}::`);
}
