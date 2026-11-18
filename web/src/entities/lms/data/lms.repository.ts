import type { IsoDate } from '@contracts/enums.contract';
import {
  type LmsApplyResponse,
  LmsApplyResponseSchema,
  LmsCourseSchema,
  LmsFileSchema,
  type LmsProbeResponse,
  LmsProbeResponseSchema,
  LmsProposalSchema,
  type LmsStatusResponse,
  LmsStatusResponseSchema,
  type LmsSyncResponse,
  LmsSyncResponseSchema,
} from '@contracts/lms.contract';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import type { PostgrestError } from '@supabase/supabase-js';
import { z } from 'zod';
import type { LmsEvent, LmsLink, LmsMatchableCourse } from '../domain/lms';

/** Postgres' "undefined table / column" and PostgREST's "not in the schema cache": db push pending. */
const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204', '42883', 'PGRST202']);
const NEEDS_DB_PUSH = 'Okul radarı için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';
/** Reading a site and logging in can take a while on a slow school server; never as long as a model. */
const CONNECT_TIMEOUT_MS = 60_000;

const ProposalViewSchema = LmsProposalSchema.pick({ summary: true, lines: true }).partial();

const EVENT_COLUMNS =
  'id, kind, title, body, url, course_id, due_at, posted_at, status, revision, proposal, files, daily_log_id, updated_at, course:courses!lms_events_course_fk(name), daily_log:daily_logs(reverted_at)';

function toEvent(row: {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string | null;
  course_id: string | null;
  due_at: string | null;
  posted_at: string | null;
  status: string;
  revision: number;
  proposal: unknown;
  files: unknown;
  daily_log_id: string | null;
  updated_at: string;
  course: unknown;
  daily_log: unknown;
}): LmsEvent {
  const proposal = ProposalViewSchema.safeParse(row.proposal);
  const files = z.array(LmsFileSchema).safeParse(row.files);
  const course = row.course as { name: string } | null;
  const log = row.daily_log as { reverted_at: string | null } | null;
  return {
    id: row.id,
    kind: row.kind === 'assignment' || row.kind === 'event' ? row.kind : 'announcement',
    title: row.title,
    body: row.body,
    url: row.url,
    courseId: row.course_id,
    courseName: course?.name ?? null,
    dueAt: row.due_at,
    postedAt: row.posted_at,
    status: row.status === 'applied' ? 'applied' : row.status === 'dismissed' ? 'dismissed' : 'pending',
    revision: row.revision,
    summary: (proposal.success ? proposal.data.summary : null) ?? row.title,
    lines: (proposal.success ? proposal.data.lines : null) ?? [],
    files: files.success ? files.data : [],
    dailyLogId: row.daily_log_id,
    reverted: log?.reverted_at != null,
    updatedAt: row.updated_at,
  };
}

function guard(error: PostgrestError | null, operation: string): void {
  if (!error) return;
  if (MISSING.has(error.code)) throw new AppError('server', NEEDS_DB_PUSH, { cause: error });
  throw fromPostgrestError(error, operation);
}

export class LmsRepository extends BaseRepository {
  async link(): Promise<LmsLink | null> {
    const { data, error } = await this.db
      .from('lms_links')
      .select('site_url, source, site_name, login_type, lms_fullname, courses, connected_at, last_sync_at, last_sync_error, show_attendance')
      .maybeSingle();
    guard(error, 'lms.link');
    if (!data) return null;
    const courses = z.array(LmsCourseSchema).safeParse(data.courses);
    const loginType = data.login_type;
    return {
      siteUrl: data.site_url,
      source: data.source === 'calendar' ? 'calendar' : 'app',
      siteName: data.site_name,
      loginType: loginType === 'app' || loginType === 'browser' || loginType === 'embedded' ? loginType : null,
      fullname: data.lms_fullname,
      courses: courses.success ? courses.data : [],
      connectedAt: data.connected_at,
      lastSyncAt: data.last_sync_at,
      lastSyncError: data.last_sync_error,
      showAttendance: data.show_attendance,
    };
  }

