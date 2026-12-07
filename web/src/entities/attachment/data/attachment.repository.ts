import { ApiErrorResponseSchema } from '@contracts/http.contract';
import type { IsoDate } from '@contracts/enums.contract';
import {
  type FileIndexResponse,
  FileIndexResponseSchema,
  type FileScanResponse,
  FileScanResponseSchema,
  FileTextStatusSchema,
} from '@contracts/files.contract';
import { BaseRepository } from '@shared/api/repository';
import { type Database, invokeEdgeFunction } from '@shared/api/supabase';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import { z } from 'zod';
import {
  ATTACHMENT_BUCKET,
  ATTACHMENT_QUOTA_LABEL,
  storagePathFor,
  type Attachment,
  type AttachmentRelation,
  type NewAttachment,
} from '../domain/attachment';
import { type AttachmentCategory, isCategory } from '../domain/category';
import type { FileOrigin, LibraryFile, LibraryPlaces } from '../domain/library';
import { ensurePdfPreviews } from '../lib/pdfPreviews';

type MaterialRow = Database['public']['Functions']['task_materials']['Returns'][number];

const RELATIONS: readonly AttachmentRelation[] = ['task', 'group', 'source', 'topic'];

/** The generated row type cannot say which columns a function leaves null. */
function toAttachment(row: MaterialRow): Attachment {
  const nullable = <T>(value: T | null | undefined): T | null => value ?? null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: nullable(row.url),
    bucket: nullable(row.bucket),
    storagePath: nullable(row.storage_path),
    mimeType: nullable(row.mime_type),
    sizeBytes: nullable(row.size_bytes),
    createdAt: row.created_at,
    relation: RELATIONS.includes(row.relation as AttachmentRelation) ? (row.relation as AttachmentRelation) : 'topic',
    taskId: nullable(row.task_id),
    taskTitle: nullable(row.task_title),
    editable: row.editable,
    isPending: false,
    category: isCategory(row.category) ? row.category : null,
    noHandwriting: row.no_handwriting ?? false,
    starredAt: nullable(row.starred_at),
  };
}

type LibraryRow = Database['public']['Functions']['file_library']['Returns'][number];
const ORIGINS: readonly FileOrigin[] = ['upload', 'checkin', 'assistant_file', 'assistant_doc', 'automation', 'lms', 'mcp'];

function toLibraryFile(row: LibraryRow): LibraryFile {
  const nullable = <T>(value: T | null | undefined): T | null => value ?? null;
  const status = FileTextStatusSchema.safeParse(row.text_status);
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: nullable(row.url),
    storagePath: nullable(row.storage_path),
    mimeType: nullable(row.mime_type),
    sizeBytes: nullable(row.size_bytes),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    category: isCategory(row.category) ? row.category : 'other',
    noHandwriting: row.no_handwriting,
    starredAt: nullable(row.starred_at),
    origin: ORIGINS.includes(row.origin as FileOrigin) ? (row.origin as FileOrigin) : 'upload',
    pageCount: nullable(row.page_count),
    courseId: nullable(row.course_id),
    courseName: nullable(row.course_name),
    courseColor: nullable(row.course_color),
    topicId: nullable(row.topic_id),
    topicTitle: nullable(row.topic_title),
    topicWeek: nullable(row.topic_week),
    taskId: nullable(row.task_id),
    taskTitle: nullable(row.task_title),
    contentSha256: nullable(row.content_sha256),
    textStatus: status.success ? status.data : 'none',
    projectId: nullable(row.project_id),
    projectTitle: nullable(row.project_title),
    projectColor: nullable(row.project_color),
    projectPageId: nullable(row.project_page_id),
    projectPageTitle: nullable(row.project_page_title),
  };
}

/** What can change about a file of the library, all at once or one thing at a time. */
export interface FileChanges {
  title?: string;
  /** A link's address (a stored file has none). */
  url?: string;
  category?: AttachmentCategory;
  noHandwriting?: boolean;
  starred?: boolean;
  /** Moved: to a topic, to a course as a whole (topicId null), to a MAS project (or one of its pages), or to nothing. */
  place?: { topicId: string | null; courseId: string | null; projectId?: string | null; projectPageId?: string | null };
}

