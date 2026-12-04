// Okul radarı's rows: the connection (lms_links), the key or the calendar
// link (Vault, through the service-role RPCs), what the radar has seen (lms_events) and the teacher's
// files kept in the library (attachments, origin 'lms'). Every query here is
// made with the service role and filtered by the student's id.
import { z } from 'zod';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { type LmsCourse, LmsCourseSchema, type LmsFile, type LmsLoginType, type LmsProposal } from '../_shared/contracts/lms.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import { sha256Hex } from '../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES } from '../_shared/files/quota.ts';
import type { Json } from '../_shared/database.types.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { IncomingItem, KnownEvent } from './collect.ts';

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

const CredentialsSchema = z.object({
  site_url: z.string().nullable(),
  token: z.string().nullable(),
  private_token: z.string().nullable(),
  calendar_url: z.string().nullable().optional(),
});

/** What the radar reads with: the Moodle app's key, or the calendar export link. */
export type Credentials = { source: 'app'; siteUrl: string; token: string } | { source: 'calendar'; siteUrl: string; calendarUrl: string };

export interface LinkRow {
  site_url: string;
  source: string;
  site_name: string | null;
  login_type: string | null;
  lms_user_id: number | null;
  lms_fullname: string | null;
  courses: Json;
  connected_at: string | null;
  last_sync_at: string | null;
  last_sync_error: string | null;
  /** Attendance sessions reach the radar only when the student turned them on. */
  show_attendance: boolean;
}

const EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export class LmsStore {
  constructor(
    private readonly service: TypedClient,
    private readonly userId: string,
  ) {}

  async credentials(): Promise<Credentials | null> {
    const { data, error } = await this.service.rpc('read_lms_credentials', { p_user_id: this.userId });
    if (error) throw dbError('read LMS credentials', error);
    const stored = CredentialsSchema.parse(data);
    if (!stored.site_url) return null;
    if (stored.calendar_url) return { source: 'calendar', siteUrl: stored.site_url, calendarUrl: stored.calendar_url };
    return stored.token ? { source: 'app', siteUrl: stored.site_url, token: stored.token } : null;
  }

  /** A calendar link lms-sync has read once: into Vault, the connection marked as the calendar's. */
  async saveCalendar(input: { siteUrl: string; calendarUrl: string; lmsUserId: number | null; siteName: string | null }): Promise<void> {
    const { error } = await this.service.rpc('set_lms_calendar', {
      p_user_id: this.userId,
      p_site_url: input.siteUrl,
      p_calendar_url: input.calendarUrl,
      p_lms_user_id: input.lmsUserId ?? undefined,
      p_site_name: input.siteName ?? undefined,
    });
    if (error) throw dbError('save LMS calendar link', error);
  }

  async saveCredentials(input: {
    siteUrl: string;
    token: string;
    privateToken: string | null;
    siteName: string | null;
    loginType: LmsLoginType;
    lmsUserId: number;
    fullname: string | null;
  }): Promise<void> {
    const { error } = await this.service.rpc('set_lms_credentials', {
      p_user_id: this.userId,
      p_site_url: input.siteUrl,
      p_token: input.token,
      p_private_token: input.privateToken ?? undefined,
      p_site_name: input.siteName ?? undefined,
      p_login_type: input.loginType,
      p_lms_user_id: input.lmsUserId,
      p_fullname: input.fullname ?? undefined,
    });
    if (error) throw dbError('save LMS credentials', error);
  }

  async link(): Promise<LinkRow | null> {
    const { data, error } = await this.service
      .from('lms_links')
      .select('site_url, source, site_name, login_type, lms_user_id, lms_fullname, courses, connected_at, last_sync_at, last_sync_error, show_attendance')
      .eq('user_id', this.userId)
      .maybeSingle();
    if (error) throw dbError('load LMS link', error);
    return data;
  }

  async saveCourses(courses: readonly LmsCourse[]): Promise<void> {
    const { error } = await this.service
      .from('lms_links')
      .update({ courses: courses as unknown as Json })
      .eq('user_id', this.userId);
    if (error) throw dbError('save LMS courses', error);
  }

  async markSync(result: { found: number | null; error: string | null; disconnect?: boolean }): Promise<void> {
    const { error } = await this.service
      .from('lms_links')
      .update({
        last_sync_at: new Date().toISOString(),
        last_sync_found: result.found,
        last_sync_error: result.error ? result.error.slice(0, 300) : null,
        ...(result.disconnect ? { connected_at: null } : {}),
      })
      .eq('user_id', this.userId);
    if (error) console.warn(JSON.stringify({ event: 'lms_mark_sync_failed', message: error.message }));
  }

  /** The matched courses: Moodle id → Tekrar course. */
  async matchedCourses(): Promise<{ id: string; name: string; lmsCourseId: number; termStartDate: IsoDate | null }[]> {
    const { data, error } = await this.service
      .from('courses')
      .select('id, name, lms_course_id, term_start_date')
      .eq('user_id', this.userId)
      .is('archived_at', null)
      .not('lms_course_id', 'is', null)
      .order('name');
    if (error) throw dbError('load matched courses', error);
    return data.map((row) => ({ id: row.id, name: row.name, lmsCourseId: Number(row.lms_course_id), termStartDate: row.term_start_date }));
  }

  async known(externalIds: readonly string[]): Promise<Map<string, KnownEvent>> {
    const known = new Map<string, KnownEvent>();
    for (let start = 0; start < externalIds.length; start += 200) {
      const slice = externalIds.slice(start, start + 200);
      const { data, error } = await this.service
        .from('lms_events')
        .select('id, external_id, updated_at_lms, status, revision, applied_task_ids, attachment_ids, daily_log:daily_logs(reverted_at)')
        .eq('user_id', this.userId)
        .in('external_id', slice);
      if (error) throw dbError('load known LMS events', error);
      for (const row of data) {
        const log = row.daily_log as { reverted_at: string | null } | null;
        known.set(row.external_id, {
          id: row.id,
          updatedAtLms: row.updated_at_lms,
          status: row.status as KnownEvent['status'],
          revision: row.revision,
          appliedTaskIds: row.applied_task_ids,
          reverted: log?.reverted_at != null,
          attachmentIds: row.attachment_ids,
        });
      }
    }
    return known;
  }

  /** A new update, or a changed one back in the inbox with its new reading. */
  async saveEvent(item: IncomingItem, proposal: LmsProposal, files: LmsFile[], known: KnownEvent | null): Promise<void> {
    const attachmentIds = files.map((file) => file.attachmentId).filter((id): id is string => id !== null).slice(0, 5);
    const row = {
      user_id: this.userId,
      course_id: item.courseId,
      lms_course_id: item.lmsCourseId,
      kind: item.kind,
      external_id: item.externalId,
      title: item.title,
      body: item.body.slice(0, 6000),
      url: item.url,
      due_at: item.dueAt,
      posted_at: item.postedAt,
      updated_at_lms: item.updatedAt,
      status: 'pending',
      proposal: proposal as unknown as Json,
      files: files as unknown as Json,
      attachment_ids: attachmentIds,
      triaged_at: null,
    };
    if (known) {
      const { error } = await this.service
        .from('lms_events')
        .update({ ...row, revision: known.revision + 1 })
        .eq('id', known.id)
        .eq('user_id', this.userId);
      if (error) throw dbError('update LMS event', error);
      return;
    }
    const { error } = await this.service.from('lms_events').upsert(row, { onConflict: 'user_id,external_id', ignoreDuplicates: true });
    if (error) throw dbError('save LMS event', error);
  }

  async bytesUsed(): Promise<number> {
    const { data, error } = await this.service.rpc('attachment_bytes_used', { p_user: this.userId });
    if (error) return 0;
    return typeof data === 'number' ? data : 0;
  }

  /**
   * A teacher's file in the library under its course: once — the same bytes
   * already there (downloaded before, or uploaded by the student) are reused.
   */
  async keepFile(input: { bytes: Uint8Array; mimeType: string; filename: string; courseId: string; sha256?: string }): Promise<string | null> {
    const sha = input.sha256 ?? (await sha256Hex(input.bytes));
    const { data: same } = await this.service
      .from('attachments')
      .select('id')
      .eq('user_id', this.userId)
      .eq('content_sha256', sha)
      .limit(1)
      .maybeSingle();
    if (same) return same.id;

    const extension = EXTENSION[input.mimeType];
    if (!extension) return null;
    if ((await this.bytesUsed()) + input.bytes.byteLength > ATTACHMENT_QUOTA_BYTES) return null;
    const id = crypto.randomUUID();
    const path = `${this.userId}/${id}.${extension}`;
    const { error: uploadError } = await this.service.storage
      .from('attachments')
      .upload(path, input.bytes, { contentType: input.mimeType, upsert: false });
    if (uploadError) {
      console.warn(JSON.stringify({ event: 'lms_file_upload_failed', message: uploadError.message }));
      return null;
    }
    const title = input.filename.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 200) || 'Okul dosyası';
    const { error } = await this.service.from('attachments').insert({
      id,
      user_id: this.userId,
      course_id: input.courseId,
      kind: 'file',
      title,
      storage_path: path,
      mime_type: input.mimeType,
      size_bytes: input.bytes.byteLength,
      category: 'auto',
      origin: 'lms',
      content_sha256: sha,
    });
    if (error) {
      await this.service.storage.from('attachments').remove([path]);
      console.warn(JSON.stringify({ event: 'lms_file_row_failed', message: error.message }));
      return null;
    }
    return id;
  }

  /** The updates ticked for applying: pending ones, or applied ones whose check-in was undone. */
  async forApply(ids: readonly string[]) {
    const { data, error } = await this.service
      .from('lms_events')
      .select('id, title, status, proposal, attachment_ids, course:courses!lms_events_course_fk(name), daily_log:daily_logs(reverted_at)')
      .eq('user_id', this.userId)
      .in('id', [...ids]);
    if (error) throw dbError('load LMS events to apply', error);
    return data
      .filter((row) => {
        const log = row.daily_log as { reverted_at: string | null } | null;
        return row.status === 'pending' || (row.status === 'applied' && log?.reverted_at != null);
      })
      .map((row) => ({
        id: row.id,
        title: row.title,
        courseName: (row.course as { name: string } | null)?.name ?? null,
        proposal: row.proposal,
        attachmentIds: row.attachment_ids,
      }));
  }

  async fileNames(ids: readonly string[]): Promise<{ id: string; filename: string }[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.service
      .from('attachments')
      .select('id, title')
      .eq('user_id', this.userId)
      .in('id', [...ids]);
    if (error) throw dbError('load school files', error);
    return data.map((row) => ({ id: row.id, filename: row.title }));
  }

  async markApplied(eventId: string, dailyLogId: string, taskIds: readonly string[]): Promise<void> {
    const { error } = await this.service
      .from('lms_events')
      .update({ status: 'applied', daily_log_id: dailyLogId, applied_task_ids: [...taskIds], triaged_at: new Date().toISOString() })
      .eq('id', eventId)
      .eq('user_id', this.userId);
    if (error) throw dbError('mark LMS event applied', error);
  }
}

/** lms_links.courses, read back. */
export function storedCourses(value: Json): LmsCourse[] {
  const parsed = z.array(LmsCourseSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}
