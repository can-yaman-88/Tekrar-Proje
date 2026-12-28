// Google Calendar API client + pure event builder / content-hash / diff engine (5.2).
// Uses a separate "Tekrar" calendar created under scope `calendar.app.created`
// (KARARLAR #6). Base URLs are overridable via GOOGLE_API_BASE_URL and
// GOOGLE_OAUTH_BASE_URL so integration tests route calls to a local mock server.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { GCAL_SCOPE } from '../_shared/contracts/gcal.contract.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { TESTING_HINT } from '../_shared/google-oauth.ts';
import { addDays } from '../_shared/domain/dates.ts';
import {
  isScheduleBlockActiveOn,
  SCHEDULE_KIND_LABELS,
  type ScheduleBlock,
  type ScheduleException,
  shortTime,
} from '../_shared/domain/schedule.ts';

export const DEFAULT_GOOGLE_API_BASE = 'https://www.googleapis.com';
export const DEFAULT_GOOGLE_OAUTH_BASE = 'https://oauth2.googleapis.com';
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DEFAULT_EXAM_DURATION_MINUTES = 90;
export const SCHEDULE_SYNC_HORIZON_DAYS = 28;

export interface GoogleBaseUrls {
  apiBase: string;
  oauthBase: string;
}

export function resolveGoogleBaseUrls(
  env?: Pick<Env, 'GOOGLE_API_BASE_URL' | 'GOOGLE_OAUTH_BASE_URL'>,
): GoogleBaseUrls {
  const api = (env?.GOOGLE_API_BASE_URL ?? Deno.env.get('GOOGLE_API_BASE_URL') ?? DEFAULT_GOOGLE_API_BASE).replace(/\/+$/, '');
  const oauth = (env?.GOOGLE_OAUTH_BASE_URL ?? Deno.env.get('GOOGLE_OAUTH_BASE_URL') ?? DEFAULT_GOOGLE_OAUTH_BASE).replace(/\/+$/, '');
  return { apiBase: api, oauthBase: oauth };
}

export function buildGoogleAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: GCAL_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    // The client is shared with the Gmail radar: the calendar's token carries the calendar and nothing else.
    include_granted_scopes: 'false',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export interface CalendarSourceExam {
  id: string;
  courseLabel: string;
  title: string;
  examDate: IsoDate;
  startTime: string | null;
  durationMinutes: number | null;
  location: string | null;
  kind: string;
}

export interface CalendarSourceHomework {
  id: string;
  courseLabel: string;
  title: string;
  dueDate: IsoDate;
  estimatedMinutes: number | null;
  source: string;
}

export interface CalendarSourceScheduleBlock extends ScheduleBlock {
  courseLabel: string | null;
}

export interface GoogleEventPayload {
  summary: string;
  description: string;
  location?: string;
  start: { dateTime: string; timeZone: string } | { date: IsoDate };
  end: { dateTime: string; timeZone: string } | { date: IsoDate };
  reminders: {
    useDefault: boolean;
    overrides?: { method: 'popup'; minutes: number }[];
  };
  extendedProperties: {
    private: {
      tekrarId: string;
    };
  };
}

export interface DesiredCalendarEvent {
  key: string;
  payload: GoogleEventPayload;
  hash: string;
}

export interface ExistingCalendarMapping {
  tekrarKey: string;
  googleEventId: string;
  payloadHash: string;
}

export interface CalendarSyncDiff {
  toCreate: DesiredCalendarEvent[];
  toUpdate: { desired: DesiredCalendarEvent; googleEventId: string }[];
  toDelete: ExistingCalendarMapping[];
  unchanged: DesiredCalendarEvent[];
}

