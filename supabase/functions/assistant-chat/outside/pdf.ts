// A study document — Markdown, as the material writer produces it — set as
// an A4 PDF the student can print, annotate and keep with a topic.
//
// The Markdown is the writer's own small dialect: headings, paragraphs with
// **bold**, *italic*, `code` and $math$, bullet and numbered lists (nested
// by indentation), quotes, fenced code, $$display math$$, pipe tables and
// rules. Formulas are typeset by MathJax and drawn as vector paths
// (math-pdf.ts) — stacked fractions, roots, limits, matrices — on lines that
// grow to hold them; one MathJax cannot read prints as Unicode text
// (latex.ts). Formulas a JSON string broke are mended first (math-text.ts).
// The fonts are DejaVu, embedded and subset, so ç ğ ı İ ö ş ü, Greek and
// operators print on every device; a character the fonts lack is decomposed
// or left out, never a tofu box.
// First: fontkit needs Math.LN2, which the edge runtime starts with as 0.
import '../../_shared/runtime-math.ts';
import fontkit from '@pdf-lib/fontkit';
import { type PDFFont, type PDFPage, PDFDocument, rgb, type RGB } from 'pdf-lib';
import { prepareMathText } from '../../_shared/domain/math-text.ts';
import { DEJAVU_MONO, DEJAVU_SANS, DEJAVU_SANS_BOLD, DEJAVU_SANS_OBLIQUE } from './fonts.ts';
import { latexToUnicode } from './latex.ts';
import { type MathBox, MathSetter } from './math-pdf.ts';

export type InlineStyle = 'regular' | 'bold' | 'italic' | 'mono';

export interface Run {
  /** For a formula: its Unicode reading, printed when it cannot be typeset. */
  text: string;
  style: InlineStyle;
  /** Links print their address in grey after the text. */
  muted?: boolean;
  /** A formula's TeX, typeset inline. */
  math?: string;
}

export type Block =
  | { type: 'heading'; level: number; runs: Run[] }
  | { type: 'paragraph'; runs: Run[] }
  | { type: 'list'; items: { level: number; marker: string; runs: Run[] }[] }
  | { type: 'quote'; runs: Run[] }
  | { type: 'code'; lines: string[] }
  | { type: 'math'; tex: string; text: string }
  | { type: 'table'; header: Run[][]; rows: Run[][][] }
  | { type: 'rule' }
  | { type: 'pagebreak' };

// ---------------------------------------------------------------------------
// Markdown → blocks
// ---------------------------------------------------------------------------

/** Inline Markdown as styled runs. Unclosed markers are kept as text. */
export function parseInline(text: string, base: InlineStyle = 'regular'): Run[] {
  const runs: Run[] = [];
  let plain = '';
  const flush = () => {
    if (plain) runs.push({ text: plain, style: base });
    plain = '';
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const char = text[i]!;
    if (char === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!$|]/.test(text[i + 1]!)) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (char === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i) {
        flush();
        runs.push({ text: text.slice(i + 1, close), style: 'mono' });
        i = close + 1;
        continue;
      }
    }
    if (char === '$' && text[i + 1] !== '$') {
      const close = text.indexOf('$', i + 1);
      if (close > i + 1 && !text.slice(i + 1, close).includes('\n')) {
        flush();
        const tex = text.slice(i + 1, close);
        runs.push({ text: latexToUnicode(tex), style: base === 'bold' ? 'bold' : 'regular', math: tex });
        i = close + 1;
        continue;
      }
    }
    if (rest.startsWith('$$')) {
      const close = text.indexOf('$$', i + 2);
      if (close > i + 2) {
        flush();
        const tex = text.slice(i + 2, close);
        runs.push({ text: latexToUnicode(tex), style: 'regular', math: tex });
        i = close + 2;
        continue;
      }
    }
    const strong = /^(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/.exec(rest);
    if (strong && (strong[1] === '**' || !/\w/.test(text[i - 1] ?? ''))) {
      flush();
      runs.push(...parseInline(strong[2]!, 'bold'));
      i += strong[0].length;
      continue;
    }
    const emphasis = /^(\*|_)(?=\S)([^*_\n]+?)(?<=\S)\1(?![*_])/.exec(rest);
    if (emphasis && (emphasis[1] === '*' || (!/\w/.test(text[i - 1] ?? '') && !/\w/.test(rest[emphasis[0].length] ?? '')))) {
      flush();
      runs.push(...parseInline(emphasis[2]!, base === 'bold' ? 'bold' : 'italic'));
      i += emphasis[0].length;
      continue;
    }
    const image = /^!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/.exec(rest);
    if (image) {
      flush();
      runs.push({ text: `[görsel${image[1] ? `: ${image[1]}` : ''}]`, style: 'italic', muted: true });
      i += image[0].length;
      continue;
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)[^)]*\)/.exec(rest);
    if (link) {
      flush();
      runs.push(...parseInline(link[1]!, base));
      if (/^https?:\/\//.test(link[2]!) && link[2] !== link[1]) runs.push({ text: ` (${link[2]})`, style: 'regular', muted: true });
      i += link[0].length;
      continue;
    }
    plain += char;
    i++;
  }
  flush();
  return runs;
}

