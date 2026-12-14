// Not otomasyonu — what the web app, the database and the student's own
// worker (automation/sync.py) say to each other.
//
//   web     → queue_automation_* RPCs, automation_jobs / automation_logs rows
//   worker  → automation_worker_ping / automation_worker_log RPCs (PostgREST),
//             POST /functions/v1/note-automation for anything that touches
//             storage: claim (with download links), upload links, finish,
//             submit (a PDF the worker found in its own watch_folder/).
//
// The worker holds no Supabase session: it sends its pairing token in
// `x-worker-token`, issued once by the web (issue_automation_worker).
import { z } from 'zod';
import { ReasoningEffortSchema } from './llm-models.contract.ts';

export const AUTOMATION_JOB_KINDS = ['note', 'exam', 'prompt'] as const;
export const AutomationJobKindSchema = z.enum(AUTOMATION_JOB_KINDS);
export type AutomationJobKind = z.infer<typeof AutomationJobKindSchema>;

export const AUTOMATION_JOB_STATUSES = ['queued', 'running', 'done', 'failed', 'canceled'] as const;
export const AutomationJobStatusSchema = z.enum(AUTOMATION_JOB_STATUSES);
export type AutomationJobStatus = z.infer<typeof AutomationJobStatusSchema>;

/** Which script wrote a log line. */
export const AUTOMATION_LOG_SOURCES = ['sync', 'main', 'examiner'] as const;
export const AutomationLogSourceSchema = z.enum(AUTOMATION_LOG_SOURCES);
export type AutomationLogSource = z.infer<typeof AutomationLogSourceSchema>;

/** The scripts' log_info / log_ok / log_warn / log_err (+ its 💡 fix) / log_step / log_header / log_sub. */
export const AUTOMATION_LOG_LEVELS = ['info', 'ok', 'warn', 'error', 'fix', 'step', 'header', 'sub'] as const;
export const AutomationLogLevelSchema = z.enum(AUTOMATION_LOG_LEVELS);
export type AutomationLogLevel = z.infer<typeof AutomationLogLevelSchema>;

/** An OpenRouter model id ("anthropic/claude-opus-5.5"), as automation_options() keeps it. */
export const AUTOMATION_MODEL_PATTERN = /^[A-Za-z0-9._~:-]+\/[A-Za-z0-9._~:/-]+$/;

/**
 * "İkinci AI kontrolü" (off by default), "derleme hata verirse AI ile onar"
 * (on), and the model and thinking level that write the document: null
 * leaves them to the worker (its .env model, the model's own level).
 */
export const AutomationOptionsSchema = z.object({
  validate: z.boolean().catch(false).default(false),
  repair: z.boolean().catch(true).default(true),
  model: z.string().max(120).regex(AUTOMATION_MODEL_PATTERN).nullable().catch(null).default(null),
  effort: ReasoningEffortSchema.nullable().catch(null).default(null),
});
export type AutomationOptions = z.infer<typeof AutomationOptionsSchema>;

// ----------------------------------------------------------------------------
// What a job reads (automation_jobs.input), as the queue RPCs store it.
// ----------------------------------------------------------------------------

export const NoteInputSchema = z.discriminatedUnion('type', [
  /** A PDF uploaded for this job into the automation bucket; removed once the note is clean. */
  z.object({ type: z.literal('upload'), path: z.string(), name: z.string(), bytes: z.number().nullable().default(null) }),
  /** A PDF already in the library; it stays there. */
  z.object({ type: z.literal('attachment'), id: z.string(), name: z.string(), bytes: z.number().nullable().default(null) }),
]);
export type NoteInput = z.infer<typeof NoteInputSchema>;

export const ExamSourceSchema = z.discriminatedUnion('type', [
  /** A cleaned note: its LaTeX source is what the exam is written from. */
  z.object({ type: z.literal('job'), id: z.string(), name: z.string(), pages: z.string().default('') }),
  /** A PDF of the library: its text (pdftotext), only `pages` when given. */
  z.object({
    type: z.literal('attachment'),
    id: z.string(),
    name: z.string(),
    pages: z.string().default(''),
    bytes: z.number().nullable().default(null),
    pageCount: z.number().nullable().default(null),
  }),
  /** A .pdf/.tex/.txt/.md uploaded for this exam. */
  z.object({
    type: z.literal('upload'),
    path: z.string(),
    name: z.string(),
    pages: z.string().default(''),
    bytes: z.number().nullable().default(null),
  }),
]);
export type ExamSource = z.infer<typeof ExamSourceSchema>;

export const ExamInputSchema = z.object({
  sources: z.array(ExamSourceSchema).min(1),
  /** "Bu isteğe özel mesaj": wins over the prompt's structure rules, never over LaTeX safety. */
  extra: z.string().default(''),
  /** The student's prompt when the job was asked for; null = the worker's default. */
  systemPrompt: z.string().nullable().default(null),
});
export type ExamInput = z.infer<typeof ExamInputSchema>;