  /** "Yoklamaları göster": the only thing on the connection the student writes themselves. */
  async setShowAttendance(show: boolean): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('lms_links').update({ show_attendance: show }).eq('user_id', userId);
    guard(error, 'lms.setShowAttendance');
  }

  async courses(): Promise<LmsMatchableCourse[]> {
    const { data, error } = await this.db.from('courses').select('id, name, code, lms_course_id').order('name');
    guard(error, 'lms.courses');
    return (data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      lmsCourseId: row.lms_course_id === null ? null : Number(row.lms_course_id),
    }));
  }

  async events(): Promise<LmsEvent[]> {
    const { data, error } = await this.db
      .from('lms_events')
      .select(EVENT_COLUMNS)
      .in('status', ['pending', 'applied'])
      .order('updated_at', { ascending: false })
      .limit(150);
    guard(error, 'lms.events');
    return (data ?? []).map(toEvent);
  }

  /**
   * "Yoksayılanlar": what the student dismissed whose date is still to come
   * (from `dueSince` on), and dismissed news of the last month (from `newsSince`).
   */
  async dismissedEvents(dueSince: string, newsSince: string): Promise<LmsEvent[]> {
    const { data, error } = await this.db
      .from('lms_events')
      .select(EVENT_COLUMNS)
      .eq('status', 'dismissed')
      .or(`due_at.gte."${dueSince}",and(due_at.is.null,triaged_at.gte."${newsSince}")`)
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(100);
    guard(error, 'lms.dismissedEvents');
    return (data ?? []).map(toEvent);
  }

  async setCourseLink(courseId: string, lmsCourseId: number | null): Promise<void> {
    const { error } = await this.db.rpc('set_course_lms_link', { p_course_id: courseId, p_lms_course_id: lmsCourseId ?? undefined });
    guard(error, 'lms.setCourseLink');
  }

  async dismiss(ids: readonly string[], undo = false): Promise<number> {
    const { data, error } = await this.db.rpc('dismiss_lms_events', { p_ids: [...ids], p_undo: undo });
    guard(error, 'lms.dismiss');
    return typeof data === 'number' ? data : 0;
  }

  async disconnect(forget: boolean): Promise<void> {
    const { error } = await this.db.rpc('clear_lms_credentials', { p_forget: forget });
    guard(error, 'lms.disconnect');
  }

  probe(siteUrl: string): Promise<LmsProbeResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'probe', siteUrl }, LmsProbeResponseSchema, undefined, CONNECT_TIMEOUT_MS);
  }

  login(siteUrl: string, username: string, password: string): Promise<LmsStatusResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'login', siteUrl, username, password }, LmsStatusResponseSchema, undefined, CONNECT_TIMEOUT_MS);
  }

  connect(siteUrl: string, token: string): Promise<LmsStatusResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'connect', siteUrl, token }, LmsStatusResponseSchema, undefined, CONNECT_TIMEOUT_MS);
  }

  /** Moodle's calendar export link: lms-sync reads it once, then keeps it in Vault. */
  connectCalendar(url: string): Promise<LmsStatusResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'calendar', url }, LmsStatusResponseSchema, undefined, CONNECT_TIMEOUT_MS);
  }

  refreshCourses(): Promise<LmsStatusResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'courses' }, LmsStatusResponseSchema, undefined, CONNECT_TIMEOUT_MS);
  }

  sync(today: IsoDate): Promise<LmsSyncResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'sync', today }, LmsSyncResponseSchema);
  }

  apply(today: IsoDate, eventIds: readonly string[]): Promise<LmsApplyResponse> {
    return invokeEdgeFunction('lms-sync', { action: 'apply', today, eventIds: [...eventIds] }, LmsApplyResponseSchema);
  }
}

export const lmsRepository = new LmsRepository();
