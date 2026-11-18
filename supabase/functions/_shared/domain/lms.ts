// Okul radarı's rules that do not need a network: what a Moodle address is,
// how the key comes back from a school's single sign-on, what a teacher's
// HTML says in plain text, which Moodle course a Tekrar course is, and how a
// Moodle deadline lands on the student's calendar. The web app and lms-sync
// run the same code.
import type { IsoDate } from '../contracts/enums.contract.ts';
import { LMS_SERVICE, type LmsCourse, type LmsEventKind, type LmsLoginType } from '../contracts/lms.contract.ts';

// ---------------------------------------------------------------------------
// The site's address
// ---------------------------------------------------------------------------

/** Folders and scripts of a Moodle site: a page pasted instead of the site is cut here. */
const MOODLE_PATHS = new Set([
  'login',
  'my',
  'course',
  'admin',
  'user',
  'mod',
  'blocks',
  'calendar',
  'grade',
  'message',
  'webservice',
  'lib',
  'theme',
  'auth',
  'enrol',
  'report',
  'badges',
  'dashboard',
  'pluginfile.php',
  'index.php',
]);

/**
 * The address of a Moodle site from whatever the student pasted — "lms.okul.edu.tr",
 * "https://lms.okul.edu.tr/my/", "https://uzem.okul.edu.tr/moodle/login/index.php".
 * https only (http only for a local test server, or with `allowHttp` in a
 * development setup). Null when it is not an address.
 */
export function normalizeSiteUrl(input: string, options: { allowHttp?: boolean } = {}): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (local || options.allowHttp))) return null;
  if (url.username || url.password) return null;
  if (!local && !options.allowHttp && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  const cut = segments.findIndex((segment) => {
    const lower = segment.toLowerCase();
    return MOODLE_PATHS.has(lower) || lower.endsWith('.php');
  });
  const kept = cut === -1 ? segments : segments.slice(0, cut);
  return `${url.protocol}//${url.host.toLowerCase()}${kept.length > 0 ? `/${kept.join('/')}` : ''}`;
}

/** Moodle's typeoflogin: 1 = in the app, 2 = in a browser, 3 = in an embedded browser (both SSO). */
export function loginTypeOf(value: unknown): LmsLoginType {
  const number = typeof value === 'number' ? value : Number(value);
  return number === 2 ? 'browser' : number === 3 ? 'embedded' : 'app';
}

// ---------------------------------------------------------------------------
// The key through the school's single sign-on
// ---------------------------------------------------------------------------

/** A random passport for one SSO launch (the Moodle app sends one too). */
export function newPassport(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The page that, once the student is signed in to Moodle in their browser,
 * ends on "moodlemobile://token=…". `confirmed=1` makes Moodle show that link
 * on a page ("Uygulamayı başlatmak için buraya tıklayın") instead of only
 * redirecting to it, so it can be copied on a computer with no Moodle app.
 * `oauthId` starts straight at a "… ile giriş yap" provider.
 */
export function ssoLaunchUrl(input: { launchUrl: string; passport: string; oauthId?: number | null }): string {
  const url = new URL(input.launchUrl);
  url.searchParams.set('service', LMS_SERVICE);
  url.searchParams.set('passport', input.passport);
  url.searchParams.set('urlscheme', 'moodlemobile');
  url.searchParams.set('confirmed', '1');
  if (input.oauthId) url.searchParams.set('oauthsso', String(input.oauthId));
  return url.toString();
}

/** The launch page of a site, when its public settings did not name it. */
export const defaultLaunchUrl = (siteUrl: string): string => `${siteUrl}/admin/tool/mobile/launch.php`;

export interface LaunchToken {
  /** The web service key: 32 hexadecimal characters. */
  token: string;
  /** Lets the Moodle app renew a session; kept, not needed to read. */
  privateToken: string | null;
  /** md5(wwwroot + passport), when it came through an SSO launch. */
  siteId: string | null;
}

const MOODLE_TOKEN = /^[0-9a-f]{32}$/i;

/**
 * The key out of whatever the student copied: the whole
 * "moodlemobile://token=…" link (or Chrome's "Failed to launch 'moodlemobile://token=…'"
 * line), its base64 part, or a 32-character key from Moodle's own key page.
 */
export function parseLaunchToken(input: string): LaunchToken | null {
  const text = input.trim();
  if (MOODLE_TOKEN.test(text)) return { token: text.toLowerCase(), privateToken: null, siteId: null };

  const match = text.match(/token=([A-Za-z0-9+/=_%-]+)/);
  let encoded = match?.[1] ?? text;
  try {
    encoded = decodeURIComponent(encoded);
  } catch {
    // Not percent-encoded after all: use it as it is.
  }
  encoded = encoded.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(encoded)) return null;
  const padded = encoded.length % 4 === 0 ? encoded : encoded + '='.repeat(4 - (encoded.length % 4));
  let decoded: string;
  try {
    decoded = atob(padded);
  } catch {
    return null;
  }
  const [siteId = '', token = '', privateToken = ''] = decoded.split(':::');
  if (!MOODLE_TOKEN.test(token)) return null;
  return {
    token: token.toLowerCase(),
    privateToken: /^[0-9A-Za-z]{8,128}$/.test(privateToken) ? privateToken : null,
    siteId: MOODLE_TOKEN.test(siteId) ? siteId.toLowerCase() : null,
  };
}

