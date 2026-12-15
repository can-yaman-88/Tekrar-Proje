// Moodle, as its mobile app talks to it: the site's public settings, the
// login that returns the app's key, and the REST web service with that key.
//
// Every address comes from the student, so every request goes through
// safeFetch: https only, no address inside a private network, redirects
// followed by hand (and checked) a few times at most, a timeout, and a cap
// on what is read back.
import { LMS_SERVICE, type LmsCourse, type LmsProvider } from '../_shared/contracts/lms.contract.ts';
import { loginTypeOf } from '../_shared/domain/lms.ts';
import { HttpError } from '../_shared/errors.ts';
import { assertPublicHost, FetchBlockedError, type Resolver } from '../assistant-chat/outside/safe-fetch.ts';

export type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 20_000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** A refusal from Moodle itself, with its errorcode ("invalidlogin", "invalidtoken"…). */
export class MoodleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MoodleError';
  }
}

// ---------------------------------------------------------------------------
// Fetching what a student typed, safely
// ---------------------------------------------------------------------------

/** Hosts a request must never reach: this machine, a private network, a cloud's metadata service. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) return true; // an IPv6 literal: no school publishes Moodle that way
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

export interface SafeFetchOptions {
  /** Local tests only: a Moodle stand-in on localhost. */
  allowPrivate?: boolean;
  timeoutMs?: number;
  /** Tests only: a stand-in for the runtime's name lookup. */
  resolver?: Resolver | null;
}

export function makeSafeFetch(fetchImpl: Fetch, options: SafeFetchOptions = {}): Fetch {
  return async (input, init = {}) => {
    let url = new URL(String(input));
    let method = init.method ?? 'GET';
    let body = init.body;
    const origin = url.origin;
    for (let hop = 0; ; hop++) {
      const local = options.allowPrivate === true;
      if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
        throw new HttpError('bad_request', 'Okul sitesine yalnızca https ile bağlanılır.');
      }
      if (!local && isPrivateHost(url.hostname)) throw new HttpError('bad_request', 'Bu adrese bağlanılamaz.');
      // Security R-12: a public-looking name must not resolve into a private network either.
      if (!local) {
        try {
          await assertPublicHost(url, options.resolver === undefined ? undefined : options.resolver);
        } catch (error) {
          if (error instanceof FetchBlockedError) throw new HttpError('bad_request', 'Bu adrese bağlanılamaz.');
          throw error;
        }
      }
      const response = await fetchImpl(url, {
        ...init,
        method,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
      if (response.status < 300 || response.status >= 400 || response.status === 304) return response;
      const location = response.headers.get('location');
      if (!location || hop >= MAX_REDIRECTS) return response;
      const next = new URL(location, url);
      // Security R-12: what was posted (a Moodle password) never follows a
      // redirect to another site; the redirect itself is the answer.
      if (next.origin !== origin && body !== undefined && body !== null) return response;
      await response.body?.cancel();
      url = next;
      // A redirected POST becomes a GET, as browsers do (except 307/308).
      if (response.status !== 307 && response.status !== 308) {
        method = 'GET';
        body = undefined;
      }
    }
  };
}

/** The body's bytes, refusing past `max` bytes. */
export async function readLimited(response: Response, max: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > max) {
    await response.body?.cancel();
    throw new HttpError('bad_request', 'Okul sitesinden gelen yanıt çok büyük.');
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new HttpError('bad_request', 'Okul sitesinden gelen yanıt çok büyük.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readJsonBody(response: Response): Promise<unknown> {
  const bytes = await readLimited(response, MAX_JSON_BYTES);
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text);
  } catch {
    // A refusal from a firewall the school put in front of Moodle: the address is right.
    if (response.status === 401 || response.status === 403) throw new MoodleError('blocked', blockedNote(response, text));
    // Moodle answers HTML when the address is not a Moodle site, or a proxy stands in front.
    throw new MoodleError('not_json', 'Bu adres bir Moodle web servisi gibi yanıt vermedi.');
  }
}

