// POST /functions/v1/note-automation — called by the student's worker
// (automation/sync.py), never by the web app.
//   { action: "claim", kinds }              → the oldest queued job, with download links
//   { action: "upload", jobId, files }      → links to upload the job's PDF, .tex and log to
//   { action: "finish", jobId, status, … }  → the job's end; a PDF goes to the library
//   { action: "submit", name, bytes }       → a PDF from the worker's watch_folder/ as a job
//
// The worker holds no Supabase session. It authenticates with the token the
// web issued when it was paired (header `x-worker-token`), so this function
// runs with verify_jwt = false and checks the token itself, through
// automation_worker_of. Everything after that is scoped to the worker's
// student, with the service role. The worker's frequent calls (ping, log)
// skip this function: they are RPCs it makes through PostgREST.
import {
  AutomationJobKindSchema,
  AUTOMATION_SPACE_BYTES,
  type AutomationClaimResponse,
  type AutomationFinishResponse,
  type AutomationJobFile,
  type AutomationOutputRole,
  type AutomationRequest,
  AutomationRequestSchema,
  type AutomationSubmitResponse,
  type AutomationUploadResponse,
} from '../_shared/contracts/automation.contract.ts';
import type { Database, Json } from '../_shared/database.types.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { requireModule } from '../_shared/preferences.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import {
  AUTOMATION_BUCKET,
  categoryOf,
  checkOutputSizes,
  claimedJob,
  type DownloadPlan,
  downloadsOf,
  jobError,
  type JobRow,
  LIBRARY_BUCKET,
  outputFile,
  type RefusedOutput,
  refusedOutputs,
  relativeUrl,
  resultOf,
  stripExtension,
  submittedInput,
} from './jobs.ts';

type JobRecord = Database['public']['Tables']['automation_jobs']['Row'];
type Body<A extends AutomationRequest['action']> = Extract<AutomationRequest, { action: A }>;

function jobRow(job: JobRecord): JobRow {
  return { ...job, kind: AutomationJobKindSchema.parse(job.kind) };
}

/** Download links live an hour: a long scan can wait in a queue behind another job. */
const DOWNLOAD_LINK_SECONDS = 3600;

interface Worker {
  id: string;
  userId: string;
}

async function authenticateWorker(req: Request, service: TypedClient): Promise<Worker> {
  const token = req.headers.get('x-worker-token')?.trim() ?? '';
  const { data, error } = await service.rpc('automation_worker_of', { p_token: token });
  if (error) {
    if (error.code === '28000') throw new HttpError('unauthorized', error.message);
    throw error;
  }
  const row = data as { id?: string; user_id?: string } | null;
  if (!row?.id || !row.user_id) throw new HttpError('unauthorized', 'Çalıştırıcı bağlantısı geçersiz.');
  return { id: row.id, userId: row.user_id };
}