/** "…a1b2" — what the app may show of a key. */
export const tokenHint = (token: string): string => token.slice(-4);

// ---------------------------------------------------------------------------
// Moodle's calendar link
// ---------------------------------------------------------------------------

const CALENDAR_EXPORT = '/calendar/export_execute.php';

/** Moodle's "Takvimi dışa aktar" page, where "Takvim URL'sini al" gives the link. */
export const calendarExportPage = (siteUrl: string): string => `${siteUrl}/calendar/export.php`;

export interface CalendarLink {
  /** The site, as the link names it. */
  siteUrl: string;
  /** The link the radar reads: every kind of event, recent and coming. */
  url: string;
  /** Moodle's id for the student, when the link carries it (older sites name the user instead). */
  lmsUserId: number | null;
  /** The last characters of its authtoken. */
  hint: string;
}

/**
 * The calendar export link out of whatever the student copied (the address,
 * or a line around it). Whatever events and time range they picked on
 * Moodle's page, the radar asks for every event, recent and coming: the
 * authtoken does not depend on those choices.
 */
export function parseCalendarUrl(input: string, options: { allowHttp?: boolean } = {}): CalendarLink | null {
  const found = input.match(/https?:\/\/[^\s"'<>]+/i);
  if (!found) return null;
  let url: URL;
  try {
    url = new URL(found[0].replace(/&amp;/g, '&'));
  } catch {
    return null;
  }
  const path = url.pathname;
  const at = path.toLowerCase().lastIndexOf(CALENDAR_EXPORT);
  if (at === -1 || at + CALENDAR_EXPORT.length !== path.length) return null;
  const siteUrl = normalizeSiteUrl(`${url.protocol}//${url.host}${path.slice(0, at)}`, options);
  if (!siteUrl) return null;

  const authtoken = url.searchParams.get('authtoken') ?? '';
  if (!/^[0-9A-Za-z]{16,128}$/.test(authtoken)) return null;
  const userid = url.searchParams.get('userid') ?? '';
  const username = (url.searchParams.get('username') ?? '').trim();
  const lmsUserId = /^[1-9][0-9]{0,14}$/.test(userid) ? Number(userid) : null;
  if (lmsUserId === null && !username) return null;

  const clean = new URL(`${siteUrl}${CALENDAR_EXPORT}`);
  if (lmsUserId !== null) clean.searchParams.set('userid', String(lmsUserId));
  else clean.searchParams.set('username', username);
  clean.searchParams.set('authtoken', authtoken);
  clean.searchParams.set('preset_what', 'all');
  clean.searchParams.set('preset_time', 'recentupcoming');
  return { siteUrl, url: clean.toString(), lmsUserId, hint: authtoken.slice(-4) };
}

/** Calendar courses are numbered from here up: far above any id Moodle gives a course. */
export const CALENDAR_COURSE_BASE = 2 ** 40;

/**
 * A course a calendar names only by its short name ("PHYS 102.A"): a stable
 * number for it (FNV-1a of the name), so it is matched like a course the
 * app's key lists.
 */
export function calendarCourseId(shortname: string): number {
  const text = shortname.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return CALENDAR_COURSE_BASE + hash;
}

// ---------------------------------------------------------------------------
// Attendance sessions
// ---------------------------------------------------------------------------

/** "Attendance", "Yoklama", "Fizik yoklaması", "Devam takibi", "DEVAMSIZLIK" — read lower-cased the Turkish way. */
const ATTENDANCE = /(?<!\p{L})(attendance|yoklama|devams[ıi]zl[ıi]k|devam (tak[ıi]b|durum|ç[ıi]zelge|kontrol|l[ıi]ste))/u;

/**
 * A lesson's attendance session: Moodle's attendance activity puts one in
 * the calendar for every lesson. Nothing to plan, so the radar leaves them
 * out unless the student turned them on. Calendar entries only: an
 * announcement about attendance is still news.
 */
export const isAttendance = (item: { kind: LmsEventKind; title: string }): boolean =>
  item.kind === 'event' && ATTENDANCE.test(item.title.toLocaleLowerCase('tr'));

// ---------------------------------------------------------------------------
// A teacher's HTML as plain text
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ccedil: 'ç',
  Ccedil: 'Ç',
  ouml: 'ö',
  Ouml: 'Ö',
  uuml: 'ü',
  Uuml: 'Ü',
  scedil: 'ş',
  Scedil: 'Ş',
  gbreve: 'ğ',
  Gbreve: 'Ğ',
  inodot: 'ı',
  Idot: 'İ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      const code = Number.parseInt(name.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    if (name.startsWith('#')) {
      const code = Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });
}

