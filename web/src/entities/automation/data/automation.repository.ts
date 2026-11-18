import {
  AutomationJobKindSchema,
  AutomationJobStatusSchema,
  AutomationLogLevelSchema,
  AutomationLogSourceSchema,
  AutomationOptionsSchema,
  AutomationProgressSchema,
  BuildResultSchema,
  ExamInputSchema,
  NoteInputSchema,
  PromptInputSchema,
  PromptResultSchema,
  WorkerDefaultsSchema,
  WorkerInfoSchema,
} from '@contracts/automation.contract';
import { BaseRepository } from '@shared/api/repository';
import type { Tables } from '@shared/api/supabase';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';
import {
  type AutomationJob,
  type AutomationLog,
  type AutomationOptions,
  type AutomationOverview,
  type AutomationSettings,
  CONTENT_TYPE,
  DEFAULT_OPTIONS,
  extensionOf,
  MAX_INPUT_BYTES,
} from '../domain/automation';

export const AUTOMATION_BUCKET = 'automation';

const JOB_COLUMNS =
  'id, kind, status, source, title, course_id, topic_id, options, input, progress, result, error, worker_id, output_attachment_id, output_tex_path, output_log_path, attempts, cancel_requested, created_at, started_at, finished_at';
const LOG_COLUMNS = 'id, job_id, source, level, message, at';

type JobRow = Pick<
  Tables<'automation_jobs'>,
  | 'id'
  | 'kind'
  | 'status'
  | 'source'
  | 'title'
  | 'course_id'
  | 'topic_id'
  | 'options'
  | 'input'
  | 'progress'
  | 'result'
  | 'error'
  | 'worker_id'
  | 'output_attachment_id'
  | 'output_tex_path'
  | 'output_log_path'
  | 'attempts'
  | 'cancel_requested'
  | 'created_at'
  | 'started_at'
  | 'finished_at'
>;

/** A jsonb column read as its schema says, or null — a row from an older worker must not break the page. */
function parsed<T>(schema: z.ZodType<T>, value: unknown): T | null {
  if (value === null || value === undefined) return null;
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
}

function options(value: unknown): AutomationOptions {
  return parsed(AutomationOptionsSchema, value ?? {}) ?? DEFAULT_OPTIONS;
}

export function toJob(row: JobRow): AutomationJob | null {
  const kind = AutomationJobKindSchema.safeParse(row.kind);
  const status = AutomationJobStatusSchema.safeParse(row.status);
  if (!kind.success || !status.success) return null;
  const base = {
    id: row.id,
    status: status.data,
    source: row.source === 'folder' ? ('folder' as const) : ('web' as const),
    title: row.title,
    courseId: row.course_id,
    topicId: row.topic_id,
    options: options(row.options),
    progress: parsed(AutomationProgressSchema, row.progress),
    error: row.error,
    workerId: row.worker_id,
    outputAttachmentId: row.output_attachment_id,
    outputTexPath: row.output_tex_path,
    outputLogPath: row.output_log_path,
    attempts: row.attempts,
    cancelRequested: row.cancel_requested,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
  switch (kind.data) {
    case 'note':
      return { ...base, kind: 'note', input: parsed(NoteInputSchema, row.input), result: parsed(BuildResultSchema, row.result) };
    case 'exam':
      return { ...base, kind: 'exam', input: parsed(ExamInputSchema, row.input), result: parsed(BuildResultSchema, row.result) };
    case 'prompt':
      return { ...base, kind: 'prompt', input: parsed(PromptInputSchema, row.input), result: parsed(PromptResultSchema, row.result) };
  }
}

const LogRowSchema = z.object({
  id: z.number(),
  job_id: z.string().nullable(),
  source: AutomationLogSourceSchema.catch('sync'),
  level: AutomationLogLevelSchema.catch('info'),
  message: z.string(),
  at: z.string(),
});

const OverviewSchema = z.object({
  workers: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        host: z.string().nullable(),
        info: WorkerInfoSchema.catch(WorkerInfoSchema.parse({})),
        createdAt: z.string(),
        lastSeenAt: z.string().nullable(),
        secondsAgo: z.number().nullable(),
        stopped: z.boolean().catch(false).default(false),
      }),
    )
    .catch([]),
  defaults: WorkerDefaultsSchema.catch(WorkerDefaultsSchema.parse({})),
  queued: z.number().catch(0),
  running: z.number().catch(0),
});

