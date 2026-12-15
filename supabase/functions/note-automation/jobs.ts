// What note-automation decides without touching the database: where a job's
// outputs live, what it downloads, what its result may say.
import {
  AUTOMATION_OUTPUT_MAX_BYTES,
  type AutomationClaimedJob,
  type AutomationJobFile,
  type AutomationJobKind,
  AutomationOptionsSchema,
  type AutomationOutputRole,
  BuildResultSchema,
  ExamInputSchema,
  NoteInputSchema,
  PromptInputSchema,
  PromptResultSchema,
} from '../_shared/contracts/automation.contract.ts';
import { HttpError } from '../_shared/errors.ts';

export const LIBRARY_BUCKET = 'attachments';
export const AUTOMATION_BUCKET = 'automation';

export interface StoredFile {
  bucket: string;
  path: string;
}

/**
 * Where an output goes. The PDF is the library's — its own row in
 * attachments, under the student's folder of that bucket; the LaTeX source
 * and the build log stay with the job. Fixed per job, so a retried finish or
 * a re-run after a crash overwrites instead of piling up.
 */
export function outputFile(role: AutomationOutputRole, userId: string, jobId: string): StoredFile {
  switch (role) {
    case 'pdf':
      return { bucket: LIBRARY_BUCKET, path: `${userId}/automation-${jobId}.pdf` };
    case 'tex':
      return { bucket: AUTOMATION_BUCKET, path: `${userId}/jobs/${jobId}/output.tex` };
    case 'log':
      return { bucket: AUTOMATION_BUCKET, path: `${userId}/jobs/${jobId}/latex.log` };
  }
}

/** Where a PDF found in the worker's watch_folder/ is kept for "Tekrar dene". */
export function submittedInput(userId: string, jobId: string): StoredFile {
  return { bucket: AUTOMATION_BUCKET, path: `${userId}/inputs/${jobId}.pdf` };
}

/**
 * A signed link as a path on the project ("/storage/v1/object/sign/…?token=…").
 * Inside the Edge runtime the project's address can be an internal one (the
 * local stack's http://kong:8000); the worker puts its own in front.
 */
export function relativeUrl(signedUrl: string): string {
  const url = new URL(signedUrl);
  return `${url.pathname}${url.search}`;
}

/** Refuses an output larger than the library or the bucket takes. */
export function checkOutputSizes(files: readonly { role: AutomationOutputRole; bytes: number }[]): void {
  const seen = new Set<AutomationOutputRole>();
  for (const file of files) {
    if (seen.has(file.role)) throw new HttpError('bad_request', `Aynı türden (${file.role}) iki dosya yüklenemez.`);
    seen.add(file.role);
    const max = AUTOMATION_OUTPUT_MAX_BYTES[file.role];
    if (file.bytes > max) {
      throw new HttpError('bad_request', `${file.role.toUpperCase()} dosyası ${Math.round(max / 1024 / 1024)} MB sınırını aşıyor.`);
    }
  }
}

/** A stored output whose measured size breaks a limit, and which limit. */
export interface RefusedOutput {
  role: AutomationOutputRole;
  reason: 'size' | 'quota';
}

/**
 * Security R-07: what the worker declared before uploading is only a first
 * check. Once the files are in, storage's own measured sizes decide: an
 * output over its role's limit, or a PDF that left the library over its
 * quota (measured with the PDF in it), is refused.
 */
export function refusedOutputs(
  measured: readonly { role: AutomationOutputRole; bytes: number | null }[],
  libraryUsed: number,
  libraryQuota: number,
): RefusedOutput[] {
  const refused: RefusedOutput[] = [];
  for (const file of measured) {
    if (file.bytes !== null && file.bytes > AUTOMATION_OUTPUT_MAX_BYTES[file.role]) {
      refused.push({ role: file.role, reason: 'size' });
    } else if (file.role === 'pdf' && libraryUsed > libraryQuota) {
      refused.push({ role: file.role, reason: 'quota' });
    }
  }
  return refused;
}