const LIST_ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += trimmed[i];
  }
  cells.push(cell.trim());
  return cells;
}

export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed === '') {
      i++;
      continue;
    }
    const fence = /^(```|~~~)/.exec(trimmed);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) code.push(lines[i++]!);
      i++;
      blocks.push({ type: 'code', lines: code });
      continue;
    }
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const open = trimmed.startsWith('$$') ? '$$' : '\\[';
      const close = open === '$$' ? '$$' : '\\]';
      let body = trimmed.slice(2);
      if (body.includes(close)) {
        body = body.slice(0, body.indexOf(close));
        i++;
      } else {
        i++;
        while (i < lines.length && !lines[i]!.includes(close)) body += `\n${lines[i++]!}`;
        if (i < lines.length) body += `\n${lines[i]!.slice(0, lines[i]!.indexOf(close))}`;
        i++;
      }
      blocks.push({ type: 'math', tex: body.trim(), text: latexToUnicode(body.replace(/\\\\/g, '\n')) });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]!.length, runs: parseInline(heading[2]!) });
      i++;
      continue;
    }
    if (trimmed === '<!-- pagebreak -->') {
      blocks.push({ type: 'pagebreak' });
      i++;
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      blocks.push({ type: 'rule' });
      i++;
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]!)) {
      const header = tableCells(trimmed).map((cell) => parseInline(cell));
      i += 2;
      const rows: Run[][][] = [];
      while (i < lines.length && lines[i]!.trim().includes('|') && lines[i]!.trim() !== '') {
        rows.push(tableCells(lines[i]!).map((cell) => parseInline(cell)));
        i++;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quoted: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) quoted.push(lines[i++]!.trim().replace(/^>\s?/, ''));
      blocks.push({ type: 'quote', runs: parseInline(quoted.join(' ')) });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const items: { level: number; marker: string; runs: Run[]; text: string; indent: number }[] = [];
      const indents: number[] = [];
      while (i < lines.length) {
        const current = lines[i]!;
        const item = LIST_ITEM.exec(current);
        if (item) {
          const indent = item[1]!.length;
          while (indents.length > 0 && indent < indents[indents.length - 1]!) indents.pop();
          if (indents.length === 0 || indent > indents[indents.length - 1]!) indents.push(indent);
          const marker = /^\d/.test(item[2]!) ? `${item[2]!.replace(')', '.')}` : '•';
          items.push({ level: Math.min(indents.length - 1, 4), marker, runs: [], text: item[3]!, indent });
          i++;
        } else if (current.trim() !== '' && /^\s{2,}/.test(current) && items.length > 0) {
          items[items.length - 1]!.text += ` ${current.trim()}`;
          i++;
        } else break;
      }
      blocks.push({ type: 'list', items: items.map((item) => ({ level: item.level, marker: item.marker, runs: parseInline(item.text) })) });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      const text = current.trim();
      if (text === '' || /^(#{1,6})\s/.test(text) || /^(```|~~~)/.test(text) || text.startsWith('>') || text.startsWith('$$')) break;
      if (LIST_ITEM.test(current) && paragraph.length > 0) break;
      if (text.includes('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]!)) break;
      paragraph.push(text);
      i++;
    }
    if (paragraph.length === 0) {
      blocks.push({ type: 'paragraph', runs: parseInline(trimmed) });
      i++;
    } else {
      blocks.push({ type: 'paragraph', runs: parseInline(paragraph.join(' ')) });
    }
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { top: 64, bottom: 60, side: 56 };
const CONTENT_WIDTH = PAGE.width - MARGIN.side * 2;
const COLOR = {
  text: rgb(0.13, 0.15, 0.19),
  heading: rgb(0.07, 0.09, 0.15),
  accent: rgb(0.29, 0.27, 0.78),
  muted: rgb(0.42, 0.45, 0.5),
  rule: rgb(0.85, 0.86, 0.89),
  codeBackground: rgb(0.96, 0.96, 0.97),
  tableHeader: rgb(0.94, 0.94, 0.98),
};
const BODY_SIZE = 10.5;
const HEADING_SIZE = [18, 14, 12, 11, 11, 11];
const DISPLAY_MATH_SIZE = 11.5;
/**
 * MathJax's TeX fonts beside DejaVu: Computer Modern's letters are smaller
 * for the same size (its x-height is 0.43 em to DejaVu's 0.55), so formulas
 * are set a little larger to sit level with the words around them.
 */
const MATH_SCALE = 1.12;
/** Room kept above and below a formula that is taller than the line. */
const MATH_PAD = 1.5;

interface Fonts {
  font: Record<InlineStyle, PDFFont>;
  /** The characters each font can draw. */
  covers: Record<InlineStyle, Set<number>>;
}

const fontBytes = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Text the font can draw: what it lacks is decomposed (é → e + ´) or left out. */
export function drawable(text: string, covers: Set<number>): string {
  let out = '';
  for (const char of text.normalize('NFC')) {
    const code = char.codePointAt(0)!;
    if (covers.has(code)) {
      out += char;
      continue;
    }
    if (/\s/.test(char)) {
      out += ' ';
      continue;
    }
    const parts = [...char.normalize('NFKD')].filter((part) => covers.has(part.codePointAt(0)!));
    out += parts.join('');
  }
  return out;
}

interface Atom {
  text: string;
  style: InlineStyle;
  muted: boolean;
  width: number;
  space: boolean;
  /** A typeset formula, drawn at `scale` (below 1 when it had to shrink to fit the line). */
  math?: MathBox;
  scale?: number;
}

/** A line's room above and below its baseline: the text's, or a formula's when it is taller. */
function lineMetrics(line: readonly Atom[], size: number): { ascent: number; descent: number } {
  let ascent = size;
  let descent = size * 0.45;
  for (const atom of line) {
    if (!atom.math) continue;
    const scale = atom.scale ?? 1;
    ascent = Math.max(ascent, atom.math.height * scale + MATH_PAD);
    descent = Math.max(descent, atom.math.depth * scale + MATH_PAD);
  }
  return { ascent, descent };
}

class Layout {
  private readonly pages: PDFPage[] = [];
  private page!: PDFPage;
  private y = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly math: MathSetter | null = null,
  ) {
    this.newPage();
  }

  get pageList(): readonly PDFPage[] {
    return this.pages;
  }

  newPage(): void {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.pages.push(this.page);
    this.y = PAGE.height - MARGIN.top;
  }

  /** Room for `height` more points on this page, or a new page. */
  ensure(height: number): void {
    if (this.y - height < MARGIN.bottom) this.newPage();
  }

  gap(points: number): void {
    this.y -= points;
  }

  /** `maxWidth`: a formula wider than this is shrunk to it — a formula is never broken across lines. */
  private atoms(runs: readonly Run[], size: number, maxWidth = Number.POSITIVE_INFINITY): Atom[] {
    const atoms: Atom[] = [];
    for (const run of runs) {
      const box = run.math !== undefined && this.math ? this.math.box(run.math, false, size * MATH_SCALE) : null;
      if (box) {
        atoms.push({ text: '', style: run.style, muted: false, width: Math.min(box.width, maxWidth), space: false, math: box, scale: Math.min(1, maxWidth / box.width) });
        continue;
      }
      const text = drawable(run.text.replace(/\s+/g, ' '), this.fonts.covers[run.style]);
      for (const piece of text.split(/( )/)) {
        if (piece === '') continue;
        const space = piece === ' ';
        atoms.push({
          text: piece,
          style: run.style,
          muted: run.muted === true,
          width: this.fonts.font[run.style].widthOfTextAtSize(piece, size),
          space,
        });
      }
    }
    return atoms;
  }

  /** Runs broken into lines no wider than `width`; breaks fall on spaces, or inside a word too long for a line. */
  wrap(runs: readonly Run[], size: number, width: number): Atom[][] {
    const atoms = this.atoms(runs, size, width);
    const lines: Atom[][] = [];
    let line: Atom[] = [];
    let lineWidth = 0;
    let pendingSpace: Atom | null = null;
    let word: Atom[] = [];

    const placeWord = () => {
      if (word.length === 0) return;
      const wordWidth = word.reduce((sum, atom) => sum + atom.width, 0);
      const spaceWidth = pendingSpace && line.length > 0 ? pendingSpace.width : 0;
      if (line.length > 0 && lineWidth + spaceWidth + wordWidth > width) {
        lines.push(line);
        line = [];
        lineWidth = 0;
      } else if (pendingSpace && line.length > 0) {
        line.push(pendingSpace);
        lineWidth += pendingSpace.width;
      }
      pendingSpace = null;
      if (wordWidth <= width) {
        line.push(...word);
        lineWidth += wordWidth;
      } else {
        // A word wider than the line: cut it by characters; a formula stays whole.
        for (const atom of word) {
          if (atom.math) {
            if (lineWidth + atom.width > width && line.length > 0) {
              lines.push(line);
              line = [];
              lineWidth = 0;
            }
            line.push(atom);
            lineWidth += atom.width;
            continue;
          }
          for (const char of atom.text) {
            const charWidth = this.fonts.font[atom.style].widthOfTextAtSize(char, size);
            if (lineWidth + charWidth > width && line.length > 0) {
              lines.push(line);
              line = [];
              lineWidth = 0;
            }
            line.push({ ...atom, text: char, width: charWidth });
            lineWidth += charWidth;
          }
        }
      }
      word = [];
    };

    for (const atom of atoms) {
      if (atom.space) {
        placeWord();
        pendingSpace = atom;
      } else word.push(atom);
    }
    placeWord();
    if (line.length > 0) lines.push(line);
    return lines;
  }

  private drawLine(line: readonly Atom[], x: number, baseline: number, size: number, color: RGB): void {
    let cursor = x;
    for (const atom of line) {
      if (atom.math) {
        atom.math.draw(this.page, cursor, baseline, atom.muted ? COLOR.muted : color, atom.scale ?? 1);
      } else if (!atom.space) {
        this.page.drawText(atom.text, {
          x: cursor,
          y: baseline,
          size,
          font: this.fonts.font[atom.style],
          color: atom.muted ? COLOR.muted : color,
        });
      }
      cursor += atom.width;
    }
  }

  /** Lines of text from `x`, a page break wherever the page ends. */
  text(
    runs: readonly Run[],
    options: { size?: number; x?: number; width?: number; color?: RGB; align?: 'left' | 'center'; before?: (top: number, height: number) => void },
  ): void {
    const size = options.size ?? BODY_SIZE;
    const x = options.x ?? MARGIN.side;
    const width = options.width ?? CONTENT_WIDTH - (x - MARGIN.side);
    for (const line of this.wrap(runs, size, width)) {
      const { ascent, descent } = lineMetrics(line, size);
      const lineHeight = ascent + descent;
      this.ensure(lineHeight);
      const lineWidth = line.reduce((sum, atom) => sum + atom.width, 0);
      const start = options.align === 'center' ? x + Math.max(0, (width - lineWidth) / 2) : x;
      options.before?.(this.y, lineHeight);
      this.drawLine(line, start, this.y - ascent, size, options.color ?? COLOR.text);
      this.y -= lineHeight;
    }
  }

  /**
   * A display formula, centred on lines of its own; shrunk to the page's
   * width when it is wider. Null when MathJax could not read it.
   */
  displayMath(tex: string): boolean {
    const box = this.math?.box(tex, true, DISPLAY_MATH_SIZE * MATH_SCALE) ?? null;
    if (!box) return false;
    const scale = Math.min(1, CONTENT_WIDTH / box.width);
    const height = (box.height + box.depth) * scale + 8;
    this.ensure(height);
    const baseline = this.y - 4 - box.height * scale;
    box.draw(this.page, MARGIN.side + (CONTENT_WIDTH - box.width * scale) / 2, baseline, COLOR.text, scale);
    this.y -= height;
    return true;
  }

  heading(level: number, runs: readonly Run[]): void {
    const size = HEADING_SIZE[level - 1] ?? BODY_SIZE;
    // A heading never ends a page alone.
    this.ensure(size * 1.45 + BODY_SIZE * 3);
    this.gap(level <= 2 ? 10 : 6);
    this.text(runs.map((run) => ({ ...run, style: run.style === 'mono' ? 'mono' : 'bold' })), { size, color: level === 1 ? COLOR.accent : COLOR.heading });
    if (level <= 2) {
      this.page.drawLine({
        start: { x: MARGIN.side, y: this.y + 2 },
        end: { x: PAGE.width - MARGIN.side, y: this.y + 2 },
        thickness: level === 1 ? 1.2 : 0.6,
        color: level === 1 ? COLOR.accent : COLOR.rule,
      });
    }
    this.gap(6);
  }

  rule(): void {
    this.ensure(14);
    this.gap(6);
    this.page.drawLine({ start: { x: MARGIN.side, y: this.y }, end: { x: PAGE.width - MARGIN.side, y: this.y }, thickness: 0.6, color: COLOR.rule });
    this.gap(8);
  }

  code(lines: readonly string[]): void {
    const size = 9;
    this.gap(2);
    const indentUnit = this.fonts.font.mono.widthOfTextAtSize(' ', size);
    for (const raw of lines.length ? lines : ['']) {
      // Leading spaces are the code's own structure: kept as an offset, since wrapping folds spaces.
      if (raw.trim() === '') {
        const height = size * 1.45;
        this.ensure(height);
        this.page.drawRectangle({ x: MARGIN.side, y: this.y - height, width: CONTENT_WIDTH, height, color: COLOR.codeBackground });
        this.y -= height;
        continue;
      }
      const leading = Math.min(40, /^ */.exec(raw)![0].length);
      const runs: Run[] = [{ text: raw.trimStart(), style: 'mono' }];
      this.text(runs, {
        size,
        x: MARGIN.side + 8 + leading * indentUnit,
        width: CONTENT_WIDTH - 16 - leading * indentUnit,
        before: (top, height) =>
          this.page.drawRectangle({ x: MARGIN.side, y: top - height, width: CONTENT_WIDTH, height, color: COLOR.codeBackground }),
      });
    }
    this.gap(8);
  }

  quote(runs: readonly Run[]): void {
    this.text(
      runs.map((run) => ({ ...run, style: run.style === 'regular' ? 'italic' : run.style })),
      {
        x: MARGIN.side + 14,
        color: COLOR.muted,
        before: (top, height) =>
          this.page.drawRectangle({ x: MARGIN.side + 2, y: top - height, width: 2.5, height, color: COLOR.accent }),
      },
    );
    this.gap(6);
  }

  table(header: Run[][], rows: Run[][][]): void {
    const columns = Math.max(header.length, ...rows.map((row) => row.length));
    if (columns === 0) return;
    const size = 9.5;
    const pad = 4;
    const natural = Array.from({ length: columns }, (_, column) =>
      Math.max(
        30,
        ...[header, ...rows].map((row) =>
          this.atoms(
            (row[column] ?? []).map((run) => (row === header ? { ...run, style: 'bold' as const } : run)),
            size,
          ).reduce((sum, atom) => sum + atom.width, 0) + pad * 2 + 1,
        ),
      ),
    );
    const total = natural.reduce((sum, value) => sum + value, 0);
    const widths =
      total <= CONTENT_WIDTH
        ? natural
        : (() => {
            const floor = Math.min(70, CONTENT_WIDTH / columns);
            const share = natural.map((value) => Math.max(floor, (value / total) * CONTENT_WIDTH));
            const scale = CONTENT_WIDTH / share.reduce((sum, value) => sum + value, 0);
            return share.map((value) => value * scale);
          })();

    const drawRow = (cells: Run[][], isHeader: boolean) => {
      const wrapped = widths.map((width, column) =>
        this.wrap(
          (cells[column] ?? []).map((run) => (isHeader ? { ...run, style: 'bold' as const } : run)),
          size,
          width - pad * 2,
        ),
      );
      // Each line as tall as its own text or formulas: a cell with a fraction gets the room for it.
      const metrics = wrapped.map((lines) =>
        lines.map((line) => {
          const { ascent, descent } = lineMetrics(line, size);
          return { ascent: Math.max(ascent, size), height: Math.max(size * 1.4, ascent + descent) };
        }),
      );
      const height = Math.max(size * 1.4, ...metrics.map((lines) => lines.reduce((sum, line) => sum + line.height, 0))) + pad * 2;
      if (this.y - height < MARGIN.bottom) {
        this.newPage();
        if (!isHeader && header.length > 0) drawRow(header, true);
      }
      let x = MARGIN.side;
      const top = this.y;
      for (const [column, lines] of wrapped.entries()) {
        const width = widths[column]!;
        this.page.drawRectangle({
          x,
          y: top - height,
          width,
          height,
          borderColor: COLOR.rule,
          borderWidth: 0.6,
          color: isHeader ? COLOR.tableHeader : undefined,
        });
        let lineTop = top - pad;
        lines.forEach((line, index) => {
          const metric = metrics[column]![index]!;
          this.drawLine(line, x + pad, lineTop - metric.ascent, size, COLOR.text);
          lineTop -= metric.height;
        });
        x += width;
      }
      this.y -= height;
    };
    this.gap(2);
    if (header.length > 0) drawRow(header, true);
    for (const row of rows) drawRow(row, false);
    this.gap(10);
  }

  list(items: { level: number; marker: string; runs: Run[] }[]): void {
    for (const item of items) {
      const indent = MARGIN.side + 6 + item.level * 16;
      const markerWidth = item.marker === '•' ? 10 : this.fonts.font.regular.widthOfTextAtSize(`${item.marker} `, BODY_SIZE) + 2;
      const lines = this.wrap(item.runs, BODY_SIZE, CONTENT_WIDTH - (indent - MARGIN.side) - markerWidth);
      lines.forEach((line, index) => {
        const { ascent, descent } = lineMetrics(line, BODY_SIZE);
        this.ensure(ascent + descent);
        if (index === 0) {
          this.page.drawText(item.marker, {
            x: indent,
            y: this.y - ascent,
            size: BODY_SIZE,
            font: this.fonts.font[item.marker === '•' ? 'regular' : 'bold'],
            color: COLOR.accent,
          });
        }
        this.drawLine(line, indent + markerWidth, this.y - ascent, BODY_SIZE, COLOR.text);
        this.y -= ascent + descent;
      });
      this.gap(1.5);
    }
    this.gap(5);
  }

  /** The title block on the first page. */
  title(title: string, subtitle: string): void {
    this.text([{ text: title, style: 'bold' }], { size: 20, color: COLOR.heading });
    this.gap(2);
    this.text([{ text: subtitle, style: 'regular' }], { size: 9.5, color: COLOR.muted });
    this.page.drawLine({
      start: { x: MARGIN.side, y: this.y - 4 },
      end: { x: PAGE.width - MARGIN.side, y: this.y - 4 },
      thickness: 1.5,
      color: COLOR.accent,
    });
    this.gap(18);
  }
}