/** The school's own words for a refusal when it sent plain text; empty for an HTML error page. */
export function blockedNote(response: Response, text: string): string {
  const plain = (response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/plain');
  return plain ? text.replace(/\s+/g, ' ').trim().slice(0, 400) : '';
}

export const unreachable = (error: unknown): HttpError =>
  error instanceof HttpError
    ? error
    : new HttpError('bad_request', 'Okul sitesine ulaşılamadı. Adresi ve internet bağlantısını kontrol et.', { cause: error });

// ---------------------------------------------------------------------------
// Before login: what the site says about itself
// ---------------------------------------------------------------------------

export interface PublicConfig {
  siteUrl: string;
  siteName: string | null;
  loginType: ReturnType<typeof loginTypeOf>;
  launchUrl: string | null;
  providers: LmsProvider[];
  mobileService: boolean | null;
  maintenance: string | null;
}

const asString = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

function oauthIdOf(url: unknown): number | null {
  const text = asString(url);
  if (!text) return null;
  try {
    const id = Number(new URL(text).searchParams.get('id'));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * tool_mobile_get_public_config, the call the Moodle app makes before its
 * login screen. Null when the site does not answer it (an old Moodle, or one
 * with the mobile app plugin off) — then token.php's site check decides.
 */
export async function publicConfig(fetch: Fetch, siteUrl: string): Promise<PublicConfig | null> {
  let response: Response;
  try {
    response = await fetch(`${siteUrl}/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config&lang=tr`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify([{ index: 0, methodname: 'tool_mobile_get_public_config', args: {} }]),
    });
  } catch (error) {
    throw unreachable(error);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  let body: unknown;
  try {
    body = await readJsonBody(response);
  } catch {
    return null;
  }
  const first = Array.isArray(body) ? (body[0] as Record<string, unknown> | undefined) : undefined;
  if (!first || first.error === true || typeof first.data !== 'object' || first.data === null) return null;
  const data = first.data as Record<string, unknown>;
  const wwwroot = asString(data.httpswwwroot) ?? asString(data.wwwroot) ?? siteUrl;
  const providers = Array.isArray(data.identityproviders)
    ? data.identityproviders
        .map((provider): LmsProvider | null => {
          const row = provider as Record<string, unknown>;
          const name = asString(row.name);
          return name ? { id: oauthIdOf(row.url), name: name.slice(0, 80) } : null;
        })
        .filter((provider): provider is LmsProvider => provider !== null)
        .slice(0, 6)
    : [];
  const flag = (value: unknown): boolean | null => (value === undefined || value === null ? null : Boolean(Number(value)));
  return {
    siteUrl: wwwroot.replace(/\/+$/, ''),
    siteName: asString(data.sitename),
    loginType: loginTypeOf(data.typeoflogin),
    launchUrl: asString(data.launchurl),
    providers,
    mobileService: flag(data.enablemobilewebservice) ?? flag(data.enablewebservices),
    maintenance: flag(data.maintenanceenabled) ? (asString(data.maintenancemessage)?.replace(/<[^>]+>/g, ' ').trim().slice(0, 300) ?? 'Bakımda') : null,
  };
}

/** login/token.php?appsitecheck=1: true when the site takes web service logins at all. */
export async function siteCheck(fetch: Fetch, siteUrl: string): Promise<boolean> {
  let response: Response;
  try {
    response = await fetch(`${siteUrl}/login/token.php?appsitecheck=1`, { headers: { accept: 'application/json' } });
  } catch (error) {
    throw unreachable(error);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  try {
    const body = (await readJsonBody(response)) as Record<string, unknown>;
    if (body.appsitecheck === 'ok') return true;
    if (body.errorcode === 'enablewsdescription') {
      throw new MoodleError('enablewsdescription', 'Bu Moodle sitesinde web servisleri kapalı; anahtar alınamaz.');
    }
    return false;
  } catch (error) {
    if (error instanceof MoodleError && error.code === 'enablewsdescription') throw error;
    return false;
  }
}

// ---------------------------------------------------------------------------
// The key
// ---------------------------------------------------------------------------

/** Moodle's refusals in the student's words. */
export function describeMoodleError(error: MoodleError): string {
  switch (error.code) {
    case 'invalidlogin':
      return 'Kullanıcı adı ya da şifre yanlış. Okulun tek oturum açma (Microsoft/Google ile giriş) sistemini kullanıyorsan "Okul girişiyle" sekmesini dene.';
    case 'invalidtoken':
    case 'accessexception':
      return 'Anahtar geçersiz ya da süresi dolmuş. Yeniden bağlan.';
    case 'servicenotavailable':
      return 'Okul, Moodle mobil uygulama servisini kapatmış; anahtar alınamıyor. Bilgi işlemden "Moodle mobil uygulama erişimi"ni açmalarını isteyebilirsin.';
    case 'enablewsdescription':
      return 'Bu Moodle sitesinde web servisleri kapalı; anahtar alınamaz.';
    case 'sitemaintenance':
      return 'Moodle şu an bakımda. Biraz sonra tekrar dene.';
    case 'usernotconfirmed':
      return 'Moodle hesabın henüz onaylanmamış.';
    case 'passwordisexpired':
      return 'Moodle şifrenin süresi dolmuş; önce Moodle\'da yenile.';
    case 'sitepolicynotagreed':
      return 'Moodle\'ın site politikasını henüz kabul etmemişsin: Moodle\'a tarayıcıdan bir kez girip kabul et.';
    case 'restoredaccountresetpassword':
      return 'Moodle hesabın için önce şifre sıfırlaman gerekiyor.';
    case 'not_json':
      return 'Bu adres bir Moodle sitesi gibi yanıt vermedi. Moodle\'ın ana sayfa adresini yaz (ör. https://lms.okul.edu.tr).';
    case 'calendar_auth':
      return 'Moodle bu takvim bağlantısını artık kabul etmiyor. Moodle\'da "Takvim URL\'sini al" ile yeni bağlantı alıp yeniden bağlan.';
    case 'not_calendar':
      return 'Bu adres bir takvim döndürmedi. Moodle\'ın "Takvimi dışa aktar" sayfasında "Takvim URL\'sini al" ile verilen adresin tamamını yapıştır.';
    case 'blocked':
      return error.message
        ? `Okul bu isteği engelledi. Okulun mesajı: "${error.message}"`
        : 'Okul sitesi bu isteği engelledi. Adres doğru; okul, Moodle\'a uygulama dışından bağlanılmasına izin vermiyor olabilir.';
    default:
      return `Moodle isteği reddetti: ${error.message}`.slice(0, 300);
  }
}

export interface LoginToken {
  token: string;
  privateToken: string | null;
}

/**
 * Username and password for the app's key, exactly as the Moodle app logs in
 * (login/token.php). The password goes to the school's own site and nowhere
 * else; it is not kept.
 */
export async function loginForToken(fetch: Fetch, siteUrl: string, username: string, password: string): Promise<LoginToken> {
  let response: Response;
  try {
    response = await fetch(`${siteUrl}/login/token.php`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ username, password, service: LMS_SERVICE }),
    });
  } catch (error) {
    throw unreachable(error);
  }
  const body = (await readJsonBody(response)) as Record<string, unknown>;
  const token = asString(body.token);
  if (token && /^[0-9A-Za-z]{16,128}$/.test(token)) {
    const privateToken = asString(body.privatetoken);
    return { token, privateToken: privateToken && /^[0-9A-Za-z]{8,128}$/.test(privateToken) ? privateToken : null };
  }
  throw new MoodleError(asString(body.errorcode) ?? 'unknown', asString(body.error) ?? 'Giriş başarısız.');
}

// ---------------------------------------------------------------------------
// The web service
// ---------------------------------------------------------------------------

/** courseids[0]=1, events[courseids][0]=1… — how Moodle's REST server reads arrays and objects. */
export function flattenParams(params: Record<string, unknown>): URLSearchParams {
  const out = new URLSearchParams();
  const walk = (prefix: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(`${prefix}[${index}]`, item));
    } else if (typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) walk(prefix ? `${prefix}[${key}]` : key, inner);
    } else {
      out.append(prefix, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
    }
  };
  for (const [key, value] of Object.entries(params)) walk(key, value);
  return out;
}