const cleanOneLine = (text: string, max: number): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * What a student's own calendar at Google is called. One that exists keeps the
 * name it was made with ("Tekrar", the app's name before 2026-12-28); a new one
 * carries the app's.
 */
export const calendarNameOf = (link: { calendar_id: string | null; calendar_name: string | null } | null): string =>
  (link?.calendar_id ? link.calendar_name : null) || APP_NAME;

/** Formats `<DERS> · <iş>` cleanly without empty separators. */
export function formatEventSummary(courseLabel: string | null | undefined, workTitle: string): string {
  const left = courseLabel ? cleanOneLine(courseLabel, 60) : '';
  const right = cleanOneLine(workTitle, 140);
  if (!left) return right || APP_NAME;
  if (!right) return left;
  if (right.toLocaleLowerCase('tr').startsWith(left.toLocaleLowerCase('tr'))) return right;
  return `${left} · ${right}`;
}

/** Adds `minutes` to `HH:MM` on `date`, rolling over to the next date past midnight. */
export function addMinutesToLocalDateTime(
  date: IsoDate,
  startHHMM: string,
  durationMinutes: number,
): { date: IsoDate; time: string } {
  const [hStr, mStr] = shortTime(startHHMM).split(':');
  const startMin = (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
  const total = startMin + Math.max(5, Math.round(durationMinutes));
  const dayShift = Math.floor(total / 1440);
  const rem = ((total % 1440) + 1440) % 1440;
  const hh = String(Math.floor(rem / 60)).padStart(2, '0');
  const mm = String(rem % 60).padStart(2, '0');
  return {
    date: dayShift === 0 ? date : addDays(date, dayShift),
    time: `${hh}:${mm}:00`,
  };
}

/** Deterministic SHA-256 hex digest of an event payload (for change detection). */
export async function hashEventPayload(payload: GoogleEventPayload): Promise<string> {
  const canonical = JSON.stringify(payload);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const EXAM_KIND_TR: Record<string, string> = {
  midterm: 'Vize',
  final: 'Final',
  quiz: 'Quiz',
  lab: 'Lab',
  lab_exam: 'Lab sınavı',
  other: 'Sınav',
};

/**
 * Builds the full desired Google Calendar event set from Tekrar records:
 * - Exams: timed when startTime is set (duration default 90 dk), all-day otherwise;
 *   90 dk and 30 dk popup reminders; location included; never attendees.
 * - Homework / lab deadlines: all-day event on dueDate; `<DERS> · <iş>`.
 * - Optional class schedule (`syncSchedule = true`): active `attend:true` blocks
 *   within [today, today + horizonDays], skipping cancelled exceptions.
 */
export async function buildDesiredCalendarEvents(input: {
  today: IsoDate;
  timeZone: string;
  exams: readonly CalendarSourceExam[];
  homeworks: readonly CalendarSourceHomework[];
  syncSchedule: boolean;
  scheduleBlocks?: readonly CalendarSourceScheduleBlock[];
  scheduleExceptions?: readonly ScheduleException[];
  horizonDays?: number;
}): Promise<DesiredCalendarEvent[]> {
  const out: DesiredCalendarEvent[] = [];
  const tz = input.timeZone || 'Europe/Istanbul';

  for (const exam of input.exams) {
    const key = `exam:${exam.id}`;
    const duration = exam.durationMinutes && exam.durationMinutes > 0
      ? exam.durationMinutes
      : DEFAULT_EXAM_DURATION_MINUTES;
    const startTime = exam.startTime ? shortTime(exam.startTime) : null;
    const endCalc = startTime ? addMinutesToLocalDateTime(exam.examDate, startTime, duration) : null;
    const kindLabel = EXAM_KIND_TR[exam.kind] ?? 'Sınav';
    const descParts = [`Tür: ${kindLabel}`];
    if (exam.durationMinutes) descParts.push(`Süre: ${exam.durationMinutes} dk`);
    descParts.push(`Kaynak: ${APP_NAME}`);

    const payload: GoogleEventPayload = {
      summary: formatEventSummary(exam.courseLabel, exam.title),
      description: descParts.join(' · '),
      ...(exam.location?.trim() ? { location: cleanOneLine(exam.location, 120) } : {}),
      start: startTime
        ? { dateTime: `${exam.examDate}T${startTime}:00`, timeZone: tz }
        : { date: exam.examDate },
      end: startTime && endCalc
        ? { dateTime: `${endCalc.date}T${endCalc.time}`, timeZone: tz }
        : { date: addDays(exam.examDate, 1) },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 90 },
          { method: 'popup', minutes: 30 },
        ],
      },
      extendedProperties: {
        private: { tekrarId: key },
      },
    };
    out.push({ key, payload, hash: await hashEventPayload(payload) });
  }

  for (const hw of input.homeworks) {
    const key = `task:${hw.id}`;
    const descParts = ['Teslim tarihi'];
    if (hw.estimatedMinutes) descParts.push(`Tahmini: ${hw.estimatedMinutes} dk`);
    descParts.push(`Kaynak: ${APP_NAME}`);

    const payload: GoogleEventPayload = {
      summary: formatEventSummary(hw.courseLabel, hw.title),
      description: descParts.join(' · '),
      start: { date: hw.dueDate },
      end: { date: addDays(hw.dueDate, 1) },
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: 90 }],
      },
      extendedProperties: {
        private: { tekrarId: key },
      },
    };
    out.push({ key, payload, hash: await hashEventPayload(payload) });
  }

  if (input.syncSchedule && input.scheduleBlocks && input.scheduleBlocks.length > 0) {
    const horizon = Math.max(1, Math.min(60, input.horizonDays ?? SCHEDULE_SYNC_HORIZON_DAYS));
    const exceptions = input.scheduleExceptions ?? [];
    for (let offset = 0; offset <= horizon; offset++) {
      const date = addDays(input.today, offset);
      for (const block of input.scheduleBlocks) {
        if (!isScheduleBlockActiveOn(block, exceptions, date)) continue;
        const key = `class:${block.id}:${date}`;
        const startHHMM = shortTime(block.startTime);
        const endHHMM = shortTime(block.endTime);
        const kindLabel = SCHEDULE_KIND_LABELS[block.kind] ?? 'Ders';
        const title = block.title?.trim() || kindLabel;
        const payload: GoogleEventPayload = {
          summary: formatEventSummary(block.courseLabel, title),
          description: `Sabit program (${kindLabel}) · Kaynak: ${APP_NAME}`,
          ...(block.location?.trim() ? { location: cleanOneLine(block.location, 120) } : {}),
          start: { dateTime: `${date}T${startHHMM}:00`, timeZone: tz },
          end: { dateTime: `${date}T${endHHMM}:00`, timeZone: tz },
          reminders: { useDefault: true },
          extendedProperties: {
            private: { tekrarId: key },
          },
        };
        out.push({ key, payload, hash: await hashEventPayload(payload) });
      }
    }
  }

  return out;
}