/** What a finished job's PDF is in the library. */
export function categoryOf(kind: AutomationJobKind): 'lecture' | 'exam' {
  return kind === 'exam' ? 'exam' : 'lecture';
}

/** "Fizik 2 — hafta 3.pdf" → "Fizik 2 — hafta 3": the name the library shows. */
export function stripExtension(name: string): string {
  return name.replace(/\.(pdf|tex|txt|md)$/i, '').trim() || name;
}

/** One file the worker downloads, before its link is signed. */
export type DownloadPlan =
  | { key: string; name: string; pages: string; bytes: number | null; from: 'upload'; path: string }
  | { key: string; name: string; pages: string; bytes: number | null; from: 'attachment'; attachmentId: string }
  | { key: string; name: string; pages: string; bytes: number | null; from: 'job'; jobId: string };

export interface JobRow {
  id: string;
  kind: AutomationJobKind;
  title: string;
  attempts: number;
  options: unknown;
  input: unknown;
}

/** What a claimed job needs to download, in the order the script reads it. */
export function downloadsOf(job: JobRow): DownloadPlan[] {
  if (job.kind === 'note') {
    const input = NoteInputSchema.parse(job.input);
    return input.type === 'upload'
      ? [{ key: 'input', name: input.name, pages: '', bytes: input.bytes, from: 'upload', path: input.path }]
      : [{ key: 'input', name: input.name, pages: '', bytes: input.bytes, from: 'attachment', attachmentId: input.id }];
  }
  if (job.kind === 'exam') {
    const input = ExamInputSchema.parse(job.input);
    return input.sources.map((source, index): DownloadPlan => {
      const key = `source-${index + 1}`;
      switch (source.type) {
        case 'upload':
          return { key, name: source.name, pages: source.pages, bytes: source.bytes, from: 'upload', path: source.path };
        case 'attachment':
          return { key, name: source.name, pages: source.pages, bytes: source.bytes, from: 'attachment', attachmentId: source.id };
        case 'job':
          return { key, name: source.name, pages: '', bytes: null, from: 'job', jobId: source.id };
      }
    });
  }
  return [];
}

/** The job as the worker gets it from claim and submit. */
export function claimedJob(
  job: JobRow,
  files: AutomationJobFile[],
  place: { course: string | null; topic: string | null },
): AutomationClaimedJob {
  const exam = job.kind === 'exam' ? ExamInputSchema.parse(job.input) : null;
  const prompt = job.kind === 'prompt' ? PromptInputSchema.parse(job.input) : null;
  return {
    id: job.id,
    kind: job.kind,
    title: job.title,
    attempt: job.attempts,
    options: AutomationOptionsSchema.parse(job.options ?? {}),
    files,
    place,
    extra: exam ? exam.extra : null,
    systemPrompt: exam ? exam.systemPrompt : null,
    current: prompt ? prompt.current : null,
    request: prompt ? prompt.request : null,
  };
}

/**
 * What a finished job keeps as its result: the shape the web reads, or a
 * failure when a "done" says less than it must (a revised prompt without the
 * prompt). A failed or canceled job keeps what parses and drops the rest.
 */
export function resultOf(
  kind: AutomationJobKind,
  status: 'done' | 'failed' | 'canceled',
  raw: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (raw === null) {
    if (status === 'done' && kind === 'prompt') throw new HttpError('bad_request', 'Prompt önerisi boş geldi.');
    return null;
  }
  const schema = kind === 'prompt' ? PromptResultSchema : BuildResultSchema;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data as Record<string, unknown>;
  if (status === 'done') {
    const issue = parsed.error.issues[0];
    throw new HttpError('bad_request', `Sonuç okunamadı (${issue?.path.join('.') || 'result'}: ${issue?.message ?? 'geçersiz'}).`);
  }
  return null;
}

/** An error message as the job keeps it: one paragraph, at most 2000 characters. */
export function jobError(message: string | null, fallback: string): string {
  const text = (message ?? '').replace(/\s+\n/g, '\n').trim();
  return (text || fallback).slice(0, 2000);
}
