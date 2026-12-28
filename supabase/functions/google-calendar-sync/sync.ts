// Database orchestration for Google Calendar sync (5.2).
// Study side of the glass wall: never queries any mas_* table or MAS RPC.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { GoogleCalendarRunResponse, GoogleCalendarStatus } from '../_shared/contracts/gcal.contract.ts';
import type { Env } from '../_shared/env.ts';
import type { Logger } from '../_shared/http.ts';
import { runInBackground } from '../_shared/http.ts';
import { addDays } from '../_shared/domain/dates.ts';
import { localDateIn } from '../_shared/domain/capacity.ts';
import { parseScheduleKind, type ScheduleException, shortTime } from '../_shared/domain/schedule.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import {
  buildDesiredCalendarEvents,
  calendarNameOf,
  type CalendarSourceExam,
  type CalendarSourceHomework,
  type CalendarSourceScheduleBlock,
  computeSyncDiff,
  createGoogleCalendarClient,
  type ExistingCalendarMapping,
  GoogleCalendarApiError,
  type GoogleCalendarClient,
  resolveGoogleBaseUrls,
  SCHEDULE_SYNC_HORIZON_DAYS,
} from './gcal.ts';

export interface StoredGcalCredentials {
  clientId: string | null;
  clientSecret: string | null;
  refreshToken: string | null;
  /** The Gmail radar holds a permission from the same client. */
  gmailConnected: boolean;
}

/** Reads OAuth client (shared Vault secret or env fallback) + calendar refresh token (service role only). */
export async function readCalendarCredentials(
  service: TypedClient,
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET'>,
  userId: string,
): Promise<StoredGcalCredentials> {
  const { data, error } = await service.rpc('read_gcal_credentials', { p_user_id: userId });
  if (error) {
    throw new Error(`Takvim kimlik bilgileri okunamadı: ${error.message}`);
  }
  const raw = (data ?? {}) as { client_id?: string | null; client_secret?: string | null; refresh_token?: string | null; gmail_connected?: boolean };
  return {
    clientId: raw.client_id ?? env.GMAIL_CLIENT_ID ?? null,
    clientSecret: raw.client_secret ?? env.GMAIL_CLIENT_SECRET ?? null,
    refreshToken: raw.refresh_token ?? null,
    gmailConnected: raw.gmail_connected === true,
  };
}

/** Returns current Google Calendar link status for Settings & MCP `calendar_sync({ action: "status" })`. */
export async function getCalendarStatus(deps: {
  service: TypedClient;
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET'>;
  userId: string;
}): Promise<GoogleCalendarStatus> {
  const [linkRes, countRes, creds] = await Promise.all([
    deps.service
      .from('google_calendar_links')
      .select('calendar_id, calendar_name, sync_schedule, connected_at, dirty_at, last_sync_at, last_error')
      .eq('user_id', deps.userId)
      .maybeSingle(),
    deps.service
      .from('google_calendar_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', deps.userId),
    readCalendarCredentials(deps.service, deps.env, deps.userId).catch(
      (): StoredGcalCredentials => ({ clientId: null, clientSecret: null, refreshToken: null, gmailConnected: false }),
    ),
  ]);

  const link = linkRes.data;
  return {
    connected: Boolean(link?.connected_at && creds.refreshToken),
    hasClient: Boolean(creds.clientId && creds.clientSecret),
    calendarId: link?.calendar_id ?? null,
    calendarName: calendarNameOf(link),
    syncSchedule: link?.sync_schedule ?? false,
    connectedAt: link?.connected_at ?? null,
    dirtyAt: link?.dirty_at ?? null,
    lastSyncAt: link?.last_sync_at ?? null,
    lastError: link?.last_error ?? null,
    syncedCount: countRes.count ?? 0,
  };
}

const EXAM_LOOKBACK_DAYS = 30;
/** How long a sync holds its student's link; a sync that died frees it by itself. */
const SYNC_HOLD_MS = 5 * 60_000;

/**
 * The lock above works inside one worker only, and the five-minute job, a write's
 * own sync and "Şimdi eşitle" may each run in another: two of them reading "not
 * there yet" at once would create the same event twice. One update decides.
 */
async function holdLink(service: TypedClient, userId: string): Promise<boolean> {
  const now = Date.now();
  const { data, error } = await service
    .from('google_calendar_links')
    .update({ syncing_until: new Date(now + SYNC_HOLD_MS).toISOString() })
    .eq('user_id', userId)
    .or(`syncing_until.is.null,syncing_until.lt.${new Date(now).toISOString()}`)
    .select('user_id');
  if (error) throw new Error(`calendar link could not be held: ${error.message}`);
  return data.length > 0;
}