export const PromptInputSchema = z.object({ current: z.string(), request: z.string() });
export type PromptInput = z.infer<typeof PromptInputSchema>;

// ----------------------------------------------------------------------------
// What a job reports (automation_jobs.progress / result).
// ----------------------------------------------------------------------------

/** The script's own "[2/3] API'ye gönderiliyor…" line. */
export const AutomationProgressSchema = z.object({
  step: z.number().int().nullable().default(null),
  total: z.number().int().nullable().default(null),
  label: z.string().default(''),
  at: z.string().nullable().default(null),
});
export type AutomationProgress = z.infer<typeof AutomationProgressSchema>;

/** OpenRouter usage summed over the job's calls (UsageTotals in the scripts). */
export const AutomationUsageSchema = z.object({
  calls: z.number().int().min(0).default(0),
  promptTokens: z.number().int().min(0).default(0),
  completionTokens: z.number().int().min(0).default(0),
  /** Dollars, when the provider reported it. */
  cost: z.number().min(0).nullable().default(null),
});
export type AutomationUsage = z.infer<typeof AutomationUsageSchema>;

/** Questions found in the exam ("Q1 [20 pts] (Difficulty: Medium)"), as log_exam_structure counts them. */
export const ExamStructureSchema = z.object({
  questions: z.number().int().min(0),
  totalPoints: z.number().min(0),
  distribution: z.record(z.string(), z.number().int().min(0)).default({}),
  points: z.array(z.object({ number: z.number().int(), points: z.number(), difficulty: z.string() })).max(60).default([]),
});
export type ExamStructure = z.infer<typeof ExamStructureSchema>;

/** A note or an exam: the PDF built, and how. */
export const BuildResultSchema = z.object({
  /** Pages of the built PDF. */
  pages: z.number().int().min(0).nullable().default(null),
  /** Compiled without a single LaTeX error. */
  clean: z.boolean().default(false),
  /** LaTeX errors left in the PDF that was kept (it was the best attempt). */
  errors: z.number().int().min(0).default(0),
  /** The first of them, to show without opening the log. */
  firstErrors: z.array(z.string().max(300)).max(6).default([]),
  /** Pages of the handwritten PDF (notes). */
  sourcePages: z.number().int().min(0).nullable().default(null),
  structure: ExamStructureSchema.nullable().default(null),
  usage: AutomationUsageSchema.nullable().default(null),
  elapsedMs: z.number().int().min(0).nullable().default(null),
});
export type BuildResult = z.infer<typeof BuildResultSchema>;

/** "AI ile değiştir": the revised prompt, waiting for the student to look at the difference. */
export const PromptResultSchema = z.object({
  prompt: z.string().min(1).max(60_000),
  added: z.number().int().min(0).default(0),
  removed: z.number().int().min(0).default(0),
  usage: AutomationUsageSchema.nullable().default(null),
  elapsedMs: z.number().int().min(0).nullable().default(null),
});
export type PromptResult = z.infer<typeof PromptResultSchema>;

/** What a worker reports about itself at start (automation_workers.info). */
export const WorkerInfoSchema = z.object({
  version: z.string().nullable().catch(null).default(null),
  python: z.string().nullable().catch(null).default(null),
  platform: z.string().nullable().catch(null).default(null),
  latex: z.string().nullable().catch(null).default(null),
  pdftotext: z.boolean().catch(false).default(false),
  poppler: z.boolean().catch(false).default(false),
  apiKey: z.boolean().catch(false).default(false),
  noteModel: z.string().nullable().catch(null).default(null),
  examModel: z.string().nullable().catch(null).default(null),
  validatorModel: z.string().nullable().catch(null).default(null),
  /** Job kinds this machine can run; a kind missing here waits for another worker. */
  kinds: z.array(z.string()).catch([]).default([]),
  /** Problems to fix on the machine, in the scripts' words: [{problem, fix}]. */
  problems: z
    .array(z.object({ problem: z.string(), fix: z.string().nullable().default(null) }))
    .catch([])
    .default([]),
  drive: z.boolean().catch(false).default(false),
  watchFolder: z.boolean().catch(false).default(false),
});
export type WorkerInfo = z.infer<typeof WorkerInfoSchema>;

/** The worker's built-in prompts (automation_workers.defaults). */
export const WorkerDefaultsSchema = z.object({
  examPrompt: z.string().nullable().catch(null).default(null),
  notePrompt: z.string().nullable().catch(null).default(null),
});
export type WorkerDefaults = z.infer<typeof WorkerDefaultsSchema>;

