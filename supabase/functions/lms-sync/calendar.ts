// Okul radarı through Moodle's calendar link: the iCalendar file Moodle serves
// at calendar/export_execute.php (what Google or Outlook subscribe to), read
// into the radar's items. A calendar knows deadlines and course events only:
// a course by its short name (CATEGORIES), an event by Moodle's id (UID
// "<id>@<host>") and Moodle's last change (LAST-MODIFIED; DTSTAMP is the
// export's own clock, so it is never compared). No announcements, no files.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { LMS_HORIZON_DAYS, LMS_MAX_COURSES, type LmsCourse, type LmsEventKind } from '../_shared/contracts/lms.contract.ts';
import { calendarCourseId, deadlineDay, isAttendance, localDateTime } from '../_shared/domain/lms.ts';
import { type IncomingItem, MAX_BODY_CHARS } from './collect.ts';
import { blockedNote, type Fetch, MoodleError, readLimited, unreachable } from './moodle.ts';

const DAY = 86_400;
const MAX_CALENDAR_BYTES = 5 * 1024 * 1024;

export interface CalendarEvent {
  /** Moodle's calendar event id. */
  id: number;
  summary: string;
  description: string;
  /** The course's short name; null for the student's own events and the site's. */
  course: string | null;
  /** Unix seconds. */
  start: number;
  /** A whole-day event: its date, as written. */
  allDay: IsoDate | null;
  /** Unix seconds of Moodle's last change; null when the file does not say. */
  modified: number | null;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/** RFC 5545 lines, folded ones joined back. */
function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

const unescapeText = (value: string): string => value.replace(/\\([\\;,nN])/g, (_, char: string) => (char === 'n' || char === 'N' ? '\n' : char));

/** Where a content line's name and parameters end: the first ':' outside quotes. */
function valueStart(line: string): number {
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ':' && !quoted) return index;
  }
  return -1;
}

/** A local wall-clock time in a zone, as Unix seconds. */
function zonedSeconds(date: IsoDate, time: string, timeZone: string): number {
  const guess = Date.parse(`${date}T${time}Z`) / 1000;
  const shown = localDateTime(guess, timeZone);
  const offset = Date.parse(`${shown.date}T${shown.time}:00Z`) / 1000 - guess;
  return guess - Math.round(offset / 60) * 60;
}

/**
 * "20261105T205900Z" (UTC, what Moodle writes), "20261105T235900" or one
 * with a TZID (read on the student's clock), "20261105" (a whole day).
 */
function parseTime(value: string, params: string, timeZone: string): { seconds: number; allDay: IsoDate | null } | null {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '00', utc] = match;
  const date = `${year}-${month}-${day}`;
  if (hour === undefined || /VALUE=DATE(;|$)/.test(params)) {
    return { seconds: zonedSeconds(date, '00:00:00', timeZone), allDay: date };
  }
  const time = `${hour}:${minute}:${second}`;
  const seconds = utc ? Date.parse(`${date}T${time}Z`) / 1000 : zonedSeconds(date, time, timeZone);
  return Number.isFinite(seconds) ? { seconds, allDay: null } : null;
}

/** The first of a CATEGORIES list ("PHYS 102\, A,Other" → "PHYS 102, A"). */
const firstCategory = (value: string): string => unescapeText(value.split(/(?<!\\),/)[0] ?? '').trim();

function toEvent(props: ReadonlyMap<string, { params: string; value: string }>, timeZone: string): CalendarEvent | null {
  const uid = props.get('UID')?.value.trim().match(/^(\d{1,15})@/);
  const start = props.get('DTSTART');
  if (!uid || !start) return null;
  const when = parseTime(start.value, start.params, timeZone);
  if (!when) return null;
  const modified = props.get('LAST-MODIFIED');
  const course = props.get('CATEGORIES');
  return {
    id: Number(uid[1]),
    summary: unescapeText(props.get('SUMMARY')?.value ?? '').replace(/\s+/g, ' ').trim(),
    description: unescapeText(props.get('DESCRIPTION')?.value ?? '').trim(),
    course: course ? firstCategory(course.value) || null : null,
    start: when.seconds,
    allDay: when.allDay,
    modified: modified ? (parseTime(modified.value, modified.params, 'UTC')?.seconds ?? null) : null,
  };
}

