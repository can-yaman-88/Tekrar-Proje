import { SyllabusFindingsSchema } from '@contracts/syllabus.contract';
import { BaseRepository } from '@shared/api/repository';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';
import type { ApprovedFindings, SyllabusUpload, WaitingFindings } from '../domain/syllabus-upload';

const UPLOAD_SELECT = 'id, original_filename, status, error_message, course_id, created_at, storage_path';

const SettledSchema = z.object({ exams_added: z.number().int(), deadlines_added: z.number().int() });

/** Private bucket the PDFs live in. */
export const SYLLABUS_BUCKET = 'syllabi';

export class SyllabusUploadRepository extends BaseRepository {
  async listRecent(limit = 10): Promise<SyllabusUpload[]> {
    const rows = await this.execute(
      'syllabus_uploads.listRecent',
      this.db.from('syllabus_uploads').select(UPLOAD_SELECT).order('created_at', { ascending: false }).limit(limit),
    );
    return rows.map((row) => ({
      id: row.id,
      filename: row.original_filename,
      storagePath: row.storage_path,
      status: row.status,
      errorMessage: row.error_message,
      courseId: row.course_id,
      createdAt: row.created_at,
    }));
  }

  /** Syllabi whose exams and hand-ins the student has not gone over yet, newest first. */
  async listWaitingFindings(): Promise<WaitingFindings[]> {
    const rows = await this.execute(
      'syllabus_uploads.listWaitingFindings',
      this.db
        .from('syllabus_uploads')
        .select('id, course_id, findings, course:courses!syllabus_uploads_course_fk(name)')
        .eq('status', 'succeeded')
        .not('findings', 'is', null)
        .is('findings_settled_at', null)
        .not('course_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(20),
    );
    return rows.flatMap((row) => {
      const findings = SyllabusFindingsSchema.safeParse(row.findings);
      if (!findings.success || row.course_id === null || !row.course) return [];
      if (findings.data.exams.length + findings.data.deadlines.length === 0) return [];
      return [{ uploadId: row.id, courseId: row.course_id, courseName: row.course.name, findings: findings.data }];
    });
  }

  /** Writes what was approved and closes the list; empty lists only close it. */
  async settleFindings(uploadId: string, approved: ApprovedFindings): Promise<{ exams: number; deadlines: number }> {
    const result = await this.execute(
      'syllabus_uploads.settleFindings',
      this.db.rpc('settle_syllabus_findings', {
        p_upload_id: uploadId,
        p_exams: approved.exams.map((exam) => ({
          kind: exam.kind,
          title: exam.title,
          date: exam.date,
          weight_percent: exam.weightPercent,
          topic_weeks: exam.topicWeeks,
        })),
        p_deadlines: approved.deadlines,
      }),
    );
    const parsed = SettledSchema.safeParse(result);
    return parsed.success ? { exams: parsed.data.exams_added, deadlines: parsed.data.deadlines_added } : { exams: approved.exams.length, deadlines: approved.deadlines.length };
  }

  /** Removes the record and the PDF behind it. */
  async remove(upload: Pick<SyllabusUpload, 'id' | 'storagePath'>): Promise<void> {
    await this.execute(
      'syllabus_uploads.remove',
      this.db.from('syllabus_uploads').delete().eq('id', upload.id).select('id').single(),
    );
    // Best effort: an orphaned file is harmless, a failed delete should not be.
    const { error } = await this.db.storage.from(SYLLABUS_BUCKET).remove([upload.storagePath]);
    if (error) console.warn(`[storage] ${upload.storagePath} silinemedi: ${error.message}`);
  }

  /** Uploads the PDF to the user's private folder, then records it. */
  async upload(input: { filename: string; bytes: ArrayBuffer; objectName: string }): Promise<string> {
    const userId = await this.requireUserId();
    const storagePath = `${userId}/${input.objectName}`;

    const { error: uploadError } = await this.db.storage
      .from(SYLLABUS_BUCKET)
      .upload(storagePath, input.bytes, { contentType: 'application/pdf', upsert: false });
    if (uploadError) throw this.storageError(uploadError);

    const row = await this.execute(
      'syllabus_uploads.create',
      this.db
        .from('syllabus_uploads')
        .insert({ user_id: userId, storage_path: storagePath, original_filename: input.filename })
        .select('id')
        .single(),
    );
    return row.id;
  }

  private storageError(error: { message: string }) {
    return /exceeded|maximum size|too large/i.test(error.message)
      ? new AppError('validation', 'Dosya 20 MB sınırını aşıyor.', { cause: error })
      : new AppError('server', 'PDF yüklenemedi.', { cause: error });
  }
}

export const syllabusUploadRepository = new SyllabusUploadRepository();