export interface SiteInfo {
  siteName: string | null;
  siteUrl: string | null;
  userId: number;
  fullname: string | null;
  functions: Set<string>;
}

export interface MoodleFile {
  filename: string;
  fileurl: string;
  mimetype: string | null;
  filesize: number | null;
}

export interface MoodleAssignment {
  id: number;
  cmid: number;
  course: number;
  name: string;
  intro: string;
  duedate: number;
  allowsubmissionsfromdate: number;
  timemodified: number;
  files: MoodleFile[];
}

export interface MoodleDiscussion {
  /** The discussion's id (its link: discuss.php?d=…). */
  discussion: number;
  subject: string;
  message: string;
  created: number;
  /** When its first post was last edited. */
  modified: number;
  userfullname: string | null;
  files: MoodleFile[];
}

export interface MoodleEvent {
  id: number;
  name: string;
  description: string;
  courseid: number;
  timestart: number;
  timemodified: number;
}

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);

function filesOf(value: unknown): MoodleFile[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((file): MoodleFile | null => {
      const row = file as Record<string, unknown>;
      const filename = asString(row.filename);
      const fileurl = asString(row.fileurl);
      if (!filename || !fileurl) return null;
      return { filename, fileurl, mimetype: asString(row.mimetype), filesize: num(row.filesize) || null };
    })
    .filter((file): file is MoodleFile => file !== null);
}