/** Pure diff between desired Tekrar events and existing Google Calendar mappings. */
export function computeSyncDiff(
  desired: readonly DesiredCalendarEvent[],
  existing: readonly ExistingCalendarMapping[],
): CalendarSyncDiff {
  const existingByKey = new Map(existing.map((row) => [row.tekrarKey, row]));
  const desiredKeys = new Set(desired.map((item) => item.key));

  const toCreate: DesiredCalendarEvent[] = [];
  const toUpdate: { desired: DesiredCalendarEvent; googleEventId: string }[] = [];
  const unchanged: DesiredCalendarEvent[] = [];

  for (const item of desired) {
    const prev = existingByKey.get(item.key);
    if (!prev) {
      toCreate.push(item);
    } else if (prev.payloadHash !== item.hash) {
      toUpdate.push({ desired: item, googleEventId: prev.googleEventId });
    } else {
      unchanged.push(item);
    }
  }

  const toDelete = existing.filter((row) => !desiredKeys.has(row.tekrarKey));
  return { toCreate, toUpdate, toDelete, unchanged };
}

// ---------------------------------------------------------------------------
// Google OAuth & Calendar v3 HTTP client
// ---------------------------------------------------------------------------

/** One call to Google may not hold the function longer than this. */
const TIMEOUT_MS = 15_000;

/** Its message is written for the student: it goes to the card in Settings and to an outside AI. */
export class GoogleCalendarApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Google ended the permission: trying again cannot help, connecting again does. */
    readonly revocable = false,
  ) {
    super(message);
    this.name = 'GoogleCalendarApiError';
  }
}

export const ACCESS_ENDED = `Google Takvim izninin süresi dolmuş ya da izin kaldırılmış. Yeniden bağla. ${TESTING_HINT}`;

const API_CLOSED =
  'Google projende "Google Calendar API" açık değil. Google Cloud Console\'da projeni seçip etkinleştir, sonra yeniden dene.';