export interface FileSearchHit {
  id: string;
  /** Every word was in its name or place. */
  inTitle: boolean;
  /** The line of its text a word was found on. */
  snippet: string | null;
}

export interface KeptFileText {
  method: 'text' | 'ocr';
  body: string;
  pages: number | null;
  pagesRead: number | null;
  model: string | null;
}

/** Lightweight attachment preview entry (e.g. Feynman review photos, 4.2). */
export interface AttachmentThumb {
  id: string;
  title: string;
  storagePath: string;
  mimeType: string;
  signedUrl: string | null;
}

/** A scan may take a while: a long handwritten PDF is read in parts. */
const SCAN_TIMEOUT_MS = 150_000;
const ScanResultSchema = z.union([FileScanResponseSchema, ApiErrorResponseSchema]);

function changesRow(changes: FileChanges) {
  return {
    ...(changes.title !== undefined ? { title: changes.title } : {}),
    ...(changes.url !== undefined ? { url: changes.url } : {}),
    ...(changes.category !== undefined ? { category: changes.category } : {}),
    ...(changes.noHandwriting !== undefined ? { no_handwriting: changes.noHandwriting } : {}),
    ...(changes.starred !== undefined ? { starred_at: changes.starred ? new Date().toISOString() : null } : {}),
    ...(changes.place !== undefined
      ? changes.place.projectId || changes.place.projectPageId
        ? {
            topic_id: null,
            course_id: null,
            task_id: null,
            mas_project_id: changes.place.projectId ?? null,
            mas_page_id: changes.place.projectPageId ?? null,
          }
        : {
            topic_id: changes.place.topicId,
            course_id: changes.place.topicId ? null : changes.place.courseId,
            task_id: null,
            // Left out on a database without project folders: nothing to clear there.
            ...(projectFoldersReady !== false ? { mas_project_id: null, mas_page_id: null } : {}),
          }
      : {}),
  };
}

/** False on a database without MAS project folders (the workshop's db push pending). */
let projectFoldersReady: boolean | null = null;

const SIGNED_URL_SECONDS = 60 * 60;
/** Postgres' "undefined column": a database from before attachments.note (20261019000400). */
const UNDEFINED_COLUMN = '42703';
export const FILE_NOTE_MAX = 4000;

/** The student's note on a file; `ready` is false while the database does not keep notes yet. */
export interface FileNote {
  note: string | null;
  ready: boolean;
}

export class AttachmentRepository extends BaseRepository {
  /** A task's own material first, then its group's, its source file and its topic's. */
  async listForTask(taskId: string): Promise<Attachment[]> {
    const rows = await this.execute('attachments.listForTask', this.db.rpc('task_materials', { p_task_id: taskId }));
    return rows.map(toAttachment);
  }

  async listForTopic(topicId: string): Promise<Attachment[]> {
    const rows = await this.execute('attachments.listForTopic', this.db.rpc('topic_materials', { p_topic_id: topicId }));
    return rows.map(toAttachment);
  }

