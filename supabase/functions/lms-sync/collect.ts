// What Moodle listed, as the radar's items: one shape for an assignment, an
// announcement and a course event, each with Moodle's own id and Moodle's own
// "last changed". An item seen before with the same "last changed" is not
// read again — no download, no model.
import { LMS_HORIZON_DAYS, LMS_LOOKBACK_DAYS, type LmsEventKind } from '../_shared/contracts/lms.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { deadlineDay, htmlToText } from '../_shared/domain/lms.ts';
import type { MoodleAssignment, MoodleDiscussion, MoodleEvent, MoodleFile } from './moodle.ts';

const DAY = 86_400;
export const MAX_BODY_CHARS = 6000;

export interface IncomingItem {
  externalId: string;
  kind: LmsEventKind;
  lmsCourseId: number;
  /** The Tekrar course it was read for. */
  courseId: string;
  title: string;
  body: string;
  url: string | null;
  /** Moodle's deadline (assignment) or start (event), ISO. */
  dueAt: string | null;
  /** The last day work can be done for it, on the student's calendar. */
  dueDay: IsoDate | null;
  postedAt: string | null;
  updatedAt: string;
  files: MoodleFile[];
}

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

export interface CollectInput {
  siteUrl: string;
  /** Moodle course id → Tekrar course id, for the matched courses only. */
  courseByLms: ReadonlyMap<number, string>;
  assignments: readonly MoodleAssignment[];
  discussions: readonly { lmsCourseId: number; discussion: MoodleDiscussion }[];
  events: readonly MoodleEvent[];
  /** Unix seconds. */
  now: number;
  today: IsoDate;
  timeZone: string;
}

/**
 * The items worth showing: assignments whose deadline has not passed (or,
 * without one, changed lately), announcements of the last two weeks, and the
 * teacher's course events of the coming months.
 */
export function collectItems(input: CollectInput): IncomingItem[] {
  const { siteUrl, courseByLms, now, today, timeZone } = input;
  const since = now - LMS_LOOKBACK_DAYS * DAY;
  const items: IncomingItem[] = [];

  for (const assignment of input.assignments) {
    const courseId = courseByLms.get(assignment.course);
    if (!courseId) continue;
    const dueDay = assignment.duedate > 0 ? deadlineDay(assignment.duedate, timeZone) : null;
    if (dueDay !== null ? dueDay < today : assignment.timemodified < since) continue;
    items.push({
      externalId: `assign:${assignment.id}`,
      kind: 'assignment',
      lmsCourseId: assignment.course,
      courseId,
      title: assignment.name.slice(0, 300),
      body: htmlToText(assignment.intro, MAX_BODY_CHARS),
      url: assignment.cmid > 0 ? `${siteUrl}/mod/assign/view.php?id=${assignment.cmid}` : null,
      dueAt: assignment.duedate > 0 ? iso(assignment.duedate) : null,
      dueDay,
      postedAt: assignment.allowsubmissionsfromdate > 0 ? iso(assignment.allowsubmissionsfromdate) : null,
      updatedAt: iso(assignment.timemodified || assignment.duedate || now),
      files: assignment.files,
    });
  }

  for (const { lmsCourseId, discussion } of input.discussions) {
    const courseId = courseByLms.get(lmsCourseId);
    if (!courseId) continue;
    if (Math.max(discussion.created, discussion.modified) < since) continue;
    const by = discussion.userfullname ? `${discussion.userfullname}: ` : '';
    items.push({
      externalId: `post:${discussion.discussion}`,
      kind: 'announcement',
      lmsCourseId,
      courseId,
      title: discussion.subject.slice(0, 300),
      body: `${by}${htmlToText(discussion.message, MAX_BODY_CHARS - by.length)}`,
      url: `${siteUrl}/mod/forum/discuss.php?d=${discussion.discussion}`,
      dueAt: null,
      dueDay: null,
      postedAt: discussion.created > 0 ? iso(discussion.created) : null,
      updatedAt: iso(discussion.modified || discussion.created || now),
      files: discussion.files,
    });
  }

  const horizon = now + LMS_HORIZON_DAYS * DAY;
  for (const event of input.events) {
    const courseId = courseByLms.get(event.courseid);
    if (!courseId || event.timestart < now - DAY || event.timestart > horizon) continue;
    items.push({
      externalId: `event:${event.id}`,
      kind: 'event',
      lmsCourseId: event.courseid,
      courseId,
      title: event.name.slice(0, 300),
      body: htmlToText(event.description, MAX_BODY_CHARS),
      url: `${siteUrl}/calendar/view.php?view=day&course=${event.courseid}&time=${event.timestart}`,
      dueAt: iso(event.timestart),
      dueDay: deadlineDay(event.timestart + 3600, timeZone),
      postedAt: null,
      updatedAt: iso(event.timemodified || event.timestart),
      files: [],
    });
  }

  // One item per Moodle id, however many times a list repeated it.
  const unique = new Map<string, IncomingItem>();
  for (const item of items) if (!unique.has(item.externalId)) unique.set(item.externalId, item);
  return [...unique.values()];
}

export interface KnownEvent {
  id: string;
  updatedAtLms: string;
  status: 'pending' | 'applied' | 'dismissed';
  revision: number;
  appliedTaskIds: string[];
  /** Its "/okul" check-in was undone in Geçmiş. */
  reverted: boolean;
  attachmentIds: string[];
}

export interface ItemDiff {
  fresh: IncomingItem[];
  /** Changed in Moodle since the radar last read it. */
  changed: { item: IncomingItem; known: KnownEvent }[];
  unchanged: number;
}

/** New, changed and the rest — by Moodle's own "last changed". */
export function diffItems(items: readonly IncomingItem[], known: ReadonlyMap<string, KnownEvent>): ItemDiff {
  const diff: ItemDiff = { fresh: [], changed: [], unchanged: 0 };
  for (const item of items) {
    const seen = known.get(item.externalId);
    if (!seen) diff.fresh.push(item);
    else if (Date.parse(item.updatedAt) > Date.parse(seen.updatedAtLms)) diff.changed.push({ item, known: seen });
    else diff.unchanged++;
  }
  return diff;
}

/**
 * Which new and changed updates a sync reads first, when there are more than
 * it reads at once (LMS_MAX_READ): the nearest deadline or event first, so
 * homework due next week never waits behind an event two months off; news
 * and undated work count as today's; then Moodle's latest change.
 */
export function readingOrder<T extends { item: IncomingItem }>(entries: readonly T[], today: IsoDate): T[] {
  const day = (item: IncomingItem): IsoDate => (item.dueDay !== null && item.dueDay > today ? item.dueDay : today);
  return [...entries].sort(
    (a, b) => day(a.item).localeCompare(day(b.item)) || Date.parse(b.item.updatedAt) - Date.parse(a.item.updatedAt),
  );
}

/** Files worth keeping: PDFs and photos, within the library's size limit. */
export function keepable(file: MoodleFile): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const mime = (file.mimetype ?? '').toLowerCase();
  const name = file.filename.toLowerCase();
  if (file.filesize !== null && file.filesize > 20 * 1024 * 1024) return null;
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'application/pdf';
  if (mime === 'image/jpeg' || /\.jpe?g$/.test(name)) return 'image/jpeg';
  if (mime === 'image/png' || name.endsWith('.png')) return 'image/png';
  if (mime === 'image/webp' || name.endsWith('.webp')) return 'image/webp';
  return null;
}
