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
import { APP_NAME } from '../../_shared/domain/app-name.ts';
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
// Answer-key-at-end & BOOX pagination helpers (Faz 3a · 3.1, 3.2)
// ---------------------------------------------------------------------------

export type PdfPageSize = 'A4' | 'A5' | 'Letter';
export type PdfLayoutMode = 'standard' | 'boox';

export const PDF_PAGE_DIMENSIONS: Record<PdfPageSize, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A5: { width: 419.53, height: 595.28 },
  Letter: { width: 612, height: 792 },
};

const PAGE_MARGINS: Record<PdfPageSize, { top: number; bottom: number; side: number }> = {
  A4: { top: 64, bottom: 60, side: 56 },
  A5: { top: 46, bottom: 46, side: 38 },
  Letter: { top: 64, bottom: 60, side: 56 },
};

export interface PdfStructuredQuestion {
  id: string;
  points: number;
  prompt: string;
  answer: string;
  rubric?: readonly { step: string; points: number }[];
}

// No `\b` at the end: without the u flag JavaScript counts "ı" as a non-word
// letter, so "Cevap anahtarı" would never match.
const ANSWER_KEY_HEADING_RE =
  /^(cevap\s+anahtar[ıi]|çözümler|çözüm\s+anahtar[ıi]|yanıt\s+anahtar[ıi]|answer\s+key|solutions?)(?![\p{L}\p{N}_])/iu;
const INLINE_ANSWER_SUBHEADING_RE = /^(cevap|çözüm|yanıt|answer|solution)\s*:?$/i;
const INLINE_ANSWER_LINE_RE =
  /^(?:>\s*)?(?:\*\*|__|\*)?(?:cevap|çözüm|yanıt|answer|solution)(?:\*\*|__|\*)?\s*:\s*(.*)$/i;