  /** The files kept on one mistake-book entry, oldest first: the problem, then what explained it. */
  async listForMistake(mistakeId: string): Promise<Attachment[]> {
    const rows = await this.execute(
      'attachments.listForMistake',
      this.db
        .from('attachments')
        .select('id, kind, title, url, storage_path, mime_type, size_bytes, created_at, task_id, category, no_handwriting, starred_at')
        .eq('mistake_id', mistakeId)
        .order('created_at', { ascending: true })
        .limit(50),
    );
    return rows.map(
      (row): Attachment => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        url: row.url,
        bucket: row.kind === 'file' ? ATTACHMENT_BUCKET : null,
        storagePath: row.storage_path,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        createdAt: row.created_at,
        relation: 'topic',
        taskId: row.task_id,
        taskTitle: null,
        editable: true,
        isPending: false,
        category: isCategory(row.category) ? row.category : null,
        noHandwriting: row.no_handwriting,
        starredAt: row.starred_at,
      }),
    );
  }

  /** Short-lived previews for a specific list of attachment IDs (e.g. Feynman page photos). */
  async listPreviewsByIds(ids: readonly string[]): Promise<AttachmentThumb[]> {
    const clean = [...new Set(ids.filter(Boolean))];
    if (clean.length === 0) return [];
    const rows = await this.execute(
      'attachments.listPreviewsByIds',
      this.db
        .from('attachments')
        .select('id, title, storage_path, mime_type')
        .in('id', clean),
    );
    const paths = rows.flatMap((r) => (r.storage_path ? [r.storage_path] : []));
    const urls = paths.length > 0 ? await this.signedUrls(ATTACHMENT_BUCKET, paths).catch(() => ({} as Record<string, string>)) : {};
    const byId = new Map(
      rows
        .filter((r) => Boolean(r.storage_path))
        .map((r) => [
          r.id,
          {
            id: r.id,
            title: r.title,
            storagePath: r.storage_path as string,
            mimeType: r.mime_type ?? 'application/octet-stream',
            signedUrl: urls[r.storage_path as string] ?? null,
          } satisfies AttachmentThumb,
        ]),
    );
    return clean.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
  }

  /**
   * Adds one attachment; safe to repeat. A retry after a dropped connection
   * finds the file already uploaded and the row already there, and stops
   * there — the id was chosen in the browser.
   */
  async add(attachment: NewAttachment): Promise<void> {
    const userId = await this.requireUserId();
    const base = {
      id: attachment.id,
      user_id: userId,
      topic_id: attachment.topicId,
      task_id: attachment.taskId,
      title: attachment.title,
      ...(attachment.topicId === null && attachment.courseId ? { course_id: attachment.courseId } : {}),
      ...(attachment.mistakeId ? { mistake_id: attachment.mistakeId } : {}),
      ...(attachment.projectId ? { mas_project_id: attachment.projectId } : {}),
      ...(attachment.projectPageId ? { mas_page_id: attachment.projectPageId } : {}),
      ...(attachment.category ? { category: attachment.category } : {}),
      ...(attachment.noHandwriting ? { no_handwriting: true } : {}),
    };

    if (attachment.kind === 'link') {
      await this.execute(
        'attachments.addLink',
        this.db
          .from('attachments')
          .upsert({ ...base, kind: 'link', url: attachment.url }, { onConflict: 'id', ignoreDuplicates: true }),
      );
      return;
    }

    if (!attachment.file || !attachment.mimeType) {
      throw new AppError('validation', 'Eklenecek dosya bulunamadı.');
    }
    const storagePath = storagePathFor(userId, attachment.id, attachment.mimeType);
    const { error: uploadError } = await this.db.storage
      .from(ATTACHMENT_BUCKET)
      .upload(storagePath, attachment.file, { contentType: attachment.mimeType, upsert: false });
    if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) {
      throw uploadErrorOf(uploadError);
    }

    await this.execute(
      'attachments.addFile',
      this.db.from('attachments').upsert(
        {
          ...base,
          kind: 'file',
          storage_path: storagePath,
          mime_type: attachment.mimeType,
          // Storage's own measurement replaces this on the server.
          size_bytes: Math.max(1, attachment.file.size),
        },
        { onConflict: 'id', ignoreDuplicates: true },
      ),
    );
    // Its text layer is read for search and page previews are cached in the background; failures only mean later.
    if (attachment.mimeType === 'application/pdf') {
      void this.index([attachment.id]).catch(() => undefined);
      void ensurePdfPreviews({ db: this.db, userId, attachmentId: attachment.id, source: attachment.file });
    }
  }

  /** Best-effort client-side JPEG previews (<= 30 pages, <= 1600 px) for vector PDFs viewed on FileDetailPage (§3.6). */
  async ensurePreviews(attachmentId: string, storagePath: string): Promise<void> {
    const userId = await this.requireUserId();
    await ensurePdfPreviews({ db: this.db, userId, attachmentId, source: { storagePath } });
  }

  async rename(attachmentId: string, title: string, url: string | null): Promise<void> {
    await this.execute(
      'attachments.rename',
      this.db
        .from('attachments')
        .update(url === null ? { title } : { title, url })
        .eq('id', attachmentId)
        .select('id')
        .single(),
    );
  }

  // --- The library ------------------------------------------------------------

  /** Every file of the student, newest first, with where it sits. */
  async library(): Promise<LibraryFile[]> {
    const rows = await this.execute('attachments.library', this.db.rpc('file_library'));
    return rows.map(toLibraryFile);
  }

  /** Courses, topics and the exams ahead with their topics: the library's places. */
  async places(today: IsoDate): Promise<LibraryPlaces> {
    const [courses, topics, exams, projects, pages] = await Promise.all([
      this.execute('library.courses', this.db.from('courses').select('id, name, code, color_hex').order('name')),
      this.execute('library.topics', this.db.from('topics').select('id, course_id, title, week_number, position').limit(2000)),
      this.execute(
        'library.exams',
        this.db.from('exams').select('id, course_id, title, exam_date, exam_topics(topic_id)').gte('exam_date', today).order('exam_date').limit(40),
      ),
      // MAS projects and their pages: a database without them has no project folders.
      this.db.from('mas_projects').select('id, title, color, status').order('created_at').limit(200),
      this.db.from('mas_project_pages').select('id, project_id, title, position').order('position').limit(2000),
    ]);
    projectFoldersReady = !pages.error;
    const STATUSES = ['active', 'paused', 'completed'] as const;
    return {
      courses: courses.map((row) => ({ id: row.id, name: row.name, code: row.code, color: row.color_hex })),
      topics: topics.map((row) => ({ id: row.id, courseId: row.course_id, title: row.title, week: row.week_number, position: row.position })),
      exams: exams.map((row) => ({
        id: row.id,
        courseId: row.course_id,
        title: row.title,
        date: row.exam_date as IsoDate,
        topicIds: row.exam_topics.map((link) => link.topic_id),
      })),
      projects: (projects.data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        color: row.color,
        status: STATUSES.find((status) => status === row.status) ?? 'active',
      })),
      projectPages: (pages.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, title: row.title, position: row.position })),
    };
  }

  /** Every word of the query in a file's name, place or text (its text layer, or its scan). */
  async search(query: string): Promise<FileSearchHit[]> {
    const rows = await this.execute('attachments.search', this.db.rpc('search_files', { p_query: query }));
    return rows.map((row) => ({ id: row.attachment_id, inTitle: row.in_title, snippet: row.snippet ?? null }));
  }

  async update(ids: readonly string[], changes: FileChanges): Promise<void> {
    if (ids.length === 0) return;
    await this.execute('attachments.update', this.db.from('attachments').update(changesRow(changes)).in('id', [...ids]).select('id'));
  }

  async note(id: string): Promise<FileNote> {
    const { data, error } = await this.db.from('attachments').select('note').eq('id', id).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return { note: null, ready: false };
    if (error) throw fromPostgrestError(error, 'attachments.note');
    return { note: data?.note ?? null, ready: true };
  }

  /** An empty note is no note. */
  async setNote(id: string, note: string): Promise<void> {
    const clean = note.trim().slice(0, FILE_NOTE_MAX);
    await this.execute(
      'attachments.setNote',
      this.db.from('attachments').update({ note: clean || null }).eq('id', id).select('id').single(),
    );
  }

  async removeMany(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.execute('attachments.removeMany', this.db.from('attachments').delete().in('id', [...ids]));
    await this.drainTrash().catch(() => undefined);
  }

  /** Bytes the student's attachment folder holds, as storage measured them. */
  async spaceUsed(): Promise<number> {
    const used = await this.execute('attachments.space', this.db.rpc('attachment_space_used'));
    return Number(used ?? 0);
  }

  /** What was read out of a file: its text layer and its scan, if any. */
  async keptText(sha256: string): Promise<KeptFileText[]> {
    const rows = await this.execute(
      'file_texts.get',
      this.db.from('file_texts').select('method, body, pages, pages_read, model').eq('sha256', sha256),
    );
    return rows.flatMap((row) =>
      row.method === 'text' || row.method === 'ocr'
        ? [{ method: row.method, body: row.body, pages: row.pages, pagesRead: row.pages_read, model: row.model }]
        : [],
    );
  }

  /** The PDFs' text layers, read for search (free). */
  async index(ids: readonly string[]): Promise<FileIndexResponse> {
    return invokeEdgeFunction('file-text', { action: 'index', attachmentIds: [...ids] }, FileIndexResponseSchema);
  }

  /** One file read by a vision model now, handwriting included; kept for every later use. */
  async scan(id: string): Promise<FileScanResponse> {
    const result = await invokeEdgeFunction('file-text', { action: 'scan', attachmentId: id }, ScanResultSchema, undefined, SCAN_TIMEOUT_MS);
    if ('error' in result) {
      throw new AppError(result.error.code === 'rate_limited' ? 'rate_limited' : 'server', result.error.message, {
        requestId: result.error.requestId,
      });
    }
    return result;
  }

  /** The row goes now; its file follows through the trash (see drainTrash). */
  async remove(attachmentId: string): Promise<void> {
    // Already gone (another tab, another device) is the outcome that was wanted.
    await this.execute('attachments.remove', this.db.from('attachments').delete().eq('id', attachmentId));
    await this.drainTrash().catch(() => undefined);
  }

  /**
   * A short-lived address for one stored file. With `downloadAs` the server
   * sends it as a download under that name instead of showing it.
   */
  async signedUrl(bucket: string, path: string, downloadAs?: string): Promise<string> {
    const { data, error } = await this.db.storage
      .from(bucket)
      .createSignedUrl(path, SIGNED_URL_SECONDS, downloadAs ? { download: downloadAs } : undefined);
    if (error || !data) {
      throw new AppError('server', 'Dosyaya ulaşılamadı.', { cause: error });
    }
    return data.signedUrl;
  }

  /** Addresses for several files of one bucket at once (thumbnails). */
  async signedUrls(bucket: string, paths: readonly string[]): Promise<Record<string, string>> {
    if (paths.length === 0) return {};
    const { data, error } = await this.db.storage.from(bucket).createSignedUrls([...paths], SIGNED_URL_SECONDS);
    if (error || !data) {
      throw new AppError('server', 'Önizlemeler yüklenemedi.', { cause: error });
    }
    const result: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl && !item.error) result[item.path] = item.signedUrl;
    }
    return result;
  }

  /**
   * Removes from storage the files of rows already deleted — by the student,
   * or along with a topic or a course. Storage cannot be emptied from SQL, so
   * the database lists them and the app clears them.
   */
  async drainTrash(): Promise<number> {
    const rows = await this.execute(
      'storage_trash.list',
      this.db.from('storage_trash').select('id, bucket, path').order('id').limit(100),
    );
    if (rows.length === 0) return 0;

    const cleared: number[] = [];
    const byBucket = new Map<string, typeof rows>();
    for (const row of rows) byBucket.set(row.bucket, [...(byBucket.get(row.bucket) ?? []), row]);
    for (const [bucket, items] of byBucket) {
      const { error } = await this.db.storage.from(bucket).remove(items.map((item) => item.path));
      // A file that is already gone is not an error here: remove reports only what it removed.
      if (!error) cleared.push(...items.map((item) => item.id));
    }
    if (cleared.length > 0) {
      await this.execute('storage_trash.clear', this.db.from('storage_trash').delete().in('id', cleared));
    }
    return cleared.length;
  }
}

function uploadErrorOf(error: { message: string }): AppError {
  if (/exceeded|maximum size|too large|payload/i.test(error.message)) {
    return new AppError('validation', 'Dosya 20 MB sınırını aşıyor.', { cause: error });
  }
  if (/row-level security|unauthorized|403/i.test(error.message)) {
    return new AppError('validation', `Ek alanın (${ATTACHMENT_QUOTA_LABEL}) dolmuş görünüyor; eski ekleri silerek yer açabilirsin.`, {
      cause: error,
    });
  }
  if (/mime|content type|not supported/i.test(error.message)) {
    return new AppError('validation', 'Yalnızca PDF, JPEG, PNG ve WebP eklenebilir.', { cause: error });
  }
  if (/network|fetch|timed? ?out/i.test(error.message)) {
    return new AppError('network', 'Bağlantı yok gibi görünüyor.', { cause: error });
  }
  return new AppError('server', 'Dosya yüklenemedi.', { cause: error });
}

export const attachmentRepository = new AttachmentRepository();