export class MoodleClient {
  constructor(
    private readonly fetch: Fetch,
    readonly siteUrl: string,
    private readonly token: string,
  ) {}

  async call<T = unknown>(wsfunction: string, params: Record<string, unknown> = {}): Promise<T> {
    const body = flattenParams(params);
    body.set('wstoken', this.token);
    let response: Response;
    try {
      response = await this.fetch(
        `${this.siteUrl}/webservice/rest/server.php?moodlewsrestformat=json&wsfunction=${encodeURIComponent(wsfunction)}`,
        { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body },
      );
    } catch (error) {
      throw unreachable(error);
    }
    const data = await readJsonBody(response);
    if (data !== null && typeof data === 'object' && !Array.isArray(data) && 'exception' in data) {
      const error = data as Record<string, unknown>;
      throw new MoodleError(asString(error.errorcode) ?? 'exception', asString(error.message) ?? 'Moodle hatası');
    }
    return data as T;
  }

  async siteInfo(): Promise<SiteInfo> {
    const info = await this.call<Record<string, unknown>>('core_webservice_get_site_info');
    const functions = Array.isArray(info.functions)
      ? new Set(info.functions.map((fn) => asString((fn as Record<string, unknown>).name)).filter((name): name is string => name !== null))
      : new Set<string>();
    const userId = num(info.userid);
    if (userId <= 0) throw new MoodleError('invalidtoken', 'Moodle kullanıcıyı tanımadı.');
    return {
      siteName: asString(info.sitename),
      siteUrl: asString(info.siteurl),
      userId,
      fullname: asString(info.fullname),
      functions,
    };
  }

