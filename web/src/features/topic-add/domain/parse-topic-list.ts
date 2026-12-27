/**
 * "Konuları yapıştır": a syllabus's weekly list, read without any AI.
 *
 * Students paste from a PDF, a Moodle page or their own notes, so the same
 * list comes as "Hafta 3: Vektörler", "3. Vektörler", a table row with tabs,
 * or a week heading with its topics under it. Every one of them is read into
 * rows the student checks before anything is written.
 */

/** Why a row comes unticked; the student can still tick it. */
export type SkipReason = 'event' | 'intro' | 'duplicate';

export interface TopicLine {
  title: string;
  weekNumber: number | null;
  skip: SkipReason | null;
}

export interface TopicList {
  lines: TopicLine[];
  /** Where the weeks came from: written as weeks, read from numbers at the start of the lines, or nowhere. */
  weeks: 'written' | 'numbered' | 'none';
  /** More lines than one course takes; the rest was left out. */
  truncated: boolean;
}

export const MAX_TOPIC_LINES = 150;
export const MAX_TITLE = 200;
/** The database's own limit for a topic's week. */
export const MAX_WEEK = 30;

/** Lower case without Turkish letters, so "SINAV", "sınav" and "Sinav" read the same. */
export const foldText = (text: string): string =>
  text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const RANGE_END = String.raw`(?:\s*(?:-|–|—|ve|and|&|\/|,)\s*\d{1,2})?`;
const SEPARATOR = String.raw`[\s.:;)\]|\-–—]*`;
/** "Hafta 3", "Week 3-4 - Trusses", "Hf. 3". */
const WEEK_FIRST = new RegExp(String.raw`^(?:hafta|week|wk|hf)\.?\s*(\d{1,2})${RANGE_END}(?!\d)${SEPARATOR}`);
/** "3. hafta", "3rd week:", "3-4. Hafta". */
const NUMBER_FIRST = new RegExp(String.raw`^(\d{1,2})${RANGE_END}\s*(?:st|nd|rd|th|inci|uncu|nci)?[.)]?\s*(?:hafta|week)(?:si)?(?![a-z])${SEPARATOR}`);
/** "3. Vektörler", "3) …", "3 - …"; "3.1 …" and "3 boyutlu …" are titles. */
const LEADING_NUMBER = /^(\d{1,2})(?:\s*[.)\]:]\s*(?!\d)|\s+[-–—|]\s+|\s{2,})(?=\S)/;
const BULLET = /^(?:[-–—*•·▪◦‣○●]|o(?=\s))\s*/;

const MONTH = '(?:ocak|oca|subat|sub|mart|mar|nisan|nis|mayis|may|haziran|haz|temmuz|tem|agustos|agu|eylul|eyl|ekim|eki|kasim|kas|aralik|ara|january|jan|february|feb|march|april|apr|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)';
const DAY = String.raw`(?:\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{1,2}[./](?:0[1-9]|1[0-2])(?!\d)|\d{1,2}\s+${MONTH}\.?(?:\s+\d{4})?|${MONTH}\.?\s+\d{1,2}(?:,?\s+\d{4})?)`;
/** A date (or two) standing at the start: "(28 Eyl - 2 Eki)", "28.09.2026:". */
const LEADING_DATE = new RegExp(String.raw`^[([]?\s*${DAY}(?:\s*(?:-|–|—|\/)\s*(?:${DAY}|\d{1,2}))?\s*[)\]]?(?![a-z0-9])${SEPARATOR}`);

const EVENT =
  /^(?:(?:ara\s*sinav|vize|midterm|yariyil sonu sinavi|butunleme)(?![a-z])|quiz(?:zes)?\s*\d*$|final(?:s|\s+(?:sinav\w*|exams?|hafta\w*|week))?$|(?:resmi\s+)?tatil|(?:official\s+|public\s+)?holiday|(?:spring|fall|winter|semester|mid-?term)\s+break|reading week|okuma haftasi|proje sunum\w*|(?:project\s+|student\s+)?presentations?$|(?:genel\s+)?tekrar$|(?:general\s+|course\s+)?review$|no class|ders yok)|(?:bayrami?|tatili?|holiday)$/;
const INTRO = /^(?:(?:dersin|ders)\s+tanitimi|tanitim$|(?:course|class)\s+(?:introduction|overview)|introduction to the course|syllabus|izlence)/;
/** The heading of a pasted table. */
const TABLE_HEAD = /^(?:hafta|week)\s*(?:no\.?)?\s*[|:]?\s*(?:tarih|date)?\s*[|:]?\s*(?:konu(?:lar)?|topics?|subjects?|icerik|content)?\s*$/;

/**
 * Cuts what `pattern` matches off the start. Folding keeps one character per
 * character for what the patterns look at, so the same cut fits the original.
 */
function cut(text: string, pattern: RegExp): { match: RegExpExecArray; rest: string } | null {
  const match = pattern.exec(foldLine(text));
  return match ? { match, rest: text.slice(match[0].length).trim() } : null;
}

/** Like foldText, one character for one, so positions stay the same. */
const foldLine = (text: string): string => [...text].map((char) => foldText(char)[0] ?? char[0] ?? '').join('');

const validWeek = (value: string | undefined): number | null => {
  const week = Number(value);
  return Number.isInteger(week) && week >= 1 && week <= MAX_WEEK ? week : null;
};

