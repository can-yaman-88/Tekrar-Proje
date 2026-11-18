import type { IsoDate } from '@contracts/enums.contract';
import { readableNoteText, rowLinkText } from '@domain/note-links';
import { addDays } from '@shared/lib/date';
import { foldNoteText } from './note';

/**
 * A to-do line of a note that can become a task of the plan:
 * `- [ ] Fizik ödevi 3. soru @yarın ~45dk`. Its day (`@bugün`, `@yarın`,
 * `@cuma`, `@5 Kasım`, `@2026-11-05`) and its minutes (`~45dk`, `1,5 sa`) are
 * read out of it; what is left is the task's name. A line that already links
 * a task (`[[task:…]]`) is one already taken out.
 */
export interface TaskLine {
  /** Where the line stands in the note: its first character to its end (no newline). */
  from: number;
  to: number;
  indent: string;
  bullet: string;
  title: string;
  dueDate: IsoDate | null;
  minutes: number | null;
  /** The line as written. */
  raw: string;
}

const TODO = /^(\s*)([-*+]) \[ \] (.+?)\s*$/;
const WEEKDAYS = ['pazar', 'pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi'];
const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];

const pad = (value: number): string => String(value).padStart(2, '0');
const weekdayOf = (date: IsoDate): number => new Date(`${date}T12:00:00`).getDay();

/** A day written after @, read against `base` (the note's day): the next such day, never one already past. */
export function readDay(word: string, base: IsoDate): IsoDate | null {
  const folded = foldNoteText(word).replace(/[.,;:!?)]+$/, '');
  if (folded === 'bugun') return base;
  if (folded === 'yarin') return addDays(base, 1);
  if (folded === 'obur-gun' || folded === 'oburgun' || folded === 'ertesigun') return addDays(base, 2);
  const weekday = WEEKDAYS.indexOf(folded);
  if (weekday >= 0) return addDays(base, (weekday - weekdayOf(base) + 7) % 7);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(folded);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const numeric = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(folded);
  const named = /^(\d{1,2})(?:-|\s*)([a-z]+)$/.exec(folded);
  const day = Number(numeric?.[1] ?? named?.[1] ?? NaN);
  const month = numeric ? Number(numeric[2]) : named ? MONTHS.findIndex((name) => named[2]?.startsWith(name.slice(0, 3))) + 1 : NaN;
  if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  let year = numeric?.[3] ? Number(numeric[3]) : Number(base.slice(0, 4));
  let date = `${year}-${pad(month)}-${pad(day)}`;
  // "5 Ocak" written in December is next January.
  if (!numeric?.[3] && date < base) date = `${++year}-${pad(month)}-${pad(day)}`;
  return Number.isNaN(new Date(`${date}T12:00:00`).getTime()) ? null : date;
}

const MINUTES = /(?:^|\s)~?\(?(\d{1,3}(?:[.,]\d)?)\s*(dk|dakika|min|sa|saat)\)?(?=\s|$)/i;
/** "@5 Kasım": a day named by a number and a month, written apart. */
const DAY_TWO_WORDS = /(?:^|\s)@(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğıöşü]+)(?=\s|$|[.,;:!?])/;
const DAY_ONE_WORD = /(?:^|\s)@(\S+)/;

/** The unchecked to-do lines of a note not yet taken out as tasks, with their day and minutes read. */
export function findTaskLines(body: string, base: IsoDate): TaskLine[] {
  const out: TaskLine[] = [];
  let offset = 0;
  let fence = false;
  for (const line of body.split('\n')) {
    const from = offset;
    offset += line.length + 1;
    if (/^ {0,3}(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const match = TODO.exec(line);
    if (!match || /\[\[task:/i.test(line)) continue;
    let rest = match[3] ?? '';
    let dueDate: IsoDate | null = null;
    const two = DAY_TWO_WORDS.exec(rest);
    const twoDay = two ? readDay(`${two[1]} ${two[2]}`, base) : null;
    if (two && twoDay) {
      dueDate = twoDay;
      rest = rest.replace(two[0], ' ');
    } else {
      const one = DAY_ONE_WORD.exec(rest);
      const oneDay = one?.[1] ? readDay(one[1], base) : null;
      if (one && oneDay) {
        dueDate = oneDay;
        rest = rest.replace(one[0], ' ');
      }
    }
    let minutes: number | null = null;
    const time = MINUTES.exec(rest);
    if (time?.[1] && time[2]) {
      const amount = Number(time[1].replace(',', '.'));
      const value = /^s/i.test(time[2]) ? Math.round(amount * 60) : Math.round(amount);
      if (value >= 5 && value <= 600) {
        minutes = value;
        rest = rest.replace(time[0], ' ');
      }
    }
    const title = rest.replace(/\s+/g, ' ').replace(/[\s,;:–-]+$/, '').trim();
    if (title.length < 2) continue;
    out.push({ from, to: from + line.length, indent: match[1] ?? '', bullet: match[2] ?? '-', title, dueDate, minutes, raw: line });
  }
  return out;
}

/** Each taken-out line written as a link to its task: `- [ ] [[task:<id>|Fizik ödevi 3. soru]]`. Lines changed since are left alone. */
export function linkTaskLines(body: string, created: readonly { line: TaskLine; taskId: string; title: string }[]): string {
  let text = body;
  for (const { line, taskId, title } of [...created].sort((a, b) => b.line.from - a.line.from)) {
    if (text.slice(line.from, line.to) !== line.raw) continue;
    text = `${text.slice(0, line.from)}${line.indent}${line.bullet} [ ] ${rowLinkText('task', taskId, title)}${text.slice(line.to)}`;
  }
  return text;
}

/**
 * A day's note as a check-in sentence ("Değerlendirmeye gönder"): links read
 * as their words, the template's empty bullets and empty headings gone, cut
 * to what a check-in takes.
 */
export function checkinTextOf(body: string, max: number): string {
  const lines = readableNoteText(body)
    .split('\n')
    .filter((line) => !/^\s*([-*+]|\d+[.)])(\s+\[[ xX]\])?\s*$/.test(line));
  // A heading with nothing under it says nothing.
  const kept = lines.filter((line, index) => {
    if (!/^\s{0,3}#{1,6}\s/.test(line)) return true;
    const next = lines.slice(index + 1).find((other) => other.trim() !== '');
    return next !== undefined && !/^\s{0,3}#{1,6}\s/.test(next);
  });
  const text = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