const IssuedSchema = z.object({ id: z.string(), token: z.string().regex(/^[0-9a-f]{64}$/) });

/** One source of an exam, as queue_automation_exam takes it. */
export type ExamSourceInput =
  { type: 'job'; id: string } | { type: 'attachment'; id: string; pages: string } | { type: 'upload'; path: string; name: string; pages: string };

export type NoteSourceInput = { type: 'upload'; path: string; name: string } | { type: 'attachment'; id: string };

export interface QueuePlace {
  title?: string | null;
  courseId: string | null;
  topicId: string | null;
  options: AutomationOptions;
}

class AutomationRepository extends BaseRepository {
  async overview(): Promise<AutomationOverview> {
    const data = await this.execute('automation.overview', this.db.rpc('automation_overview'));
    return OverviewSchema.parse(data ?? {});
  }

  /** The newest jobs first; enough for a term of notes. */
  async jobs(limit = 200): Promise<AutomationJob[]> {
    const rows = await this.execute(
      'automation.jobs',
      this.db.from('automation_jobs').select(JOB_COLUMNS).order('created_at', { ascending: false }).limit(limit),
    );
    return rows.flatMap((row) => toJob(row) ?? []);
  }

  /**
   * Log lines in order. `after`: only lines newer than that id (the console's
   * live tail); `before`: the page of lines older than that id; neither: the
   * latest page.
   */
  async logs(filter: { jobId?: string | null; after?: number; before?: number; limit?: number } = {}): Promise<AutomationLog[]> {
    const limit = Math.min(filter.limit ?? 400, 1000);
    let query = this.db.from('automation_logs').select(LOG_COLUMNS);
    if (filter.jobId) query = query.eq('job_id', filter.jobId);
    if (filter.after !== undefined) query = query.gt('id', filter.after);
    if (filter.before !== undefined) query = query.lt('id', filter.before);
    const ascending = filter.after !== undefined;
    const rows = await this.execute('automation.logs', query.order('id', { ascending }).limit(limit));
    const lines = rows.flatMap((row) => {
      const line = LogRowSchema.safeParse(row);
      return line.success
        ? [
            {
              id: line.data.id,
              jobId: line.data.job_id,
              source: line.data.source,
              level: line.data.level,
              message: line.data.message,
              at: line.data.at,
            },
          ]
        : [];
    });
    return ascending ? lines : lines.reverse();
  }

  async settings(): Promise<AutomationSettings> {
    // Every column, so a database without a newer one (exam_enabled before its push) still answers.
    const row = await this.execute('automation.settings', this.db.from('automation_settings').select('*').maybeSingle());
    return {
      examPrompt: row?.exam_prompt ?? null,
      noteOptions: options(row?.note_options),
      examOptions: options(row?.exam_options),
      examEnabled: row?.exam_enabled ?? true,
    };
  }