/** The events of an iCalendar file. Ones without a Moodle id or a start are left out. */
export function parseIcs(text: string, timeZone: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  let current: Map<string, { params: string; value: string }> | null = null;
  for (const line of unfold(text)) {
    const trimmed = line.trim().toUpperCase();
    if (trimmed === 'BEGIN:VEVENT') {
      current = new Map();
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      const event = current ? toEvent(current, timeZone) : null;
      if (event) events.push(event);
      current = null;
      continue;
    }
    if (!current) continue;
    const at = valueStart(line);
    if (at <= 0) continue;
    const [name = '', ...params] = line.slice(0, at).split(';');
    const key = name.trim().toUpperCase();
    if (!current.has(key)) current.set(key, { params: params.join(';').toUpperCase(), value: line.slice(at + 1) });
  }
  return events;
}

/**
 * The calendar behind a link. Moodle's own refusal ("Invalid authentication")
 * and a firewall's (403) are told apart from an address that is no calendar.
 */
export async function readCalendar(fetch: Fetch, url: string, timeZone: string): Promise<CalendarEvent[]> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: 'text/calendar, text/plain;q=0.5' } });
  } catch (error) {
    throw unreachable(error);
  }
  const text = new TextDecoder().decode(await readLimited(response, MAX_CALENDAR_BYTES));
  if (response.ok && /BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) return parseIcs(text, timeZone);
  if (response.status === 401 || response.status === 403) throw new MoodleError('blocked', blockedNote(response, text));
  if (/invalid authentication/i.test(text.slice(0, 500))) throw new MoodleError('calendar_auth', 'Invalid authentication');
  throw new MoodleError('not_calendar', 'Not an iCalendar file');
}

// ---------------------------------------------------------------------------
// Its courses and its items
// ---------------------------------------------------------------------------

/** The courses a calendar names, each by the number calendarCourseId gives it. */
export function calendarCourses(events: readonly CalendarEvent[]): LmsCourse[] {
  const courses = new Map<number, LmsCourse>();
  for (const event of events) {
    if (!event.course) continue;
    const id = calendarCourseId(event.course);
    if (!courses.has(id)) courses.set(id, { id, shortname: event.course.slice(0, 200), fullname: event.course.slice(0, 200) });
  }
  return [...courses.values()];
}

/** The courses known so far and the ones found now: a course quiet this month stays matchable. */
export function mergeCourses(known: readonly LmsCourse[], found: readonly LmsCourse[]): LmsCourse[] {
  const merged = new Map<number, LmsCourse>();
  for (const course of [...found, ...known]) if (!merged.has(course.id)) merged.set(course.id, course);
  return [...merged.values()].sort((a, b) => a.shortname.localeCompare(b.shortname, 'tr')).slice(0, LMS_MAX_COURSES);
}

/** "Quiz 3 opens": the matching "closes" carries the date that matters. */
const OPENS = /(\bopens|\(submissions open\)|açılıyor|açılır|başlıyor)$/i;
/** "Homework 3 is due", "Lab report due", "Proje son teslim tarihi". */
const DUE = /\s*(\bis due|\bdue|\(submissions deadline\)|(son )?teslim tarihi)$/i;

/** What a calendar event is to the radar: a deadline (homework), any other event, or nothing (an opening). */
export function calendarKind(summary: string): Exclude<LmsEventKind, 'announcement'> | null {
  if (OPENS.test(summary)) return null;
  return DUE.test(summary) ? 'assignment' : 'event';
}

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

/**
 * A calendar event the radar would show for a matched course: a deadline from
 * today on, or another event within the horizon (null: an opening, or past).
 */