const clean = (text: string): string => text.replace(/\s+/g, ' ').replace(/^[\s:;,|–—-]+|[\s:;,|–—-]+$/g, '').trim();

function skipReasonOf(title: string): SkipReason | null {
  const folded = foldText(title);
  if (EVENT.test(folded)) return 'event';
  if (INTRO.test(folded)) return 'intro';
  return null;
}

interface RawLine {
  title: string;
  /** Written as a week ("Hafta 3"), or carried down from such a heading. */
  week: number | null;
  /** The bare number the line started with, if any. */
  number: number | null;
  /** The title with that number left on: one lone "1. dereceden denklemler" is not a numbered list. */
  numberedTitle: string;
}

/** A table row's title: the first cell that is not a week or a date. */
function firstTitleCell(line: string): string {
  if (!/[\t|]/.test(line)) return line;
  const cells = line.split(/[\t|]/).map((cell) => cell.trim()).filter(Boolean);
  return cells.find((cell) => /\p{L}{2}/u.test(cut(cell, LEADING_DATE)?.rest ?? cell)) ?? cells[0] ?? '';
}

function readLines(text: string): RawLine[] {
  const raw: RawLine[] = [];
  let heading: number | null = null;
  for (const source of text.split(/\r?\n/)) {
    let line = source.replace(/\u00a0/g, ' ').trim();
    if (!line || TABLE_HEAD.test(foldLine(line.replace(/\t/g, ' ')))) continue;
    line = line.replace(BULLET, '');

    let week: number | null = null;
    let number: number | null = null;
    const whole = line;
    const written = cut(line, WEEK_FIRST) ?? cut(line, NUMBER_FIRST);
    if (written) {
      week = validWeek(written.match[1]);
      line = written.rest;
      if (week !== null) heading = week;
    } else {
      const cell = /^(\d{1,2})\s*[\t|]\s*/.exec(line);
      const numbered = cell ? { match: cell, rest: line.slice(cell[0].length) } : cut(line, LEADING_NUMBER);
      if (numbered) {
        number = validWeek(numbered.match[1]);
        line = numbered.rest;
      }
    }

    line = firstTitleCell(line);
    line = cut(line, LEADING_DATE)?.rest ?? line;
    const title = clean(line.replace(BULLET, ''));
    // What is left of "Hafta 3" on its own is a heading; a date or a page number is noise.
    if (!/\p{L}{2}/u.test(title)) continue;
    raw.push({ title: title.slice(0, MAX_TITLE), week: week ?? heading, number, numberedTitle: clean(whole).slice(0, MAX_TITLE) });
  }
  if (raw.filter((line) => line.number !== null).length > 1) return raw;
  return raw.map((line) => (line.number === null || line.week !== null ? line : { ...line, title: line.numberedTitle, number: null }));
}

/**
 * Whether the numbers at the start of the lines can be weeks: they are on most
 * lines and never go back ("1, 1, 2, 3" yes; a new list starting over, no).
 */
function numbersLookLikeWeeks(raw: readonly RawLine[]): boolean {
  const numbers = raw.flatMap((line) => (line.number === null ? [] : [line.number]));
  if (numbers.length < 2 || numbers.length < raw.length / 2) return false;
  return numbers.every((value, index) => index === 0 || value >= (numbers[index - 1] ?? 0));
}

export function parseTopicList(text: string, options: { numbersAreWeeks?: boolean; existingTitles?: readonly string[] } = {}): TopicList {
  const all = readLines(text);
  const raw = all.slice(0, MAX_TOPIC_LINES);
  const written = raw.some((line) => line.week !== null);
  const numbered = !written && (options.numbersAreWeeks ?? true) && numbersLookLikeWeeks(raw);

  const seen = new Set((options.existingTitles ?? []).map(foldText));
  let current: number | null = null;
  const lines = raw.map((line): TopicLine => {
    if (line.number !== null) current = line.number;
    const folded = foldText(line.title);
    const isRepeat = seen.has(folded);
    seen.add(folded);
    return {
      title: line.title,
      weekNumber: written ? line.week : numbered ? (line.number ?? current) : null,
      skip: isRepeat ? 'duplicate' : skipReasonOf(line.title),
    };
  });
  return { lines, weeks: written ? 'written' : numbered ? 'numbered' : 'none', truncated: all.length > raw.length };
}

/** True when the lines start with numbers that could be weeks: the switch is worth showing. */
export const hasWeekLikeNumbers = (text: string): boolean => {
  const raw = readLines(text);
  return !raw.some((line) => line.week !== null) && numbersLookLikeWeeks(raw);
};

/** How many topics a week takes when a list without weeks is spread over a term of `weeks`. */
export const topicsPerWeekFor = (count: number, weeks = 14): number => Math.max(1, Math.ceil(count / weeks));

/** Weeks given in order: `perWeek` topics to each, from week 1 on; what is not being added takes no place. */
export function spreadOverWeeks<T extends { weekNumber: number | null }>(rows: readonly T[], perWeek: number, counts: (row: T) => boolean): T[] {
  let place = 0;
  return rows.map((row) => {
    if (!counts(row)) return { ...row, weekNumber: null };
    const weekNumber = Math.min(MAX_WEEK, Math.floor(place / Math.max(1, perWeek)) + 1);
    place++;
    return { ...row, weekNumber };
  });
}
