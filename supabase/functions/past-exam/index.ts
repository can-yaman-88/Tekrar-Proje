// POST /functions/v1/past-exam
//   { action: 'analyze', attachmentId }  → a past exam paper split into its questions
//
// The Sınav analizi page asks for it after a paper is uploaded, and again on
// "Yeniden ayır". The paper is read the cheapest complete way — a kept
// reading, its text layer when the student marked it "el yazısı yok", else a
// vision model's transcript, kept by the file's fingerprint — then a model
// splits it into numbered questions, each tied to a topic of the course. The
// questions replace the paper's earlier ones; a name, kind or year the
// student set stays.
//
// The attachment is read with the student's client (RLS); the paper and its
// questions are written with the service role, filtered by the student's id.
import { type PastExamAnalyzeResponse, PastExamDraftSchema, PastExamRequestSchema } from '../_shared/contracts/past-exam.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { FileTextStore, isImageMime, readStoredFile } from '../_shared/files/file-text.ts';
import { createHandler, keepAliveJsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { ANALYZE_SYSTEM, analyzePrompt, cleanQuestions, paperFields, topicHandles } from './analyze.ts';
import { assertOwnStoragePath } from '../_shared/storage-path.ts';

const BUCKET = 'attachments';
/** A paper marked running longer than this was left behind by a worker that died: it may be analysed again. */
const STALE_RUN_MS = 6 * 60_000;

Deno.serve(
  createHandler('past-exam', async (req, { log, identify, requestId }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = PastExamRequestSchema.parse(await readJson(req));

    const { data: file, error: fileError } = await userClient
      .from('attachments')
      .select('id, title, kind, mime_type, storage_path, course_id, no_handwriting')
      .eq('id', body.attachmentId)
      .maybeSingle();
    if (fileError) throw new HttpError('internal', 'Database error during load file.', { cause: fileError });
    if (!file) throw new HttpError('not_found', 'Dosya bulunamadı.');
    if (file.kind !== 'file' || !file.storage_path || !file.mime_type) {
      throw new HttpError('bad_request', 'Yalnızca PDF ve fotoğraflar sorulara ayrılabilir.');
    }
    if (file.mime_type !== 'application/pdf' && !isImageMime(file.mime_type)) {
      throw new HttpError('bad_request', 'Bu dosya türü sorulara ayrılamaz.');
    }

    const { data: existing } = await service
      .from('past_exam_papers')
      .select('label, exam_kind, exam_year, status, started_at')
      .eq('attachment_id', file.id)
      .eq('user_id', userId)
      .maybeSingle();
    if (existing?.status === 'running' && existing.started_at && Date.now() - Date.parse(existing.started_at) < STALE_RUN_MS) {
      throw new HttpError('conflict', 'Bu sınav şu an sorulara ayrılıyor; birazdan hazır olur.');
    }
    await enforceRateLimit(service, userId, 'past_exam');

    const { error: startError } = await service.from('past_exam_papers').upsert(
      { attachment_id: file.id, user_id: userId, status: 'running', error: null, started_at: new Date().toISOString() },
      { onConflict: 'attachment_id' },
    );
    if (startError) throw new HttpError('internal', 'Database error during start analysis.', { cause: startError });

    const settings = await readUserLlmSettings(service, userId);
    const path = file.storage_path;
    const mime = file.mime_type;
    const messageOf = (error: unknown): { code: string; message: string } => {
      const http = error instanceof HttpError ? error : error instanceof LlmError ? error.toHttpError() : null;
      return { code: http?.code ?? 'internal', message: http?.message ?? 'Sınav sorulara ayrılırken bir sorun çıktı. Tekrar dene.' };
    };

    const analyze = async (): Promise<PastExamAnalyzeResponse> => {
        const started = Date.now();
        assertOwnStoragePath(userId, path); // R-04: the service role follows any path
        const { data: blob, error: downloadError } = await service.storage.from(BUCKET).download(path);
        if (downloadError || !blob) throw new HttpError('not_found', 'Dosya depoda bulunamadı.');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const store = new FileTextStore(service, userId);
        const reading = await readStoredFile(
          store,
          { bytes, mimeType: mime, filename: file.title },
          { noHandwriting: file.no_handwriting, allowOcr: true, llm: () => createLlmProvider(env, settings.model, settings.apiKey) }, // a transcript: no thinking level
        );
        // The library learns it is read, like after "Tara".
        await service
          .from('attachments')
          .update({ content_sha256: reading.sha256, ...(reading.pages === null ? {} : { page_count: reading.pages }) })
          .eq('id', file.id)
          .eq('user_id', userId);
        if (reading.method === 'none' || reading.text.trim().length < 20) {
          throw new HttpError('bad_request', `Kağıt okunamadı${reading.note ? `: ${reading.note}` : ''}.`);
        }

        const [{ data: course }, { data: topics, error: topicsError }] = await Promise.all([
          file.course_id
            ? userClient.from('courses').select('name').eq('id', file.course_id).maybeSingle()
            : Promise.resolve({ data: null }),
          file.course_id
            ? userClient.from('topics').select('id, title, week_number, position').eq('course_id', file.course_id)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (topicsError) throw new HttpError('internal', 'Database error during load topics.', { cause: topicsError });
        const handles = topicHandles(topics ?? []);

        const llm = createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
        const draft = await llm.generateStructured({
          system: ANALYZE_SYSTEM,
          user: analyzePrompt({ filename: file.title, courseName: course?.name ?? null, topicLines: handles.lines, text: reading.text }),
          schema: PastExamDraftSchema,
          schemaName: 'past_exam',
        });
        const questions = cleanQuestions(draft.data.questions, handles.idOf);
        if (questions.length === 0) throw new HttpError('bad_request', 'Kağıtta soru bulunamadı.');

        const { error: clearError } = await service
          .from('past_exam_questions')
          .delete()
          .eq('attachment_id', file.id)
          .eq('user_id', userId);
        if (clearError) throw new HttpError('internal', 'Database error during clear questions.', { cause: clearError });
        const { error: insertError } = await service
          .from('past_exam_questions')
          .insert(questions.map((question) => ({ ...question, user_id: userId, attachment_id: file.id })));
        if (insertError) throw new HttpError('internal', 'Database error during save questions.', { cause: insertError });

        const fields = paperFields(existing ?? null, draft.data, file.title);
        const { error: doneError } = await service
          .from('past_exam_papers')
          .update({
            ...fields,
            status: 'done',
            error: null,
            method: reading.method === 'ocr' ? 'ocr' : 'text',
            model: draft.model.slice(0, 120),
            pages: reading.pages === null ? null : Math.min(999, Math.max(1, reading.pages)),
            question_count: questions.length,
            analyzed_at: new Date().toISOString(),
          })
          .eq('attachment_id', file.id)
          .eq('user_id', userId);
        if (doneError) throw new HttpError('internal', 'Database error during finish analysis.', { cause: doneError });

        log.info('past_exam_analyzed', {
          id: file.id,
          questions: questions.length,
          topics: questions.filter((question) => question.topic_id !== null).length,
          method: reading.method,
          scannedNow: reading.scannedNow,
          ms: Date.now() - started,
        });
        const response: PastExamAnalyzeResponse = {
          attachmentId: file.id,
          status: 'done',
          questionCount: questions.length,
          method: reading.method === 'ocr' ? 'ocr' : 'text',
          pages: reading.pages,
          note: reading.note,
        };
        return response;
    };

    return keepAliveJsonResponse(
      async () => {
        try {
          return await analyze();
        } catch (error) {
          // The page reads the paper's row: it says why, until the next try.
          await service
            .from('past_exam_papers')
            .update({ status: 'failed', error: messageOf(error).message.slice(0, 500) })
            .eq('attachment_id', file.id)
            .eq('user_id', userId);
          throw error;
        }
      },
      (error) => {
        log.error('past_exam_failed', { id: file.id, message: error instanceof Error ? error.message : String(error) });
        return { error: { ...messageOf(error), requestId } };
      },
    );
  }),
);