async function loadJob(service: TypedClient, worker: Worker, jobId: string): Promise<JobRecord> {
  const { data, error } = await service
    .from('automation_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('user_id', worker.userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError('not_found', 'İş bulunamadı.');
  return data;
}

/** The job is this worker's to write to: running on it — or failed meanwhile because it went quiet. */
function requireOwnRun(job: JobRecord, worker: Worker): void {
  if (job.worker_id !== worker.id || (job.status !== 'running' && job.status !== 'failed')) {
    throw new HttpError('conflict', 'Bu iş artık bu çalıştırıcıda değil (iptal edilmiş ya da yeniden sıraya alınmış olabilir).');
  }
}

async function placeOf(service: TypedClient, job: JobRecord): Promise<{ course: string | null; topic: string | null }> {
  const [course, topic] = await Promise.all([
    job.course_id
      ? service.from('courses').select('name').eq('id', job.course_id).eq('user_id', job.user_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    job.topic_id
      ? service.from('topics').select('title').eq('id', job.topic_id).eq('user_id', job.user_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (course.error) throw course.error;
  if (topic.error) throw topic.error;
  return { course: course.data?.name ?? null, topic: topic.data?.title ?? null };
}

/** Where each file of the plan is stored now; a file that is gone fails the job with its name. */
async function signDownloads(service: TypedClient, userId: string, plan: DownloadPlan[]): Promise<AutomationJobFile[]> {
  const files: AutomationJobFile[] = [];
  for (const item of plan) {
    let stored: { bucket: string; path: string } | null = null;
    if (item.from === 'upload') {
      stored = { bucket: AUTOMATION_BUCKET, path: item.path };
    } else if (item.from === 'attachment') {
      const { data, error } = await service
        .from('attachments')
        .select('storage_path')
        .eq('id', item.attachmentId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      if (data?.storage_path) stored = { bucket: LIBRARY_BUCKET, path: data.storage_path };
    } else {
      const { data, error } = await service
        .from('automation_jobs')
        .select('output_tex_path')
        .eq('id', item.jobId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      if (data?.output_tex_path) stored = { bucket: AUTOMATION_BUCKET, path: data.output_tex_path };
    }
    if (!stored) throw new HttpError('not_found', `Kaynak bulunamadı: ${item.name} (silinmiş olabilir).`);
    const { data, error } = await service.storage.from(stored.bucket).createSignedUrl(stored.path, DOWNLOAD_LINK_SECONDS);
    if (error || !data?.signedUrl) throw new HttpError('not_found', `Kaynak bulunamadı: ${item.name} (silinmiş olabilir).`, { cause: error });
    files.push({ key: item.key, name: item.name, url: relativeUrl(data.signedUrl), bytes: item.bytes, pages: item.pages });
  }
  return files;
}

async function failJob(service: TypedClient, jobId: string, message: string): Promise<void> {
  const { error } = await service
    .from('automation_jobs')
    .update({ status: 'failed', error: jobError(message, 'İş başlatılamadı.'), finished_at: new Date().toISOString() })
    .eq('id', jobId);
  if (error) throw error;
}

/** The oldest queued job; one whose files are gone fails with their name, and the next is tried. */
async function claim(service: TypedClient, worker: Worker, body: Body<'claim'>): Promise<AutomationClaimResponse> {
  for (let tries = 0; tries < 5; tries++) {
    const { data: jobId, error } = await service.rpc('automation_claim_job', { p_worker: worker.id, p_kinds: body.kinds });
    if (error) throw error;
    if (!jobId) return { job: null };
    const job = await loadJob(service, worker, jobId);
    try {
      const row = jobRow(job);
      const [files, place] = await Promise.all([signDownloads(service, worker.userId, downloadsOf(row)), placeOf(service, job)]);
      return { job: claimedJob(row, files, place) };
    } catch (cause) {
      if (!(cause instanceof HttpError) || cause.status >= 500) throw cause;
      await failJob(service, job.id, cause.message);
    }
  }
  return { job: null };
}

async function upload(service: TypedClient, worker: Worker, body: Body<'upload'>): Promise<AutomationUploadResponse> {
  checkOutputSizes(body.files);
  const job = await loadJob(service, worker, body.jobId);
  requireOwnRun(job, worker);

  const pdf = body.files.find((file) => file.role === 'pdf');
  if (pdf) {
    if (job.kind === 'prompt') throw new HttpError('bad_request', 'Prompt önerisinin PDF’i olmaz.');
    const { data: used, error } = await service.rpc('attachment_bytes_used', { p_user: worker.userId });
    if (error) throw error;
    if ((typeof used === 'number' ? used : 0) + pdf.bytes > ATTACHMENT_QUOTA_BYTES) {
      throw new HttpError('bad_request', `Dosya alanın (${ATTACHMENT_QUOTA_LABEL}) dolu; Dosyalar’dan eski dosyaları silerek yer aç.`);
    }
  }

  const uploads: AutomationUploadResponse['uploads'] = [];
  for (const file of body.files) {
    const target = outputFile(file.role, worker.userId, job.id);
    const { data, error } = await service.storage.from(target.bucket).createSignedUploadUrl(target.path, { upsert: true });
    if (error || !data?.signedUrl) throw new HttpError('internal', 'Yükleme bağlantısı oluşturulamadı.', { cause: error });
    uploads.push({ role: file.role, url: relativeUrl(data.signedUrl) });
  }
  return { uploads };
}

/** Which of the job's outputs were really uploaded. */
interface UploadedOutputs {
  pdf: boolean;
  tex: boolean;
  log: boolean;
  /** Storage's measured sizes; null when storage gave none. */
  bytes: { pdf: number | null; tex: number | null; log: number | null };
}

/** The measured size storage keeps for a listed object. */
function sizeOf(item: { metadata?: Record<string, unknown> | null } | undefined): number | null {
  const size = item?.metadata?.size;
  return typeof size === 'number' && Number.isFinite(size) ? size : null;
}

async function uploadedOutputs(service: TypedClient, userId: string, jobId: string): Promise<UploadedOutputs> {
  const pdf = outputFile('pdf', userId, jobId);
  const tex = outputFile('tex', userId, jobId);
  const [libraryList, jobList] = await Promise.all([
    service.storage.from(LIBRARY_BUCKET).list(userId, { search: `automation-${jobId}.pdf`, limit: 5 }),
    service.storage.from(AUTOMATION_BUCKET).list(`${userId}/jobs/${jobId}`, { limit: 20 }),
  ]);
  if (libraryList.error) throw libraryList.error;
  if (jobList.error) throw jobList.error;
  const pdfName = pdf.path.split('/').pop();
  const texName = tex.path.split('/').pop() ?? '';
  const pdfItem = (libraryList.data ?? []).find((item) => item.name === pdfName);
  const texItem = (jobList.data ?? []).find((item) => item.name === texName);
  const logItem = (jobList.data ?? []).find((item) => item.name === 'latex.log');
  return {
    pdf: pdfItem !== undefined,
    tex: texItem !== undefined,
    log: logItem !== undefined,
    bytes: { pdf: sizeOf(pdfItem), tex: sizeOf(texItem), log: sizeOf(logItem) },
  };
}

/** Files the job's PDF as a library row: where the job asked, or one level up when that is full. */
async function fileInLibrary(
  service: TypedClient,
  job: JobRecord,
  pages: number | null,
): Promise<{ attachmentId: string; notice: string | null }> {
  const id = crypto.randomUUID();
  const row = {
    id,
    user_id: job.user_id,
    topic_id: job.topic_id,
    course_id: job.course_id,
    kind: 'file' as const,
    title: stripExtension(job.title).slice(0, 200),
    storage_path: outputFile('pdf', job.user_id, job.id).path,
    mime_type: 'application/pdf',
    // Measured from storage by the table's trigger.
    size_bytes: 1,
    origin: 'automation',
    category: categoryOf(jobRow(job).kind),
    // Typeset by LaTeX: its text layer is all there is, so the assistant never pays to scan it.
    no_handwriting: true,
    page_count: pages,
  };
  const first = await service.from('attachments').insert(row);
  if (!first.error) return { attachmentId: id, notice: null };
  // A topic holds at most 200 files: the PDF goes to the course instead.
  if (first.error.code === '23514' && job.topic_id) {
    const second = await service.from('attachments').insert({ ...row, topic_id: null });
    if (!second.error) {
      return { attachmentId: id, notice: 'Konu klasörü dolu olduğu için PDF dersin genel klasörüne kondu.' };
    }
    throw new HttpError('bad_request', second.error.message, { cause: second.error });
  }
  if (first.error.code === '23514' || first.error.code === 'P0001' || first.error.code === '23503') {
    throw new HttpError('bad_request', first.error.message, { cause: first.error });
  }
  throw first.error;
}

/** Removes the LaTeX source or log that came in too big; reports a refused PDF for finish to fail. */
async function refuseOversized(service: TypedClient, userId: string, jobId: string, outputs: UploadedOutputs): Promise<RefusedOutput[]> {
  const measured: { role: AutomationOutputRole; bytes: number | null }[] = [];
  if (outputs.pdf) measured.push({ role: 'pdf', bytes: outputs.bytes.pdf });
  if (outputs.tex) measured.push({ role: 'tex', bytes: outputs.bytes.tex });
  if (outputs.log) measured.push({ role: 'log', bytes: outputs.bytes.log });
  if (measured.length === 0) return [];

  let libraryUsed = 0;
  if (outputs.pdf) {
    const { data: used, error } = await service.rpc('storage_bytes_used', { p_bucket: LIBRARY_BUCKET, p_user: userId });
    if (error) throw error;
    libraryUsed = typeof used === 'number' ? used : 0;
  }
  const refused = refusedOutputs(measured, libraryUsed, ATTACHMENT_QUOTA_BYTES);
  const extra = refused.filter((item) => item.role !== 'pdf').map((item) => outputFile(item.role, userId, jobId).path);
  if (extra.length > 0) {
    await service.storage.from(AUTOMATION_BUCKET).remove(extra);
    for (const item of refused) {
      if (item.role === 'tex') outputs.tex = false;
      if (item.role === 'log') outputs.log = false;
    }
  }
  return refused;
}

async function finish(service: TypedClient, worker: Worker, body: Body<'finish'>): Promise<AutomationFinishResponse> {
  const job = await loadJob(service, worker, body.jobId);
  // Said twice (a lost answer, then a retry): the first one stands.
  if (job.worker_id === worker.id && (job.status === 'done' || job.status === 'canceled')) {
    return { status: job.status, attachmentId: job.output_attachment_id, notice: null };
  }
  requireOwnRun(job, worker);

  let status: 'done' | 'failed' | 'canceled' = body.status;
  let error: string | null = status === 'done' ? null : jobError(body.error, status === 'canceled' ? 'İptal edildi.' : 'İş başarısız oldu.');
  let result: Record<string, unknown> | null;
  try {
    result = resultOf(jobRow(job).kind, status, body.result);
  } catch (cause) {
    if (!(cause instanceof HttpError)) throw cause;
    status = 'failed';
    error = cause.message;
    result = null;
  }

  const outputs: UploadedOutputs = job.kind === 'prompt'
    ? { pdf: false, tex: false, log: false, bytes: { pdf: null, tex: null, log: null } }
    : await uploadedOutputs(service, worker.userId, job.id);
  let attachmentId: string | null = null;
  let notice: string | null = null;

  // Security R-07: the sizes declared at upload are checked again as stored.
  const refused = await refuseOversized(service, worker.userId, job.id, outputs);
  const refusedPdf = refused.find((item) => item.role === 'pdf');
  if (refusedPdf && status === 'done') {
    status = 'failed';
    error = refusedPdf.reason === 'quota'
      ? `Dosya alanın (${ATTACHMENT_QUOTA_LABEL}) dolu; Dosyalar’dan eski dosyaları silerek yer aç.`
      : 'PDF dosyası boyut sınırını aşıyor; iş başarısız sayıldı.';
  }

  if (status === 'done' && job.kind !== 'prompt') {
    if (!outputs.pdf) {
      status = 'failed';
      error = 'PDF siteye ulaşmadı; iş başarısız sayıldı.';
    } else {
      try {
        const pages = typeof result?.pages === 'number' ? result.pages : null;
        ({ attachmentId, notice } = await fileInLibrary(service, job, pages));
      } catch (cause) {
        if (!(cause instanceof HttpError) || cause.status >= 500) throw cause;
        status = 'failed';
        error = `PDF kütüphaneye eklenemedi: ${cause.message}`;
      }
    }
  }
  // A failed exam or note keeps no half-filed PDF in the library's bucket.
  if (status !== 'done' && outputs.pdf) {
    await service.storage.from(LIBRARY_BUCKET).remove([outputFile('pdf', worker.userId, job.id).path]);
  }

  const { error: updateError } = await service
    .from('automation_jobs')
    .update({
      status,
      error,
      // Parsed by the contract's schema above: plain JSON.
      result: result as Json | null,
      finished_at: new Date().toISOString(),
      cancel_requested: false,
      output_attachment_id: attachmentId,
      output_tex_path: outputs.tex ? outputFile('tex', worker.userId, job.id).path : null,
      output_log_path: outputs.log ? outputFile('log', worker.userId, job.id).path : null,
    })
    .eq('id', job.id);
  if (updateError) throw updateError;

  // Like main.py: once the note is clean, the handwritten upload goes. A library PDF stays.
  const input = job.input as { type?: string; path?: string } | null;
  if (status === 'done' && job.kind === 'note' && input?.type === 'upload' && input.path?.startsWith(`${worker.userId}/`)) {
    await service.storage.from(AUTOMATION_BUCKET).remove([input.path]);
  }
  return { status, attachmentId, notice };
}

async function submit(service: TypedClient, worker: Worker, body: Body<'submit'>): Promise<AutomationSubmitResponse> {
  // Turned off in Ayarlar: the watched folder opens no new job. The file stays
  // where it is and is taken once the part is on; jobs already queued finish.
  await requireModule(service, worker.userId, 'note_automation');
  const { data: used, error: usageError } = await service.rpc('automation_bytes_used', { p_user: worker.userId });
  if (usageError) throw usageError;
  if ((typeof used === 'number' ? used : 0) + body.bytes > AUTOMATION_SPACE_BYTES) {
    throw new HttpError('bad_request', 'Otomasyon alanın (500 MB) dolu; sitede eski işleri silerek yer aç.');
  }
  const { error: queueError } = await service.rpc('automation_check_queue', { p_user: worker.userId });
  if (queueError) throw new HttpError('bad_request', queueError.message, { cause: queueError });

  const id = crypto.randomUUID();
  const input = submittedInput(worker.userId, id);
  const name = body.name.toLowerCase().endsWith('.pdf') ? body.name : `${body.name}.pdf`;
  const now = new Date().toISOString();
  const { data: job, error } = await service
    .from('automation_jobs')
    .insert({
      id,
      user_id: worker.userId,
      kind: 'note',
      status: 'running',
      source: 'folder',
      title: stripExtension(name).slice(0, 200),
      options: { validate: body.options?.validate ?? false, repair: body.options?.repair ?? true },
      input: { type: 'upload', path: input.path, name, bytes: body.bytes },
      worker_id: worker.id,
      started_at: now,
      attempts: 1,
    })
    .select('*')
    .single();
  if (error) throw error;

  const { data: link, error: linkError } = await service.storage.from(input.bucket).createSignedUploadUrl(input.path, { upsert: true });
  if (linkError || !link?.signedUrl) throw new HttpError('internal', 'Yükleme bağlantısı oluşturulamadı.', { cause: linkError });
  return { job: claimedJob(jobRow(job), [], { course: null, topic: null }), upload: relativeUrl(link.signedUrl) };
}

Deno.serve(
  createHandler('note-automation', async (req, { log, identify }) => {
    const service = createServiceClient(getEnv());
    const body = AutomationRequestSchema.parse(await readJson(req));
    const worker = await authenticateWorker(req, service);
    identify(worker.userId);
    await enforceRateLimit(service, worker.userId, 'automation');

    switch (body.action) {
      case 'claim': {
        const claimed = await claim(service, worker, body);
        if (claimed.job) log.info('automation_claim', { kind: claimed.job.kind, files: claimed.job.files.length });
        return jsonResponse(claimed);
      }
      case 'upload':
        return jsonResponse(await upload(service, worker, body));
      case 'finish': {
        const finished = await finish(service, worker, body);
        log.info('automation_finish', { status: finished.status, filed: finished.attachmentId !== null });
        return jsonResponse(finished);
      }
      case 'submit':
        return jsonResponse(await submit(service, worker, body));
    }
  }),
);