  async saveSettings(changes: Partial<AutomationSettings>): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'automation.saveSettings',
      this.db.from('automation_settings').upsert(
        {
          user_id: userId,
          ...(changes.examPrompt !== undefined ? { exam_prompt: changes.examPrompt } : {}),
          ...(changes.noteOptions ? { note_options: changes.noteOptions } : {}),
          ...(changes.examOptions ? { exam_options: changes.examOptions } : {}),
          ...(changes.examEnabled !== undefined ? { exam_enabled: changes.examEnabled } : {}),
        },
        { onConflict: 'user_id' },
      ),
    );
  }

  /** A new worker's token; shown once, only its hash is kept. */
  async issueWorker(label: string): Promise<{ id: string; token: string }> {
    const data = await this.execute('automation.issueWorker', this.db.rpc('issue_automation_worker', { p_label: label }));
    return IssuedSchema.parse(data);
  }

  async revokeWorker(id: string): Promise<void> {
    await this.execute('automation.revokeWorker', this.db.rpc('revoke_automation_worker', { p_id: id }));
  }

  /** Uploads a file for a job into the student's automation folder; answers its path. */
  async uploadInput(file: File): Promise<string> {
    const ext = extensionOf(file.name);
    if (!ext) throw new AppError('validation', 'Yalnızca PDF, LaTeX (.tex), .txt ve .md dosyaları kullanılabilir.');
    if (file.size > MAX_INPUT_BYTES) throw new AppError('validation', `${file.name} 50 MB sınırını aşıyor.`);
    const userId = await this.requireUserId();
    const path = `${userId}/inputs/${crypto.randomUUID()}.${ext}`;
    const { error } = await this.db.storage.from(AUTOMATION_BUCKET).upload(path, file, { contentType: CONTENT_TYPE[ext], upsert: false });
    if (error) {
      if (/row-level security|unauthorized|403/i.test(error.message)) {
        throw new AppError('validation', 'Otomasyon alanın (500 MB) dolu görünüyor; eski işleri silerek yer açabilirsin.', { cause: error });
      }
      if (/exceeded|maximum size|too large|payload/i.test(error.message)) {
        throw new AppError('validation', `${file.name} 50 MB sınırını aşıyor.`, { cause: error });
      }
      if (/network|fetch|timed? ?out/i.test(error.message)) throw new AppError('network', 'Bağlantı yok gibi görünüyor.', { cause: error });
      throw new AppError('server', `${file.name} yüklenemedi.`, { cause: error });
    }
    return path;
  }

  /** Removes uploads a job never took (a failed queue call). */
  async discardInputs(paths: readonly string[]): Promise<void> {
    if (paths.length > 0) await this.db.storage.from(AUTOMATION_BUCKET).remove([...paths]);
  }

  async queueNote(input: NoteSourceInput, place: QueuePlace): Promise<string> {
    const id = await this.execute(
      'automation.queueNote',
      this.db.rpc('queue_automation_note', {
        p_input: input,
        p_title: place.title ?? undefined,
        p_course_id: place.courseId ?? undefined,
        p_topic_id: place.topicId ?? undefined,
        p_options: place.options,
      }),
    );
    return z.string().parse(id);
  }

  async queueExam(sources: readonly ExamSourceInput[], extra: string, place: QueuePlace): Promise<string> {
    const id = await this.execute(
      'automation.queueExam',
      this.db.rpc('queue_automation_exam', {
        p_sources: [...sources],
        p_extra: extra,
        p_title: place.title ?? undefined,
        p_course_id: place.courseId ?? undefined,
        p_topic_id: place.topicId ?? undefined,
        p_options: place.options,
      }),
    );
    return z.string().parse(id);
  }

  async queuePrompt(current: string, request: string): Promise<string> {
    const id = await this.execute('automation.queuePrompt', this.db.rpc('queue_automation_prompt', { p_current: current, p_request: request }));
    return z.string().parse(id);
  }

  /** 'canceled' at once for a queued job; 'running' when a running one was asked to stop. */
  async cancel(id: string): Promise<string> {
    const status = await this.execute('automation.cancel', this.db.rpc('cancel_automation_job', { p_id: id }));
    return z.string().parse(status);
  }

  async retry(id: string): Promise<void> {
    await this.execute('automation.retry', this.db.rpc('retry_automation_job', { p_id: id }));
  }

  /** Deletes jobs (not running ones); their files go through storage_trash, the library's PDFs stay. */
  async remove(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.execute(
      'automation.remove',
      this.db
        .from('automation_jobs')
        .delete()
        .in('id', [...ids])
        .select('id'),
    );
    return rows.length;
  }

  /** A short-lived link to a job's .tex or build log; `downloadAs` makes the browser save it. */
  async signedUrl(path: string, downloadAs?: string): Promise<string> {
    const { data, error } = await this.db.storage
      .from(AUTOMATION_BUCKET)
      .createSignedUrl(path, 600, downloadAs ? { download: downloadAs } : undefined);
    if (error || !data?.signedUrl) throw new AppError('not_found', 'Dosya bulunamadı (silinmiş olabilir).', { cause: error });
    return data.signedUrl;
  }

  /** A job's .tex or log as text, to read on the page. */
  async text(path: string): Promise<string> {
    const { data, error } = await this.db.storage.from(AUTOMATION_BUCKET).download(path);
    if (error || !data) throw new AppError('not_found', 'Dosya bulunamadı (silinmiş olabilir).', { cause: error });
    return data.text();
  }
}

export const automationRepository = new AutomationRepository();