export interface PdfDocumentInput {
  title: string;
  /** "Tekrar · Çalışma kâğıdı · 16 Eki 2026" */
  subtitle: string;
  markdown: string;
  /** What the document is written in, for readers and screen readers; Turkish when not said. */
  language?: 'en' | 'tr';
}

const sameText = (a: string, b: string): boolean =>
  a.toLocaleLowerCase('tr').replace(/\W+/g, '') === b.toLocaleLowerCase('tr').replace(/\W+/g, '');

export async function renderPdf(input: PdfDocumentInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const sources: Record<InlineStyle, string> = {
    regular: DEJAVU_SANS,
    bold: DEJAVU_SANS_BOLD,
    italic: DEJAVU_SANS_OBLIQUE,
    mono: DEJAVU_MONO,
  };
  const font = {} as Record<InlineStyle, PDFFont>;
  const covers = {} as Record<InlineStyle, Set<number>>;
  for (const style of Object.keys(sources) as InlineStyle[]) {
    const bytes = fontBytes(sources[style]);
    covers[style] = new Set(fontkit.create(bytes).characterSet);
    font[style] = await doc.embedFont(bytes, { subset: true });
  }
  const fonts: Fonts = { font, covers };
  const title = drawable(input.title, covers.bold).trim() || 'Tekrar';
  const math = new MathSetter({
    regular: font.regular,
    bold: font.bold,
    italic: font.italic,
    drawable: (text, style) => drawable(text, covers[style]),
  });

  doc.setTitle(title);
  doc.setAuthor('Tekrar');
  doc.setCreator('Tekrar çalışma asistanı');
  doc.setProducer('Tekrar');
  doc.setLanguage(input.language === 'en' ? 'en-US' : 'tr-TR');
  doc.setCreationDate(new Date());

  const layout = new Layout(doc, fonts, math);
  layout.title(title, input.subtitle);
  const blocks = parseMarkdown(prepareMathText(input.markdown));
  // The writer usually opens with the title as a heading; the title block already says it.
  if (blocks[0]?.type === 'heading' && sameText(blocks[0].runs.map((run) => run.text).join(''), title)) blocks.shift();

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        layout.heading(block.level, block.runs);
        break;
      case 'paragraph':
        layout.text(block.runs, {});
        layout.gap(6);
        break;
      case 'list':
        layout.list(block.items);
        break;
      case 'quote':
        layout.quote(block.runs);
        break;
      case 'code':
        layout.code(block.lines);
        break;
      case 'math':
        layout.gap(2);
        if (!layout.displayMath(block.tex)) {
          for (const row of block.text.split('\n').filter((part) => part.trim())) {
            layout.text([{ text: row.trim(), style: 'regular' }], { size: DISPLAY_MATH_SIZE, align: 'center' });
          }
        }
        layout.gap(6);
        break;
      case 'table':
        layout.table(block.header, block.rows);
        break;
      case 'rule':
        layout.rule();
        break;
      case 'pagebreak':
        layout.newPage();
        break;
    }
  }

  const pages = layout.pageList;
  pages.forEach((page, index) => {
    const footer = `${title.length > 70 ? `${title.slice(0, 69)}…` : title}  ·  ${index + 1} / ${pages.length}`;
    const width = font.regular.widthOfTextAtSize(footer, 8);
    page.drawText(footer, { x: (PAGE.width - width) / 2, y: 30, size: 8, font: font.regular, color: COLOR.muted });
    if (index > 0) {
      page.drawText('Tekrar', { x: MARGIN.side, y: PAGE.height - 36, size: 8, font: font.bold, color: COLOR.accent });
    }
  });
  return await doc.save();
}