function comingEvent(
  event: CalendarEvent,
  now: number,
  today: IsoDate,
  timeZone: string,
): { kind: Exclude<LmsEventKind, 'announcement'>; dueDay: IsoDate } | null {
  const kind = calendarKind(event.summary);
  if (kind === null) return null;
  const dueDay = event.allDay ?? (kind === 'assignment' ? deadlineDay(event.start, timeZone) : deadlineDay(event.start + 3600, timeZone));
  if (dueDay < today || (kind === 'event' && event.start > now + LMS_HORIZON_DAYS * DAY)) return null;
  return { kind, dueDay };
}

export interface CalendarCollectInput {
  siteUrl: string;
  /** Calendar course number → Tekrar course id, for the matched courses only. */
  courseByLms: ReadonlyMap<number, string>;
  events: readonly CalendarEvent[];
  /** Unix seconds. */
  now: number;
  today: IsoDate;
  timeZone: string;
}

/**
 * The items worth showing: deadlines from today on, and the matched courses'
 * other events of the coming months (an exam the teacher put in the
 * calendar, a quiz closing). The student's own events and the site's carry no
 * course and are left out.
 */
export function collectCalendarItems(input: CalendarCollectInput): IncomingItem[] {
  const { now, today, timeZone } = input;
  const items = new Map<string, IncomingItem>();
  for (const event of input.events) {
    if (!event.course) continue;
    const lmsCourseId = calendarCourseId(event.course);
    const courseId = input.courseByLms.get(lmsCourseId);
    const coming = comingEvent(event, now, today, timeZone);
    if (!courseId || !coming) continue;
    const { kind, dueDay } = coming;
    const title = (kind === 'assignment' ? event.summary.replace(DUE, '').trim() : event.summary) || event.summary || 'Takvim etkinliği';
    const externalId = `event:${event.id}`;
    if (items.has(externalId)) continue;
    items.set(externalId, {
      externalId,
      kind,
      lmsCourseId,
      courseId,
      title: title.slice(0, 300),
      body: event.description.length > MAX_BODY_CHARS ? `${event.description.slice(0, MAX_BODY_CHARS - 1).trimEnd()}…` : event.description,
      url: `${input.siteUrl}/calendar/view.php?view=day&time=${event.start}`,
      dueAt: iso(event.start),
      dueDay,
      postedAt: null,
      updatedAt: iso(event.modified ?? event.start),
      files: [],
    });
  }
  return [...items.values()];
}

export interface UnmatchedCourse {
  /** The course's short name, as the calendar writes it. */
  shortname: string;
  /** Its coming deadlines and events the radar leaves out. */
  count: number;
}

/**
 * The courses a calendar has coming work for that are matched to no Tekrar
 * course: the radar reads only matched courses, so their deadlines would be
 * skipped without a word. Attendance sessions count only when shown.
 */
export function unmatchedCalendarCourses(
  input: Omit<CalendarCollectInput, 'siteUrl'> & { showAttendance: boolean },
): UnmatchedCourse[] {
  const counts = new Map<number, UnmatchedCourse>();
  for (const event of input.events) {
    if (!event.course) continue;
    const lmsCourseId = calendarCourseId(event.course);
    if (input.courseByLms.has(lmsCourseId)) continue;
    const coming = comingEvent(event, input.now, input.today, input.timeZone);
    if (!coming || (!input.showAttendance && isAttendance({ kind: coming.kind, title: event.summary }))) continue;
    const known = counts.get(lmsCourseId);
    if (known) known.count++;
    else counts.set(lmsCourseId, { shortname: event.course, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.shortname.localeCompare(b.shortname, 'tr'));
}

/** The note a sync gives for them: the busiest three by name. */
export function unmatchedNote(courses: readonly UnmatchedCourse[]): string {
  const total = courses.reduce((sum, course) => sum + course.count, 0);
  const named = courses.slice(0, 3).map((course) => `${course.shortname} (${course.count})`);
  const more = courses.length > 3 ? ` ve ${courses.length - 3} ders daha` : '';
  return `Eşleştirilmemiş derslerde ${total} yaklaşan kayıt atlandı: ${named.join(', ')}${more}. Ders eşleştirmesinden bağlarsan radar onları da okur.`;
}