const QUESTION_HEADING_RE = /^(?:(?:soru|question|problem|q|s)\s*#?\s*\d+|\d{1,3}[.)])\b/i;
const QUESTIONS_CONTAINER_HEADING_RE = /^(?:sorular|questions|problems)\b/i;

/** Formats structured questions into canonical Markdown with the answer key always at the very end. */
export function renderQuestionsMarkdown(
  questions: readonly PdfStructuredQuestion[],
  language: 'en' | 'tr' = 'tr',
  options: { boox?: boolean; preamble?: string } = {},
): string {
  const ptWord = language === 'en' ? 'pts' : 'puan';
  const keyTitle = language === 'en' ? 'Answer key' : 'Cevap anahtarı';
  const rubricTitle = language === 'en' ? 'Rubric' : 'Puanlama';

  const parts: string[] = [];
  const cleanPreamble = options.preamble?.trim() ?? '';
  if (cleanPreamble) {
    parts.push(cleanPreamble);
    if (options.boox && cleanPreamble.length > 500) parts.push('<!-- pagebreak -->');
  }

  questions.forEach((q, idx) => {
    if (options.boox && idx > 0) parts.push('<!-- pagebreak -->');
    const ptsLabel = q.points > 0 ? ` (${q.points} ${ptWord})` : '';
    const qLines = [`## ${q.id}${ptsLabel}`, '', q.prompt.trim()];
    if (options.boox) qLines.push('', '---');
    parts.push(qLines.join('\n'));
  });

  if (options.boox) parts.push('<!-- pagebreak -->');
  const keyLines: string[] = [`## ${keyTitle}`, ''];
  for (const q of questions) {
    const ptsLabel = q.points > 0 ? ` (${q.points} ${ptWord})` : '';
    keyLines.push(`### ${q.id}${ptsLabel}`, '', q.answer.trim());
    if (q.rubric && q.rubric.length > 0) {
      keyLines.push('', `**${rubricTitle}:**`);
      for (const r of q.rubric) {
        keyLines.push(`- ${r.step} (${r.points} ${ptWord})`);
      }
    }
    keyLines.push('');
  }
  parts.push(keyLines.join('\n').trimEnd());
  return parts.join('\n\n');
}

interface MarkdownSection {
  headingLine: string | null;
  headingText: string;
  level: number;
  lines: string[];
}

function splitMarkdownSections(markdown: string): MarkdownSection[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection = { headingLine: null, headingText: '', level: 0, lines: [] };
  let inFence = false;
  let fenceMarker = '';

  for (const line of lines) {
    const trimmed = line.trim();
    const fence = /^(```|~~~)/.exec(trimmed);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1]!;
      } else if (trimmed.startsWith(fenceMarker)) {
        inFence = false;
        fenceMarker = '';
      }
      current.lines.push(line);
      continue;
    }
    if (!inFence) {
      const heading = /^(#{1,3})\s+(.*?)\s*#*$/.exec(trimmed);
      if (heading) {
        if (current.headingLine !== null || current.lines.some((l) => l.trim() !== '')) {
          sections.push(current);
        }
        current = {
          headingLine: line,
          headingText: heading[2]!.trim(),
          level: heading[1]!.length,
          lines: [],
        };
        continue;
      }
    }
    current.lines.push(line);
  }
  if (current.headingLine !== null || current.lines.some((l) => l.trim() !== '')) {
    sections.push(current);
  }
  return sections;
}

function sectionToText(section: MarkdownSection): string {
  const body = section.lines.join('\n').trim();
  if (!section.headingLine) return body;
  return body ? `${section.headingLine}\n\n${body}` : section.headingLine;
}

/** Splits top-level numbered list items ("1. ...", "2. ...") inside a Problems section into separate chunks. */
function splitNumberedItems(lines: readonly string[]): string[] {
  const items: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (/^\d{1,3}[.)]\s+/.test(line)) {
      if (current.some((l) => l.trim() !== '')) items.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.some((l) => l.trim() !== '')) items.push(current);
  return items.map((chunk) => chunk.join('\n').trim()).filter(Boolean);
}

/**
 * Guarantees the answer key is ALWAYS at the very end of the document and, when
 * `layout === 'boox'`, places each question on its own page followed by a clean
 * solving area and a page-broken answer key section at the end.
 */
export function prepareMarkdownForPdf(
  markdown: string,
  options: { layout?: PdfLayoutMode; language?: 'en' | 'tr' } = {},
): string {
  const layout = options.layout ?? 'standard';
  const language = options.language ?? 'tr';
  const sections = splitMarkdownSections(markdown);

  const bodySections: MarkdownSection[] = [];
  const answerSections: MarkdownSection[] = [];
  const extractedAnswers: { label: string; body: string }[] = [];

  let inAnswerKey = false;
  let answerKeyLevel = 0;
  let lastQuestionLabel = '';

  for (const section of sections) {
    if (section.headingLine && ANSWER_KEY_HEADING_RE.test(section.headingText)) {
      inAnswerKey = true;
      answerKeyLevel = section.level;
      answerSections.push(section);
      continue;
    }
    if (inAnswerKey) {
      // Sub-headings inside an answer key stay part of the answer key until a sibling/higher non-answer heading.
      if (section.level > answerKeyLevel) {
        answerSections.push(section);
        continue;
      }
      inAnswerKey = false;
    }

    if (section.headingLine && INLINE_ANSWER_SUBHEADING_RE.test(section.headingText) && lastQuestionLabel) {
      const text = section.lines.join('\n').trim();
      if (text) extractedAnswers.push({ label: lastQuestionLabel, body: text });
      continue;
    }

    if (section.headingLine && QUESTION_HEADING_RE.test(section.headingText)) {
      lastQuestionLabel = section.headingText;
    }

    // Lift inline **Cevap:** / **Answer:** lines out of question bodies to the end key.
    const keptLines: string[] = [];
    let i = 0;
    let activeItemLabel = lastQuestionLabel || section.headingText;
    while (i < section.lines.length) {
      const line = section.lines[i]!;
      const numMatch = /^(\d{1,3})[.)]\s+/.exec(line.trim());
      if (numMatch && !INLINE_ANSWER_LINE_RE.test(line.trim())) {
        activeItemLabel = `${language === 'en' ? 'Q' : 'Soru '}${numMatch[1]}`;
      }
      const inlineMatch = INLINE_ANSWER_LINE_RE.exec(line.trim());
      if (inlineMatch) {
        const answerLines: string[] = [];
        const rest = inlineMatch[1]!.trim();
        if (rest) answerLines.push(rest);
        i++;
        while (i < section.lines.length) {
          const next = section.lines[i]!;
          if (next.trim() === '' || /^\d{1,3}[.)]\s+/.test(next) || /^(#{1,6})\s/.test(next.trim())) break;
          answerLines.push(next.trim().replace(/^>\s?/, ''));
          i++;
        }
        if (answerLines.length > 0) {
          extractedAnswers.push({
            label: activeItemLabel || `${language === 'en' ? 'Q' : 'Soru '}${extractedAnswers.length + 1}`,
            body: answerLines.join(' '),
          });
        }
        continue;
      }
      keptLines.push(line);
      i++;
    }
    bodySections.push({ ...section, lines: keptLines });
  }

  // Build the final answer-key block (always placed at the very end).
  const keyParts: string[] = answerSections.map(sectionToText).filter(Boolean);
  if (extractedAnswers.length > 0) {
    const keyHeading = `## ${language === 'en' ? 'Answer key' : 'Cevap anahtarı'}`;
    const lifted = extractedAnswers.map((entry) => `- **${entry.label}:** ${entry.body}`).join('\n');
    if (keyParts.length === 0) {
      keyParts.push(`${keyHeading}\n\n${lifted}`);
    } else {
      keyParts.push(lifted);
    }
  }
  const answerBlock = keyParts.join('\n\n').trim();

  if (layout !== 'boox') {
    const bodyText = bodySections.map(sectionToText).filter(Boolean).join('\n\n');
    return answerBlock ? [bodyText, answerBlock].filter(Boolean).join('\n\n') : bodyText;
  }

  // BOOX layout: every question gets its own page with blank solving room underneath.
  const questionSectionIndices = bodySections
    .map((sec, idx) => (sec.headingLine && QUESTION_HEADING_RE.test(sec.headingText) ? idx : -1))
    .filter((idx) => idx >= 0);

  const chunks: string[] = [];
  if (questionSectionIndices.length > 0) {
    const firstQ = questionSectionIndices[0]!;
    const preamble = bodySections.slice(0, firstQ).map(sectionToText).filter(Boolean).join('\n\n');
    if (preamble) {
      chunks.push(preamble);
      if (preamble.length > 500) chunks.push('<!-- pagebreak -->');
    }
    questionSectionIndices.forEach((secIdx, qOrder) => {
      if (qOrder > 0) chunks.push('<!-- pagebreak -->');
      const nextQ = questionSectionIndices[qOrder + 1] ?? bodySections.length;
      const sliceText = bodySections.slice(secIdx, nextQ).map(sectionToText).filter(Boolean).join('\n\n');
      chunks.push(`${sliceText}\n\n---`);
    });
  } else {
    // Check if there is a Questions / Problems section with numbered items ("1. ...", "2. ...").
    let expandedNumbered = false;
    for (const sec of bodySections) {
      const numbered = splitNumberedItems(sec.lines);
      const isQuestionContainer =
        (sec.headingLine && QUESTIONS_CONTAINER_HEADING_RE.test(sec.headingText)) ||
        (bodySections.length === 1 && numbered.length >= 2);
      if (isQuestionContainer && numbered.length >= 2) {
        expandedNumbered = true;
        numbered.forEach((item, idx) => {
          if (idx > 0 || (chunks.length > 0 && chunks.join('\n').length > 500)) {
            chunks.push('<!-- pagebreak -->');
          }
          const prefix = idx === 0 && sec.headingLine ? `${sec.headingLine}\n\n` : '';
          chunks.push(`${prefix}${item}\n\n---`);
        });
      } else {
        const text = sectionToText(sec);
        if (text) chunks.push(text);
      }
    }
    if (!expandedNumbered && bodySections.length > 1) {
      chunks.length = 0;
      let seenHeading = false;
      for (const sec of bodySections) {
        const text = sectionToText(sec);
        if (!text) continue;
        if (sec.headingLine && sec.level <= 2) {
          if (seenHeading) chunks.push('<!-- pagebreak -->');
          seenHeading = true;
        }
        chunks.push(text);
      }
    }
  }

  if (answerBlock) {
    if (chunks.length > 0) chunks.push('<!-- pagebreak -->');
    chunks.push(answerBlock);
  }
  return chunks.join('\n\n');
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
interface PdfPalette {
  text: RGB;
  heading: RGB;
  accent: RGB;
  muted: RGB;
  rule: RGB;
  codeBackground?: RGB;
  tableHeader?: RGB;
}

const COLOR: PdfPalette = {
  text: rgb(0.13, 0.15, 0.19),
  heading: rgb(0.07, 0.09, 0.15),
  accent: rgb(0.29, 0.27, 0.78),
  muted: rgb(0.42, 0.45, 0.5),
  rule: rgb(0.85, 0.86, 0.89),
  codeBackground: rgb(0.96, 0.96, 0.97),
  tableHeader: rgb(0.94, 0.94, 0.98),
};

/** Monochrome, ink-saving palette for `compile_exam_pack` (`layout: "print"`). */
const PRINT_COLOR: PdfPalette = {
  text: rgb(0, 0, 0),
  heading: rgb(0, 0, 0),
  accent: rgb(0.1, 0.1, 0.1),
  muted: rgb(0.35, 0.35, 0.35),
  rule: rgb(0.65, 0.65, 0.65),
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
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly margin: { top: number; bottom: number; side: number };
  readonly contentWidth: number;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly math: MathSetter | null = null,
    pageSize: PdfPageSize = 'A4',
    private readonly palette: PdfPalette = COLOR,
  ) {
    const dims = PDF_PAGE_DIMENSIONS[pageSize];
    this.pageWidth = dims.width;
    this.pageHeight = dims.height;
    this.margin = PAGE_MARGINS[pageSize];
    this.contentWidth = this.pageWidth - this.margin.side * 2;
    this.newPage();
  }

  get pageList(): readonly PDFPage[] {
    return this.pages;
  }

  newPage(): void {
    this.page = this.doc.addPage([this.pageWidth, this.pageHeight]);
    this.pages.push(this.page);
    this.y = this.pageHeight - this.margin.top;
  }

  /** Room for `height` more points on this page, or a new page. */
  ensure(height: number): void {
    if (this.y - height < this.margin.bottom) this.newPage();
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
        atom.math.draw(this.page, cursor, baseline, atom.muted ? this.palette.muted : color, atom.scale ?? 1);
      } else if (!atom.space) {
        this.page.drawText(atom.text, {
          x: cursor,
          y: baseline,
          size,
          font: this.fonts.font[atom.style],
          color: atom.muted ? this.palette.muted : color,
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
    const x = options.x ?? this.margin.side;
    const width = options.width ?? this.contentWidth - (x - this.margin.side);
    for (const line of this.wrap(runs, size, width)) {
      const { ascent, descent } = lineMetrics(line, size);
      const lineHeight = ascent + descent;
      this.ensure(lineHeight);
      const lineWidth = line.reduce((sum, atom) => sum + atom.width, 0);
      const start = options.align === 'center' ? x + Math.max(0, (width - lineWidth) / 2) : x;
      options.before?.(this.y, lineHeight);
      this.drawLine(line, start, this.y - ascent, size, options.color ?? this.palette.text);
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
    const scale = Math.min(1, this.contentWidth / box.width);
    const height = (box.height + box.depth) * scale + 8;
    this.ensure(height);
    const baseline = this.y - 4 - box.height * scale;
    box.draw(this.page, this.margin.side + (this.contentWidth - box.width * scale) / 2, baseline, this.palette.text, scale);
    this.y -= height;
    return true;
  }

  heading(level: number, runs: readonly Run[]): void {
    const size = HEADING_SIZE[level - 1] ?? BODY_SIZE;
    // A heading never ends a page alone.
    this.ensure(size * 1.45 + BODY_SIZE * 3);
    this.gap(level <= 2 ? 10 : 6);
    this.text(runs.map((run) => ({ ...run, style: run.style === 'mono' ? 'mono' : 'bold' })), {
      size,
      color: level === 1 ? this.palette.accent : this.palette.heading,
    });
    if (level <= 2) {
      this.page.drawLine({
        start: { x: this.margin.side, y: this.y + 2 },
        end: { x: this.pageWidth - this.margin.side, y: this.y + 2 },
        thickness: level === 1 ? 1.2 : 0.6,
        color: level === 1 ? this.palette.accent : this.palette.rule,
      });
    }
    this.gap(6);
  }

  rule(): void {
    this.ensure(14);
    this.gap(6);
    this.page.drawLine({
      start: { x: this.margin.side, y: this.y },
      end: { x: this.pageWidth - this.margin.side, y: this.y },
      thickness: 0.6,
      color: this.palette.rule,
    });
    this.gap(8);
  }

  code(lines: readonly string[]): void {
    const size = 9;
    this.gap(2);
    const indentUnit = this.fonts.font.mono.widthOfTextAtSize(' ', size);
    const paintBg = (top: number, height: number) => {
      if (this.palette.codeBackground) {
        this.page.drawRectangle({
          x: this.margin.side,
          y: top - height,
          width: this.contentWidth,
          height,
          color: this.palette.codeBackground,
        });
      } else {
        this.page.drawRectangle({
          x: this.margin.side,
          y: top - height,
          width: 1.5,
          height,
          color: this.palette.rule,
        });
      }
    };
    for (const raw of lines.length ? lines : ['']) {
      // Leading spaces are the code's own structure: kept as an offset, since wrapping folds spaces.
      if (raw.trim() === '') {
        const height = size * 1.45;
        this.ensure(height);
        paintBg(this.y, height);
        this.y -= height;
        continue;
      }
      const leading = Math.min(40, /^ */.exec(raw)![0].length);
      const runs: Run[] = [{ text: raw.trimStart(), style: 'mono' }];
      this.text(runs, {
        size,
        x: this.margin.side + 8 + leading * indentUnit,
        width: this.contentWidth - 16 - leading * indentUnit,
        before: paintBg,
      });
    }
    this.gap(8);
  }

  quote(runs: readonly Run[]): void {
    this.text(
      runs.map((run) => ({ ...run, style: run.style === 'regular' ? 'italic' : run.style })),
      {
        x: this.margin.side + 14,
        color: this.palette.muted,
        before: (top, height) =>
          this.page.drawRectangle({ x: this.margin.side + 2, y: top - height, width: 2.5, height, color: this.palette.accent }),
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
      total <= this.contentWidth
        ? natural
        : (() => {
            const floor = Math.min(70, this.contentWidth / columns);
            const share = natural.map((value) => Math.max(floor, (value / total) * this.contentWidth));
            const scale = this.contentWidth / share.reduce((sum, value) => sum + value, 0);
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
      if (this.y - height < this.margin.bottom) {
        this.newPage();
        if (!isHeader && header.length > 0) drawRow(header, true);
      }
      let x = this.margin.side;
      const top = this.y;
      for (const [column, lines] of wrapped.entries()) {
        const width = widths[column]!;
        this.page.drawRectangle({
          x,
          y: top - height,
          width,
          height,
          borderColor: this.palette.rule,
          borderWidth: 0.6,
          color: isHeader ? this.palette.tableHeader : undefined,
        });
        let lineTop = top - pad;
        lines.forEach((line, index) => {
          const metric = metrics[column]![index]!;
          this.drawLine(line, x + pad, lineTop - metric.ascent, size, this.palette.text);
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
      const indent = this.margin.side + 6 + item.level * 16;
      const markerWidth = item.marker === '•' ? 10 : this.fonts.font.regular.widthOfTextAtSize(`${item.marker} `, BODY_SIZE) + 2;
      const lines = this.wrap(item.runs, BODY_SIZE, this.contentWidth - (indent - this.margin.side) - markerWidth);
      lines.forEach((line, index) => {
        const { ascent, descent } = lineMetrics(line, BODY_SIZE);
        this.ensure(ascent + descent);
        if (index === 0) {
          this.page.drawText(item.marker, {
            x: indent,
            y: this.y - ascent,
            size: BODY_SIZE,
            font: this.fonts.font[item.marker === '•' ? 'regular' : 'bold'],
            color: this.palette.accent,
          });
        }
        this.drawLine(line, indent + markerWidth, this.y - ascent, BODY_SIZE, this.palette.text);
        this.y -= ascent + descent;
      });
      this.gap(1.5);
    }
    this.gap(5);
  }

  /** The title block on the first page. */
  title(title: string, subtitle: string, compact = false): void {
    this.text([{ text: title, style: 'bold' }], { size: compact ? 15 : 20, color: this.palette.heading });
    this.gap(2);
    this.text([{ text: subtitle, style: 'regular' }], { size: compact ? 8.5 : 9.5, color: this.palette.muted });
    this.page.drawLine({
      start: { x: this.margin.side, y: this.y - 4 },
      end: { x: this.pageWidth - this.margin.side, y: this.y - 4 },
      thickness: 1.5,
      color: this.palette.accent,
    });
    this.gap(compact ? 12 : 18);
  }
}

async function createStyledDoc(
  rawTitle: string,
  language: 'en' | 'tr',
): Promise<{ doc: PDFDocument; fonts: Fonts; math: MathSetter; title: string }> {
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
  const title = drawable(rawTitle, covers.bold).trim() || APP_NAME;
  const math = new MathSetter({
    regular: font.regular,
    bold: font.bold,
    italic: font.italic,
    drawable: (text, style) => drawable(text, covers[style]),
  });

  doc.setTitle(title);
  doc.setAuthor(APP_NAME);
  doc.setCreator(`${APP_NAME} çalışma asistanı`);
  doc.setProducer(APP_NAME);
  doc.setLanguage(language === 'en' ? 'en-US' : 'tr-TR');
  doc.setCreationDate(new Date());
  return { doc, fonts, math, title };
}

function renderBlocks(layout: Layout, blocks: readonly Block[]): void {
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
}

function stampHeadersAndFooters(layout: Layout, fonts: Fonts, title: string, palette: PdfPalette): void {
  const pages = layout.pageList;
  pages.forEach((page, index) => {
    const footer = `${title.length > 70 ? `${title.slice(0, 69)}…` : title}  ·  ${index + 1} / ${pages.length}`;
    const width = fonts.font.regular.widthOfTextAtSize(footer, 8);
    page.drawText(footer, {
      x: (layout.pageWidth - width) / 2,
      y: 26,
      size: 8,
      font: fonts.font.regular,
      color: palette.muted,
    });
    if (index > 0) {
      page.drawText(APP_NAME, {
        x: layout.margin.side,
        y: layout.pageHeight - 30,
        size: 8,
        font: fonts.font.bold,
        color: palette.accent,
      });
    }
  });
}

export interface PdfDocumentInput {
  title: string;
  /** "Tekrar · Çalışma kâğıdı · 16 Eki 2026" */
  subtitle: string;
  markdown: string;
  /** What the document is written in, for readers and screen readers; Turkish when not said. */
  language?: 'en' | 'tr';
  /** "standard" (compact flow) or "boox" (one question per page with blank solving space, answer key at end). */
  layout?: PdfLayoutMode;
  /** Target page dimensions; defaults to A4. */
  pageSize?: PdfPageSize;
  /** Optional structured questions (3.1); guarantees prompts first and answer key at the very end. */
  questions?: readonly PdfStructuredQuestion[];
}

const sameText = (a: string, b: string): boolean =>
  a.toLocaleLowerCase('tr').replace(/\W+/g, '') === b.toLocaleLowerCase('tr').replace(/\W+/g, '');

export async function renderPdf(input: PdfDocumentInput): Promise<Uint8Array> {
  const pageSize: PdfPageSize = input.pageSize ?? 'A4';
  const layoutMode: PdfLayoutMode = input.layout ?? 'standard';
  const language: 'en' | 'tr' = input.language ?? 'tr';

  const { doc, fonts, math, title } = await createStyledDoc(input.title, language);
  const layout = new Layout(doc, fonts, math, pageSize, COLOR);
  layout.title(title, input.subtitle, layoutMode === 'boox');

  const sourceMarkdown =
    input.questions && input.questions.length > 0
      ? renderQuestionsMarkdown(input.questions, language, { boox: layoutMode === 'boox' })
      : prepareMarkdownForPdf(input.markdown, { layout: layoutMode, language });

  const blocks = parseMarkdown(prepareMathText(sourceMarkdown));
  // The writer usually opens with the title as a heading; the title block already says it.
  if (blocks[0]?.type === 'heading' && sameText(blocks[0].runs.map((run) => run.text).join(''), title)) blocks.shift();

  renderBlocks(layout, blocks);
  stampHeadersAndFooters(layout, fonts, title, COLOR);
  return await doc.save();
}

export interface ExamPackPdfSection {
  title: string;
  subtitle?: string | null;
  markdown: string;
}

export interface ExamPackPdfInput {
  title: string;
  subtitle: string;
  language?: 'en' | 'tr';
  layout?: 'standard' | 'print';
  pageSize?: PdfPageSize;
  sections: readonly ExamPackPdfSection[];
}

export interface ExamPackTocEntry {
  title: string;
  page: number;
}

export interface ExamPackPdfResult {
  bytes: Uint8Array;
  pages: number;
  toc: ExamPackTocEntry[];
}

/**
 * Two-pass open-book exam pack PDF renderer (Faz 3b · 4.4):
 * - Page 1..k: Title + Table of Contents with verified 1-based start pages.
 * - Every topic section starts on a fresh page.
 * - `layout: "print"` switches to a monochrome, ink-saving palette.
 */
export async function renderExamPackPdf(input: ExamPackPdfInput): Promise<ExamPackPdfResult> {
  const pageSize: PdfPageSize = input.pageSize ?? 'A4';
  const language: 'en' | 'tr' = input.language ?? 'tr';
  const palette: PdfPalette = input.layout === 'print' ? PRINT_COLOR : COLOR;

  const parsedSections = input.sections.map((section) => ({
    section,
    blocks: parseMarkdown(prepareMathText(section.markdown)),
  }));

  const drawSection = (layout: Layout, item: { section: ExamPackPdfSection; blocks: Block[] }, index: number) => {
    layout.heading(1, parseInline(`${index + 1}. ${item.section.title}`));
    if (item.section.subtitle) {
      layout.text(parseInline(item.section.subtitle), { size: 9, color: palette.muted });
      layout.gap(6);
    }
    renderBlocks(layout, item.blocks);
  };

  const drawCoverAndToc = (layout: Layout, title: string, entries: readonly ExamPackTocEntry[]) => {
    layout.title(title, input.subtitle, false);
    layout.heading(2, [{ text: language === 'en' ? 'Table of Contents' : 'İçindekiler', style: 'bold' }]);
    if (entries.length === 0) {
      layout.text([{ text: language === 'en' ? 'No topics in exam scope.' : 'Sınav kapsamında konu yok.', style: 'italic' }], {
        color: palette.muted,
      });
      return;
    }
    const header: Run[][] = [
      [{ text: '#', style: 'bold' }],
      [{ text: language === 'en' ? 'Topic' : 'Konu', style: 'bold' }],
      [{ text: language === 'en' ? 'Page' : 'Sayfa', style: 'bold' }],
    ];
    const rows: Run[][][] = entries.map((entry, idx) => [
      [{ text: String(idx + 1), style: 'regular' }],
      parseInline(entry.title),
      [{ text: String(entry.page), style: 'bold' }],
    ]);
    layout.table(header, rows);
  };

  // Pass 1: measure every section's exact page span and fixed-point TOC page count.
  const probe = await createStyledDoc(input.title, language);
  const probeLayout = new Layout(probe.doc, probe.fonts, probe.math, pageSize, palette);
  const sectionPageCounts: number[] = [];
  for (let i = 0; i < parsedSections.length; i++) {
    probeLayout.newPage();
    const startPageIdx = probeLayout.pageList.length - 1;
    drawSection(probeLayout, parsedSections[i]!, i);
    sectionPageCounts.push(probeLayout.pageList.length - startPageIdx);
  }

  let tocPages = 1;
  let toc: ExamPackTocEntry[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    let cursor = tocPages + 1;
    toc = parsedSections.map((item, idx) => {
      const page = cursor;
      cursor += sectionPageCounts[idx]!;
      return { title: item.section.title, page };
    });
    probeLayout.newPage();
    const tocStartIdx = probeLayout.pageList.length - 1;
    drawCoverAndToc(probeLayout, probe.title, toc);
    const measuredTocPages = probeLayout.pageList.length - tocStartIdx;
    if (measuredTocPages === tocPages) break;
    tocPages = measuredTocPages;
  }

  // Pass 2: render final document with exact verified page numbers in the TOC.
  const finalDoc = await createStyledDoc(input.title, language);
  const layout = new Layout(finalDoc.doc, finalDoc.fonts, finalDoc.math, pageSize, palette);
  drawCoverAndToc(layout, finalDoc.title, toc);

  const verifiedToc: ExamPackTocEntry[] = [];
  for (let i = 0; i < parsedSections.length; i++) {
    layout.newPage();
    const actualStartPage = layout.pageList.length;
    verifiedToc.push({ title: parsedSections[i]!.section.title, page: actualStartPage });
    drawSection(layout, parsedSections[i]!, i);
  }

  stampHeadersAndFooters(layout, finalDoc.fonts, finalDoc.title, palette);
  const bytes = await finalDoc.doc.save();
  return { bytes, pages: layout.pageList.length, toc: verifiedToc };
}