const releaseLink = (service: TypedClient, userId: string) =>
  service.from('google_calendar_links').update({ syncing_until: null }).eq('user_id', userId);

/** Serializes overlapping sync calls for the same user inside one worker isolate. */
const syncTailByUser = new Map<string, Promise<void>>();

async function withUserSyncLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = syncTailByUser.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  syncTailByUser.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (syncTailByUser.get(userId) === chained) {
      syncTailByUser.delete(userId);
    }
  }
}

/** Runs a full idempotent sync of exams, homework deadlines and (optional) class schedule to Google Calendar. */
export function runCalendarSync(deps: {
  service: TypedClient;
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET' | 'GOOGLE_API_BASE_URL' | 'GOOGLE_OAUTH_BASE_URL'>;
  userId: string;
  log?: Logger;
  client?: GoogleCalendarClient;
  todayOverride?: IsoDate;
}): Promise<GoogleCalendarRunResponse> {
  return withUserSyncLock(deps.userId, () => executeCalendarSync(deps));
}

async function executeCalendarSync(deps: {
  service: TypedClient;
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET' | 'GOOGLE_API_BASE_URL' | 'GOOGLE_OAUTH_BASE_URL'>;
  userId: string;
  log?: Logger;
  client?: GoogleCalendarClient;
  todayOverride?: IsoDate;
}): Promise<GoogleCalendarRunResponse> {
  const startedAt = new Date().toISOString();
  const { service, env, userId } = deps;

  const { data: link, error: linkErr } = await service
    .from('google_calendar_links')
    .select('calendar_id, calendar_name, sync_schedule, connected_at, dirty_at, last_sync_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (linkErr) {
    return {
      synced: false,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      calendarId: null,
      lastSyncAt: null,
      error: 'Takvim bağlantısı okunamadı. Biraz sonra yeniden dene.',
    };
  }
  if (!link?.connected_at) {
    return {
      synced: false,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      calendarId: null,
      lastSyncAt: link?.last_sync_at ?? null,
      error: 'Google Takvim bağlı değil. Ayarlar → Google Takvim kartından bağla.',
    };
  }

  const creds = await readCalendarCredentials(service, env, userId);
  if (!creds.clientId || !creds.clientSecret || !creds.refreshToken) {
    const message = 'Google Takvim kimlik bilgileri eksik; Ayarlar\'dan yeniden bağla.';
    await service.from('google_calendar_links').update({ last_error: message }).eq('user_id', userId);
    return {
      synced: false,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      calendarId: link.calendar_id,
      lastSyncAt: link.last_sync_at,
      error: message,
    };
  }

  const api = deps.client ?? createGoogleCalendarClient(resolveGoogleBaseUrls(env));
  let calendarId = link.calendar_id;

  if (!(await holdLink(service, userId))) {
    return {
      synced: false,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      calendarId,
      lastSyncAt: link.last_sync_at,
      error: 'Eşitleme şu an sürüyor. Birazdan biter.',
    };
  }

  try {
    const accessToken = await api.refreshAccessToken({
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      refreshToken: creds.refreshToken,
    });

    const { data: profile } = await service
      .from('profiles')
      .select('timezone')
      .eq('id', userId)
      .maybeSingle();
    const timeZone = profile?.timezone ?? 'Europe/Istanbul';
    const today = deps.todayOverride ?? localDateIn(new Date().toISOString(), timeZone);
    const examSince = addDays(today, -EXAM_LOOKBACK_DAYS);
    const scheduleUntil = addDays(today, SCHEDULE_SYNC_HORIZON_DAYS);

    const calendarName = calendarNameOf(link);
    calendarId = await api.ensureCalendar({
      accessToken,
      existingCalendarId: calendarId,
      summary: calendarName,
      timeZone,
    });
    if (calendarId !== link.calendar_id) {
      // A new, empty calendar (the old one was deleted at Google): the old one's event list
      // would make every event look already written and leave the new one empty.
      const { error: forgetError } = await service.from('google_calendar_events').delete().eq('user_id', userId);
      if (forgetError) throw new Error(forgetError.message);
      await service.from('google_calendar_links').update({ calendar_id: calendarId, calendar_name: calendarName }).eq('user_id', userId);
    }

    const [coursesRes, topicsRes, examsRes, tasksRes, scheduleRes, exceptionsRes, existingRes] = await Promise.all([
      service.from('courses').select('id, name, code').eq('user_id', userId).is('archived_at', null),
      service.from('topics').select('id, course_id').eq('user_id', userId),
      service
        .from('exams')
        .select('id, course_id, title, exam_date, start_time, duration_minutes, location, kind')
        .eq('user_id', userId)
        .gte('exam_date', examSince),
      service
        .from('tasks')
        .select('id, topic_id, title, due_date, estimated_minutes, source, status, parent_task_id')
        .eq('user_id', userId)
        .in('source', ['homework', 'ai_attachment'])
        .in('status', ['pending', 'in_progress']),
      link.sync_schedule
        ? service
            .from('class_sessions')
            .select('id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until')
            .eq('user_id', userId)
        : Promise.resolve({ data: [], error: null }),
      link.sync_schedule
        ? service
            .from('class_session_exceptions')
            .select('session_id, exception_date, cancelled')
            .eq('user_id', userId)
            .gte('exception_date', today)
            .lte('exception_date', scheduleUntil)
        : Promise.resolve({ data: [], error: null }),
      service
        .from('google_calendar_events')
        .select('tekrar_key, google_event_id, payload_hash')
        .eq('user_id', userId),
    ]);

    if (coursesRes.error) throw new Error(coursesRes.error.message);
    if (topicsRes.error) throw new Error(topicsRes.error.message);
    if (examsRes.error) throw new Error(examsRes.error.message);
    if (tasksRes.error) throw new Error(tasksRes.error.message);
    if (scheduleRes.error) throw new Error(scheduleRes.error.message);
    if (exceptionsRes.error) throw new Error(exceptionsRes.error.message);
    if (existingRes.error) throw new Error(existingRes.error.message);

    const courseLabelById = new Map(
      (coursesRes.data ?? []).map((c) => [c.id, c.code ?? c.name]),
    );
    const topicCourseById = new Map((topicsRes.data ?? []).map((t) => [t.id, t.course_id]));

    const exams: CalendarSourceExam[] = (examsRes.data ?? [])
      .filter((e) => courseLabelById.has(e.course_id))
      .map((e) => ({
        id: e.id,
        courseLabel: courseLabelById.get(e.course_id) ?? 'Ders',
        title: e.title,
        examDate: e.exam_date,
        startTime: e.start_time,
        durationMinutes: e.duration_minutes,
        location: e.location,
        kind: e.kind,
      }));

    // Skip sub-steps of a grouped homework so one homework produces one deadline event.
    const homeworks: CalendarSourceHomework[] = (tasksRes.data ?? [])
      .filter((t) => t.parent_task_id === null)
      .map((t) => {
        const courseId = topicCourseById.get(t.topic_id) ?? null;
        return {
          id: t.id,
          courseLabel: (courseId ? courseLabelById.get(courseId) : null) ?? 'Ödev',
          title: t.title,
          dueDate: t.due_date,
          estimatedMinutes: t.estimated_minutes,
          source: t.source,
        };
      });

    const scheduleBlocks: CalendarSourceScheduleBlock[] = (scheduleRes.data ?? [])
      .filter((s) => s.course_id === null || courseLabelById.has(s.course_id))
      .map((s) => ({
        id: s.id,
        courseId: s.course_id,
        courseLabel: s.course_id ? (courseLabelById.get(s.course_id) ?? null) : null,
        title: s.title,
        kind: parseScheduleKind(s.kind, s.is_lab),
        weekday: s.weekday,
        startTime: shortTime(s.start_time),
        endTime: shortTime(s.end_time),
        location: s.location,
        isLab: s.is_lab,
        attend: s.attend,
        validFrom: s.valid_from,
        validUntil: s.valid_until,
      }));

    const scheduleExceptions: ScheduleException[] = (exceptionsRes.data ?? []).map((ex) => ({
      sessionId: ex.session_id,
      exceptionDate: ex.exception_date,
      cancelled: ex.cancelled,
    }));

    const desired = await buildDesiredCalendarEvents({
      today,
      timeZone,
      exams,
      homeworks,
      syncSchedule: link.sync_schedule,
      scheduleBlocks,
      scheduleExceptions,
    });

    const existing: ExistingCalendarMapping[] = (existingRes.data ?? []).map((row) => ({
      tekrarKey: row.tekrar_key,
      googleEventId: row.google_event_id,
      payloadHash: row.payload_hash,
    }));

    // Reconnect safety: if local mappings are empty, inspect remote calendar by tekrarId to prevent duplicates.
    if (existing.length === 0 && desired.length > 0) {
      const remoteByKey = await api.listTekrarEvents(accessToken, calendarId);
      for (const [tekrarKey, googleEventId] of remoteByKey) {
        existing.push({ tekrarKey, googleEventId, payloadHash: '' });
      }
    }

    const diff = computeSyncDiff(desired, existing);
    let created = 0;
    let updated = 0;
    let deleted = 0;

    for (const item of diff.toCreate) {
      const googleEventId = await api.insertEvent(accessToken, calendarId, item.payload);
      const { error: keepError } = await service.from('google_calendar_events').upsert(
        {
          user_id: userId,
          tekrar_key: item.key,
          google_event_id: googleEventId,
          payload_hash: item.hash,
        },
        { onConflict: 'user_id,tekrar_key' },
      );
      if (keepError) {
        // Not remembered here, it would be written again next time: take it back.
        await api.deleteEvent(accessToken, calendarId, googleEventId).catch(() => undefined);
        throw new Error(keepError.message);
      }
      created += 1;
    }

    for (const entry of diff.toUpdate) {
      const res = await api.patchEvent(accessToken, calendarId, entry.googleEventId, entry.desired.payload);
      await service.from('google_calendar_events').upsert(
        {
          user_id: userId,
          tekrar_key: entry.desired.key,
          google_event_id: res.id,
          payload_hash: entry.desired.hash,
        },
        { onConflict: 'user_id,tekrar_key' },
      );
      updated += 1;
    }

    for (const gone of diff.toDelete) {
      await api.deleteEvent(accessToken, calendarId, gone.googleEventId);
      await service
        .from('google_calendar_events')
        .delete()
        .eq('user_id', userId)
        .eq('tekrar_key', gone.tekrarKey);
      deleted += 1;
    }

    const finishedAt = new Date().toISOString();
    await service
      .from('google_calendar_links')
      .update({
        calendar_id: calendarId,
        last_sync_at: finishedAt,
        last_error: null,
      })
      .eq('user_id', userId);
    // Clear dirty_at only if no newer write landed while this sync was running.
    await service
      .from('google_calendar_links')
      .update({ dirty_at: null })
      .eq('user_id', userId)
      .lte('dirty_at', startedAt);

    deps.log?.info('gcal_synced', { userId, created, updated, deleted, unchanged: diff.unchanged.length });
    return {
      synced: true,
      created,
      updated,
      deleted,
      unchanged: diff.unchanged.length,
      calendarId,
      lastSyncAt: finishedAt,
      error: null,
    };
  } catch (error) {
    // Google's refusals are written for the student; a database error is not, and stays in the log.
    const fromGoogle = error instanceof GoogleCalendarApiError;
    const message = fromGoogle ? error.message : 'Eşitleme tamamlanamadı. Biraz sonra yeniden denenecek.';
    if (fromGoogle && error.revocable) {
      await service.rpc('lose_gcal_connection', { p_user_id: userId, p_refresh_token: creds.refreshToken, p_error: message });
    } else {
      await service.from('google_calendar_links').update({ last_error: message }).eq('user_id', userId);
    }
    deps.log?.error('gcal_sync_failed', {
      userId,
      message: (error instanceof Error ? error.message : String(error)).slice(0, 900),
      lost: fromGoogle && error.revocable,
    });
    return {
      synced: false,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      calendarId,
      lastSyncAt: link.last_sync_at,
      error: message,
    };
  } finally {
    await releaseLink(service, userId);
  }
}

/**
 * Best-effort background sync after a study-side write (manage_exams, manage_schedule,
 * homework change). The DB trigger already sets `dirty_at = now()` for the 5-minute cron;
 * this also syncs right away without delaying the tool response.
 */
export function triggerCalendarSyncInBackground(deps: {
  service: TypedClient;
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET' | 'GOOGLE_API_BASE_URL' | 'GOOGLE_OAUTH_BASE_URL'>;
  userId: string;
  log?: Logger;
}): void {
  runInBackground(
    (async () => {
      const { data } = await deps.service
        .from('google_calendar_links')
        .select('connected_at')
        .eq('user_id', deps.userId)
        .maybeSingle();
      if (!data?.connected_at) return;
      await runCalendarSync(deps);
    })().catch((err) => {
      deps.log?.error('gcal_background_sync_failed', {
        userId: deps.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    }),
  );
}