/**
 * Google's one-word reason for a refusal ("rateLimitExceeded", "invalid_grant").
 * Nothing else of its answer is kept: the body can carry the request back, and
 * what is shown or stored must not depend on what Google writes in it.
 */
async function refusalReason(res: Response): Promise<string | null> {
  const body: unknown = await res.json().catch(() => null);
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  const nested = typeof error === 'object' && error !== null ? (error as { errors?: { reason?: unknown }[]; status?: unknown }) : null;
  const reason = nested ? (nested.errors?.[0]?.reason ?? nested.status) : error;
  return typeof reason === 'string' && /^[A-Za-z_]{2,60}$/.test(reason) ? reason : null;
}

function refusal(what: string, status: number, reason: string | null): GoogleCalendarApiError {
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') return new GoogleCalendarApiError(status, API_CLOSED);
  return new GoogleCalendarApiError(status, `${what} (Google ${status}${reason ? `: ${reason}` : ''}).`);
}

export interface GoogleCalendarClient {
  exchangeCode(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
    codeVerifier: string | null;
  }): Promise<{ accessToken: string; refreshToken: string }>;
  refreshAccessToken(input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<string>;
  /** Gives the permission back to Google. True once it is gone (also when it already was). */
  revoke(token: string): Promise<boolean>;
  ensureCalendar(input: {
    accessToken: string;
    existingCalendarId: string | null;
    summary: string;
    timeZone: string;
  }): Promise<string>;
  listTekrarEvents(accessToken: string, calendarId: string): Promise<Map<string, string>>;
  insertEvent(accessToken: string, calendarId: string, payload: GoogleEventPayload): Promise<string>;
  patchEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    payload: GoogleEventPayload,
  ): Promise<{ id: string; recreated: boolean }>;
  deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<void>;
}