  async userCourses(userId: number): Promise<LmsCourse[]> {
    const rows = await this.call<unknown[]>('core_enrol_get_users_courses', { userid: userId });
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row): LmsCourse | null => {
        const course = row as Record<string, unknown>;
        const id = num(course.id);
        if (id <= 0) return null;
        return {
          id,
          shortname: (asString(course.shortname) ?? '').slice(0, 200),
          fullname: (asString(course.fullname) ?? asString(course.displayname) ?? `Ders ${id}`).slice(0, 300),
        };
      })
      .filter((course): course is LmsCourse => course !== null)
      .slice(0, 200);
  }

  async assignments(courseIds: readonly number[]): Promise<MoodleAssignment[]> {
    if (courseIds.length === 0) return [];
    const data = await this.call<{ courses?: unknown[] }>('mod_assign_get_assignments', { courseids: [...courseIds] });
    const out: MoodleAssignment[] = [];
    for (const course of data.courses ?? []) {
      const courseRow = course as Record<string, unknown>;
      for (const assignment of (courseRow.assignments as unknown[] | undefined) ?? []) {
        const row = assignment as Record<string, unknown>;
        const id = num(row.id);
        if (id <= 0) continue;
        out.push({
          id,
          cmid: num(row.cmid),
          course: num(row.course) || num(courseRow.id),
          name: asString(row.name) ?? `Ödev ${id}`,
          intro: typeof row.intro === 'string' ? row.intro : '',
          duedate: num(row.duedate),
          allowsubmissionsfromdate: num(row.allowsubmissionsfromdate),
          timemodified: num(row.timemodified),
          files: filesOf(row.introattachments),
        });
      }
    }
    return out;
  }

  /** The announcements forum ("Duyurular", type news) of each course. */
  async newsForums(courseIds: readonly number[]): Promise<{ id: number; course: number }[]> {
    if (courseIds.length === 0) return [];
    const rows = await this.call<unknown[]>('mod_forum_get_forums_by_courses', { courseids: [...courseIds] });
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row) => row as Record<string, unknown>)
      .filter((row) => row.type === 'news')
      .map((row) => ({ id: num(row.id), course: num(row.course) }))
      .filter((row) => row.id > 0);
  }

  async discussions(forumId: number, functions: ReadonlySet<string>): Promise<MoodleDiscussion[]> {
    const modern = functions.size === 0 || functions.has('mod_forum_get_forum_discussions');
    const data = modern
      ? await this.call<{ discussions?: unknown[] }>('mod_forum_get_forum_discussions', { forumid: forumId, page: 0, perpage: 10 })
      : await this.call<{ discussions?: unknown[] }>('mod_forum_get_forum_discussions_paginated', {
          forumid: forumId,
          sortby: 'timemodified',
          sortdirection: 'DESC',
          page: 0,
          perpage: 10,
        });
    return (data.discussions ?? [])
      .map((row): MoodleDiscussion | null => {
        const discussion = row as Record<string, unknown>;
        const id = num(discussion.discussion) || num(discussion.id);
        if (id <= 0) return null;
        return {
          discussion: id,
          subject: asString(discussion.subject) ?? asString(discussion.name) ?? 'Duyuru',
          message: typeof discussion.message === 'string' ? discussion.message : '',
          created: num(discussion.created),
          modified: num(discussion.modified) || num(discussion.created),
          userfullname: asString(discussion.userfullname),
          files: filesOf(discussion.attachments),
        };
      })
      .filter((row): row is MoodleDiscussion => row !== null);
  }

  /** Events the teacher put in a course's calendar ("Vize 1"), not an activity's own dates. */
  async courseEvents(courseIds: readonly number[], from: number, to: number): Promise<MoodleEvent[]> {
    if (courseIds.length === 0) return [];
    const data = await this.call<{ events?: unknown[] }>('core_calendar_get_calendar_events', {
      events: { courseids: [...courseIds] },
      options: { userevents: 0, siteevents: 0, timestart: from, timeend: to, ignorehidden: 1 },
    });
    return (data.events ?? [])
      .map((row) => row as Record<string, unknown>)
      .filter((row) => row.eventtype === 'course' && !asString(row.modulename))
      .map((row) => ({
        id: num(row.id),
        name: asString(row.name) ?? 'Etkinlik',
        description: typeof row.description === 'string' ? row.description : '',
        courseid: num(row.courseid),
        timestart: num(row.timestart),
        timemodified: num(row.timemodified) || num(row.timestart),
      }))
      .filter((row) => row.id > 0 && row.courseid > 0);
  }

  /** A file of the site, with the key; up to MAX_FILE_BYTES. */
  async download(fileUrl: string): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    const url = new URL(fileUrl);
    const site = new URL(this.siteUrl);
    // The key goes to its own site only.
    if (url.host !== site.host) throw new HttpError('bad_request', 'Dosya başka bir siteye işaret ediyor.');
    url.searchParams.set('token', this.token);
    let response: Response;
    try {
      response = await this.fetch(url);
    } catch (error) {
      throw unreachable(error);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError('bad_request', `Dosya indirilemedi (HTTP ${response.status}).`);
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null;
    return { bytes: await readLimited(response, MAX_FILE_BYTES), mimeType };
  }
}