/** Plain text of an announcement or an assignment's description: paragraphs kept, tags gone, cut at `max`. */
export function htmlToText(html: string | null | undefined, max = 4000): string {
  if (!html) return '';
  const text = decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|h[1-6]|tr|table|ul|ol|blockquote)>/gi, '\n')
      .replace(/<\/?(td|th)[^>]*>/gi, ' ')
      // Inline tags (<strong>, <span>…) sit inside words: "18 <b>Kasım</b>'a".
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// ---------------------------------------------------------------------------
// Which Moodle course a Tekrar course is
// ---------------------------------------------------------------------------

const fold = (text: string): string =>
  text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const ROMAN: Record<string, string> = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6' };
const STOP_WORDS = new Set(['ve', 'and', 'of', 'the', 'ile', 'icin', 'for', 'to', 'in', 'giris', 'introduction', 'intro']);

function words(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => ROMAN[word] ?? word)
    .filter((word) => !STOP_WORDS.has(word));
}

const compact = (text: string): string => fold(text).replace(/[^a-z0-9]/g, '');

export interface MatchableCourse {
  id: string;
  name: string;
  code: string | null;
}

/** 0…1: how surely a Moodle course is this course. A shared course code is near certain. */
export function courseMatchScore(course: MatchableCourse, lms: LmsCourse): number {
  const code = course.code ? compact(course.code) : '';
  const lmsText = `${lms.shortname} ${lms.fullname}`;
  if (code.length >= 4 && /\d/.test(code) && compact(lmsText).includes(code)) return 1;
  const own = [...new Set(words(course.name))];
  if (own.length === 0) return 0;
  const theirs = new Set(words(lmsText));
  const shared = own.filter((word) => theirs.has(word));
  // A number alone ("2") is not a match: there must be a real word in common.
  if (!shared.some((word) => /[a-z]/.test(word) && word.length >= 3)) return 0;
  return (shared.length / own.length) * 0.9;
}

/** The surest Moodle course for each unmatched Tekrar course (score ≥ 0.6), each Moodle course used once. */
export function suggestCourseMatches(
  courses: readonly MatchableCourse[],
  lmsCourses: readonly LmsCourse[],
  taken: ReadonlySet<number> = new Set(),
): Map<string, number> {
  const pairs: { courseId: string; lmsId: number; score: number }[] = [];
  for (const course of courses) {
    for (const lms of lmsCourses) {
      if (taken.has(lms.id)) continue;
      const score = courseMatchScore(course, lms);
      if (score >= 0.6) pairs.push({ courseId: course.id, lmsId: lms.id, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const result = new Map<string, number>();
  const used = new Set<number>();
  for (const pair of pairs) {
    if (result.has(pair.courseId) || used.has(pair.lmsId)) continue;
    result.set(pair.courseId, pair.lmsId);
    used.add(pair.lmsId);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Moodle's clock on the student's calendar
// ---------------------------------------------------------------------------

/** A Unix time (seconds) as the student's local date and time. */
export function localDateTime(epochSeconds: number, timeZone: string): { date: IsoDate; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochSeconds * 1000));
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/**
 * The last day work can be done for a deadline: "teslim 10 Kasım 00:00" is
 * the night of the 9th, so a deadline in the first hour of a day belongs to
 * the day before.
 */
export function deadlineDay(epochSeconds: number, timeZone: string): IsoDate {
  const { date, time } = localDateTime(epochSeconds, timeZone);
  if (time >= '01:00') return date;
  const previous = new Date(`${date}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** "10 Kas Salı". */
export function shortDayLabel(date: IsoDate): string {
  const day = new Date(`${date}T00:00:00Z`);
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${WEEKDAYS[day.getUTCDay()]}`;
}

/**
 * A browser link to a Moodle file: the web service's pluginfile (which wants
 * the key) turned into the site's own (which wants a signed-in browser). The
 * key never goes into a link the app shows.
 */
export function browserFileUrl(fileUrl: string): string {
  const url = new URL(fileUrl);
  url.pathname = url.pathname.replace('/webservice/pluginfile.php', '/pluginfile.php');
  url.searchParams.delete('token');
  url.searchParams.delete('wstoken');
  return url.toString();
}