export function createGoogleCalendarClient(
  urls: GoogleBaseUrls,
  fetchImpl: typeof fetch = fetch,
): GoogleCalendarClient {
  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new GoogleCalendarApiError(504, 'Google\'a ulaşılamadı. Biraz sonra yeniden denenecek.');
    }
  };

  const authHeaders = (accessToken: string) => ({
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  });

  const insertEvent = async (
    accessToken: string,
    calendarId: string,
    payload: GoogleEventPayload,
  ): Promise<string> => {
    const res = await call(
      `${urls.apiBase}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
      {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) {
      throw refusal('Etkinlik oluşturulamadı', res.status, await refusalReason(res));
    }
    const data = (await res.json()) as { id?: string };
    if (!data.id) throw new GoogleCalendarApiError(502, 'Google Takvim etkinlik kimliği döndürmedi.');
    return data.id;
  };

  return {
    async exchangeCode(input) {
      const res = await call(`${urls.oauthBase}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: input.clientId,
          client_secret: input.clientSecret,
          code: input.code,
          redirect_uri: input.redirectUri,
          grant_type: 'authorization_code',
          ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
        }),
      });
      if (!res.ok) {
        const reason = await refusalReason(res);
        if (reason === 'invalid_client') {
          throw new HttpError('bad_request', 'Google istemciyi tanımadı: Okul takvimi sayfasındaki istemci kimliğini ve gizli anahtarı kontrol et.');
        }
        throw new HttpError('bad_request', 'Google onayı geçersiz ya da süresi dolmuş. "Google Takvim\'i bağla" ile yeniden dene.');
      }
      const data = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; scope?: string } | null;
      if (!data?.access_token) {
        throw new GoogleCalendarApiError(502, 'Google beklenmeyen bir yanıt verdi.');
      }
      // The consent screen lets the student untick a permission: a token without
      // the calendar would connect and then fail at every sync.
      if (!(data.scope ?? '').split(/\s+/).includes(GCAL_SCOPE)) {
        throw new HttpError('bad_request', 'Takvim izni verilmedi. Onay ekranında takvim erişimini işaretleyip yeniden dene.');
      }
      if (!data.refresh_token) {
        throw new HttpError('bad_request', 'Google kalıcı erişim vermedi. Google hesabında bu bağlantının eski iznini kaldırıp yeniden bağla.');
      }
      return { accessToken: data.access_token, refreshToken: data.refresh_token };
    },

    async refreshAccessToken(input) {
      const res = await call(`${urls.oauthBase}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: input.clientId,
          client_secret: input.clientSecret,
          refresh_token: input.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (!res.ok) {
        const reason = await refusalReason(res);
        // invalid_grant: expired or taken back. unauthorized_client: the token was
        // given to another client (the student replaced the one in the Vault).
        if (reason === 'invalid_grant' || reason === 'unauthorized_client') {
          throw new GoogleCalendarApiError(res.status, ACCESS_ENDED, true);
        }
        throw refusal('Google oturumu yenilenemedi', res.status, reason);
      }
      const data = (await res.json().catch(() => null)) as { access_token?: string } | null;
      if (!data?.access_token) {
        throw new GoogleCalendarApiError(502, 'Google beklenmeyen bir yanıt verdi.');
      }
      return data.access_token;
    },

    async revoke(token) {
      try {
        const res = await call(`${urls.oauthBase}/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }),
        });
        return res.ok || (await refusalReason(res)) === 'invalid_token';
      } catch {
        return false;
      }
    },

    async ensureCalendar(input) {
      if (input.existingCalendarId) {
        const check = await call(
          `${urls.apiBase}/calendar/v3/calendars/${encodeURIComponent(input.existingCalendarId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${input.accessToken}` },
          },
        );
        if (check.ok) return input.existingCalendarId;
        if (check.status !== 404 && check.status !== 410) {
          throw refusal('Takvim kontrol edilemedi', check.status, await refusalReason(check));
        }
      }

      const created = await call(`${urls.apiBase}/calendar/v3/calendars`, {
        method: 'POST',
        headers: authHeaders(input.accessToken),
        body: JSON.stringify({
          summary: input.summary,
          description: `${APP_NAME} tarafından yönetilen sınav, ödev ve ders programı takvimi.`,
          timeZone: input.timeZone,
        }),
      });
      if (!created.ok) {
        throw refusal(`"${input.summary}" takvimi oluşturulamadı`, created.status, await refusalReason(created));
      }
      const data = (await created.json()) as { id?: string };
      if (!data.id) throw new GoogleCalendarApiError(502, 'Google Takvim kimliği döndürmedi.');
      return data.id;
    },

    async listTekrarEvents(accessToken, calendarId) {
      const out = new Map<string, string>();
      let pageToken: string | undefined;
      for (let page = 0; page < 10; page++) {
        const params = new URLSearchParams({ maxResults: '250', singleEvents: 'true', showDeleted: 'false' });
        if (pageToken) params.set('pageToken', pageToken);
        const res = await call(
          `${urls.apiBase}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
          { method: 'GET', headers: { Authorization: `Bearer ${accessToken}` } },
        );
        // A list cut short looks like "no events yet" and everything would be created twice.
        if (!res.ok) throw refusal('Takvimdeki etkinlikler okunamadı', res.status, await refusalReason(res));
        const data = (await res.json()) as {
          items?: { id?: string; extendedProperties?: { private?: { tekrarId?: string } } }[];
          nextPageToken?: string;
        };
        for (const item of data.items ?? []) {
          const key = item.extendedProperties?.private?.tekrarId;
          if (key && item.id) out.set(key, item.id);
        }
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      }
      return out;
    },

    insertEvent,

    async patchEvent(accessToken, calendarId, eventId, payload) {
      const res = await call(
        `${urls.apiBase}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'PATCH',
          headers: authHeaders(accessToken),
          body: JSON.stringify(payload),
        },
      );
      if (res.status === 404 || res.status === 410) {
        const newId = await insertEvent(accessToken, calendarId, payload);
        return { id: newId, recreated: true };
      }
      if (!res.ok) {
        throw refusal('Etkinlik güncellenemedi', res.status, await refusalReason(res));
      }
      const data = (await res.json()) as { id?: string };
      return { id: data.id ?? eventId, recreated: false };
    },

    async deleteEvent(accessToken, calendarId, eventId) {
      const res = await call(
        `${urls.apiBase}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (res.status === 404 || res.status === 410 || res.ok) return;
      throw refusal('Etkinlik silinemedi', res.status, await refusalReason(res));
    },
  };
}
