import { z } from 'zod';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { SyllabusFindings } from '../_shared/contracts/syllabus.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { SyllabusPayload, TargetCourse } from './mapper.ts';
import { assertOwnStoragePath } from '../_shared/storage-path.ts';

const STALE_PROCESSING_MS = 5 * 60_000;
export const SYLLABUS_BUCKET = 'syllabi';

const ApplyResultSchema = z.object({
  course_id: z.uuid(),
  topics_added: z.number().int(),
  // Absent before the out-of-cycle migration; an empty list then.
  out_of_cycle_titles: z.array(z.string()).default([]),
  exams_added: z.number().int(),
});

export interface ClaimedUpload {
  id: string;
  storagePath: string;
  filename: string;
}

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

export class SyllabusRepository {
  constructor(
    private readonly service: TypedClient,
    private readonly user: TypedClient,
    private readonly userId: string,
  ) {}

  /** Conditional UPDATE: only one invocation can move an upload into `processing`. */
  async claim(uploadId: string): Promise<ClaimedUpload> {
    const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();

    const { data, error } = await this.service
      .from('syllabus_uploads')
      .update({ status: 'processing', error_message: null })
      .eq('id', uploadId)
      .eq('user_id', this.userId)
      .or(`status.in.(pending,failed),and(status.eq.processing,updated_at.lt.${staleBefore})`)
      .select('id, storage_path, original_filename')
      .maybeSingle();

    if (error) throw dbError('claim', error);
    if (data) return { id: data.id, storagePath: data.storage_path, filename: data.original_filename };

    const { data: existing, error: lookupError } = await this.user
      .from('syllabus_uploads')
      .select('status')
      .eq('id', uploadId)
      .maybeSingle();
    if (lookupError) throw dbError('claim lookup', lookupError);
    if (!existing) throw new HttpError('not_found', 'Yükleme bulunamadı.');
    throw new HttpError(
      'conflict',
      existing.status === 'succeeded' ? 'Bu izlence zaten işlendi.' : 'Bu izlence şu anda işleniyor.',
    );
  }

  /** The course the student picked for the syllabus. */
  async courseById(courseId: string): Promise<TargetCourse> {
    const { data, error } = await this.user.from('courses').select('id, name, code').eq('id', courseId).maybeSingle();
    if (error) throw dbError('course lookup', error);
    if (!data) throw new HttpError('not_found', 'Ders bulunamadı.');
    return this.withLastPositions(data);
  }

  /** The course the rows would join anyway (apply_syllabus_ingestion matches by name). */
  async courseByName(name: string): Promise<TargetCourse | null> {
    const { data, error } = await this.user.from('courses').select('id, name, code');
    if (error) throw dbError('course lookup', error);
    const found = data.find((course) => course.name.toLowerCase() === name.toLowerCase());
    return found ? this.withLastPositions(found) : null;
  }

  private async withLastPositions(course: { id: string; name: string; code: string | null }): Promise<TargetCourse> {
    const { data, error } = await this.user.from('topics').select('week_number, position').eq('course_id', course.id);
    if (error) throw dbError('topics lookup', error);
    const lastPositions = new Map<number | null, number>();
    for (const topic of data) {
      lastPositions.set(topic.week_number, Math.max(lastPositions.get(topic.week_number) ?? -1, topic.position));
    }
    return { name: course.name, code: course.code, lastPositions };
  }

  async downloadPdf(storagePath: string): Promise<Uint8Array> {
    // The service role follows any path: only the student's own (R-04).
    assertOwnStoragePath(this.userId, storagePath);
    const { data, error } = await this.service.storage.from(SYLLABUS_BUCKET).download(storagePath);
    if (error || !data) throw new HttpError('not_found', 'PDF depoda bulunamadı.', { cause: error });
    return new Uint8Array(await data.arrayBuffer());
  }

  /** Exams and hand-ins the student has not settled yet; null when nothing was found. */
  async keepFindings(uploadId: string, findings: SyllabusFindings | null): Promise<void> {
    const { error } = await this.service
      .from('syllabus_uploads')
      .update({ findings: findings satisfies Json, findings_settled_at: null })
      .eq('id', uploadId)
      .eq('user_id', this.userId);
    if (error) throw dbError('keep findings', error);
  }

  async apply(
    uploadId: string,
    model: string,
    payload: SyllabusPayload,
  ): Promise<{ courseId: string; topicsAdded: number; outOfCycleTopics: string[]; examsAdded: number }> {
    const { data, error } = await this.service.rpc('apply_syllabus_ingestion', {
      p_user_id: this.userId,
      p_upload_id: uploadId,
      p_llm_model: model,
      p_payload: payload satisfies Json,
    });
    if (error) throw dbError('apply syllabus', error);

    const parsed = ApplyResultSchema.safeParse(data);
    if (!parsed.success) throw dbError('apply syllabus (result)', parsed.error);
    return {
      courseId: parsed.data.course_id,
      topicsAdded: parsed.data.topics_added,
      outOfCycleTopics: parsed.data.out_of_cycle_titles,
      examsAdded: parsed.data.exams_added,
    };
  }

  async markFailed(uploadId: string, message: string): Promise<void> {
    const { error } = await this.service
      .from('syllabus_uploads')
      .update({ status: 'failed', error_message: message.slice(0, 500) })
      .eq('id', uploadId)
      .eq('user_id', this.userId)
      .eq('status', 'processing');
    if (error) console.error(JSON.stringify({ event: 'mark_failed_error', uploadId, message: error.message }));
  }

  /** The upload row stores no date, so the caller's local day is passed in. */
  static today(headerDate: string | null): IsoDate {
    const date = headerDate && /^\d{4}-\d{2}-\d{2}$/.test(headerDate) ? headerDate : new Date().toISOString().slice(0, 10);
    return date;
  }
}