// ----------------------------------------------------------------------------
// The worker's Edge Function: POST /functions/v1/note-automation.
// ----------------------------------------------------------------------------

/** What a job writes back: the PDF goes to the library, the rest stays with the job. */
export const AUTOMATION_OUTPUT_ROLES = ['pdf', 'tex', 'log'] as const;
export const AutomationOutputRoleSchema = z.enum(AUTOMATION_OUTPUT_ROLES);
export type AutomationOutputRole = z.infer<typeof AutomationOutputRoleSchema>;

/** Largest file of each role: the library's 20 MB a file; a LaTeX source or log is text. */
export const AUTOMATION_OUTPUT_MAX_BYTES: Record<AutomationOutputRole, number> = {
  pdf: 20 * 1024 * 1024,
  tex: 10 * 1024 * 1024,
  log: 10 * 1024 * 1024,
};
/** The automation bucket's per-file limit: a phone's scan of a long lecture. */
export const AUTOMATION_INPUT_MAX_BYTES = 50 * 1024 * 1024;
/** What a student's automation folder may hold (the storage policy's 500 MB). */
export const AUTOMATION_SPACE_BYTES = 500 * 1024 * 1024;

export const AutomationRequestSchema = z.discriminatedUnion('action', [
  /** The oldest queued job of these kinds, with links to download what it reads. */
  z.object({ action: z.literal('claim'), kinds: z.array(AutomationJobKindSchema).min(1).max(3) }),
  /** Links to upload the job's outputs to, one per role. */
  z.object({
    action: z.literal('upload'),
    jobId: z.uuid(),
    files: z
      .array(z.object({ role: AutomationOutputRoleSchema, bytes: z.number().int().min(1) }))
      .min(1)
      .max(3),
  }),
  /** The job's end. Outputs it uploaded are found where `upload` said; a PDF goes to the library. */
  z.object({
    action: z.literal('finish'),
    jobId: z.uuid(),
    status: z.enum(['done', 'failed', 'canceled']),
    error: z.string().max(2000).nullable().default(null),
    result: z.record(z.string(), z.unknown()).nullable().default(null),
  }),
  /** A PDF the worker found in its watch_folder/: a note job of its own, already running. */
  z.object({
    action: z.literal('submit'),
    name: z.string().min(1).max(200),
    bytes: z.number().int().min(1).max(AUTOMATION_INPUT_MAX_BYTES),
    options: AutomationOptionsSchema.optional(),
  }),
]);
export type AutomationRequest = z.infer<typeof AutomationRequestSchema>;

/** A file the worker downloads for a job. `url` is a path on the project (start: /storage/v1/…). */
export const AutomationJobFileSchema = z.object({
  /** "input" for a note, "source-1"… for an exam's sources, in their order. */
  key: z.string(),
  name: z.string(),
  url: z.string(),
  bytes: z.number().nullable(),
  /** PDF page range for the exam ("51-80, 95"); empty = every page. */
  pages: z.string(),
});
export type AutomationJobFile = z.infer<typeof AutomationJobFileSchema>;

export const AutomationClaimedJobSchema = z.object({
  id: z.uuid(),
  kind: AutomationJobKindSchema,
  title: z.string(),
  attempt: z.number().int(),
  options: AutomationOptionsSchema,
  files: z.array(AutomationJobFileSchema),
  /** Where the result will be filed, for the log. */
  place: z.object({ course: z.string().nullable(), topic: z.string().nullable() }),
  /** exam */
  extra: z.string().nullable(),
  systemPrompt: z.string().nullable(),
  /** prompt */
  current: z.string().nullable(),
  request: z.string().nullable(),
});
export type AutomationClaimedJob = z.infer<typeof AutomationClaimedJobSchema>;

export const AutomationClaimResponseSchema = z.object({ job: AutomationClaimedJobSchema.nullable() });
export type AutomationClaimResponse = z.infer<typeof AutomationClaimResponseSchema>;

export const AutomationUploadResponseSchema = z.object({
  uploads: z.array(z.object({ role: AutomationOutputRoleSchema, url: z.string() })),
});
export type AutomationUploadResponse = z.infer<typeof AutomationUploadResponseSchema>;

export const AutomationFinishResponseSchema = z.object({
  status: AutomationJobStatusSchema,
  attachmentId: z.uuid().nullable(),
  /** Set when the PDF could not be filed where the job asked (a full topic): filed one level up instead. */
  notice: z.string().nullable(),
});
export type AutomationFinishResponse = z.infer<typeof AutomationFinishResponseSchema>;

export const AutomationSubmitResponseSchema = z.object({
  job: AutomationClaimedJobSchema,
  /** Where the PDF goes, so the site keeps it for "Tekrar dene". */
  upload: z.string(),
});
export type AutomationSubmitResponse = z.infer<typeof AutomationSubmitResponseSchema>;
