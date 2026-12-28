// Direct document rendering & file upload MCP tools (SARTNAME 1.4, KARARLAR #4):
//   - render_document: Markdown or academic LaTeX subset → DejaVu+MathJax A4 PDF
//     (+ optional .md/.tex source), named per KLASOR_YAPISI.md, stored in the
//     student's library with topic/task/course/exam link and FileRole.
//   - upload_file: upload image/PDF/text/CSV/JSON/TeX (<= 1.5 MB) with strict
//     MIME↔extension validation and optional background OCR via file-text.ts.
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import {
  type BooxPageSize,
  BooxPageSizeSchema,
  PdfLayoutSchema,
} from '../_shared/contracts/assistant.contract.ts';
import { type FileRole, FileRoleSchema } from '../_shared/contracts/enums.contract.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { HttpError } from '../_shared/errors.ts';
import {
  FileTextStore,
  isImageMime,
  isTextMime,
  readStoredFile,
  sha256Hex,
} from '../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import { runInBackground } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { documentDate, readBooxPageSize } from '../assistant-chat/artifacts.ts';
import {
  LatexSubsetError,
  latexSubsetToMarkdown,
  validateMarkdownForRender,
} from '../assistant-chat/outside/latex-subset.ts';
import { renderPdf } from '../assistant-chat/outside/pdf.ts';
import { McpToolError } from './errors.ts';
import type { CallScope } from './run.ts';
import { basePlan, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';

const LIBRARY_BUCKET = 'attachments';
const MAX_PDF_BYTES = 20 * 1024 * 1024;
/** Maximum raw decoded size for `upload_file` (1.5 MiB). */
export const MAX_UPLOAD_BYTES = 1_572_864;

export const ALLOWED_UPLOAD_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/markdown',
  'text/plain',
  'text/csv',
  'application/json',
  'text/x-tex',
  'application/x-tex',
] as const;

export type UploadMime = (typeof ALLOWED_UPLOAD_MIMES)[number];

const MIME_EXTENSIONS: Record<UploadMime, readonly string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
  'text/markdown': ['md', 'markdown'],
  'text/plain': ['txt'],
  'text/csv': ['csv'],
  'application/json': ['json'],
  'text/x-tex': ['tex'],
  'application/x-tex': ['tex'],
};

const CANONICAL_EXT: Record<UploadMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/markdown': 'md',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'text/x-tex': 'tex',
  'application/x-tex': 'tex',
};

const DOC_KINDS = ['worksheet', 'formula_sheet', 'summary', 'mock_exam', 'notes', 'exam', 'homework', 'other'] as const;
export type RenderDocKind = (typeof DOC_KINDS)[number];

const KIND_FILE_TOKEN: Record<RenderDocKind, string> = {
  worksheet: 'Calisma_Kagidi',
  formula_sheet: 'Formul_Kagidi',
  summary: 'Ozet',
  mock_exam: 'Deneme',
  notes: 'Not',
  exam: 'Sinav',
  homework: 'Odev',
  other: 'Belge',
};

const KIND_SUBTITLE_TR: Record<RenderDocKind, string> = {
  worksheet: 'Çalışma kâğıdı',
  formula_sheet: 'Formül kâğıdı',
  summary: 'Konu özeti',
  mock_exam: 'Deneme sınavı',
  notes: 'Ders notu',
  exam: 'Sınav',
  homework: 'Ödev',
  other: 'Belge',
};

const KIND_SUBTITLE_EN: Record<RenderDocKind, string> = {
  worksheet: 'Worksheet',
  formula_sheet: 'Formula sheet',
  summary: 'Summary',
  mock_exam: 'Mock exam',
  notes: 'Notes',
  exam: 'Exam',
  homework: 'Homework',
  other: 'Document',
};

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

/** Maps semantic FileRole / RenderDocKind to the library's `attachments.category` taxonomy. */
export function categoryForRole(role: FileRole, kind?: RenderDocKind): string {
  switch (role) {
    case 'past_exam':
    case 'answer_key':
      return 'exam';
    case 'homework':
    case 'student_work':
      return 'homework';
    case 'lecture':
    case 'recitation':
      return 'lecture';
    case 'study_material':
      if (kind === 'mock_exam' || kind === 'exam') return 'exam';
      if (kind === 'worksheet' || kind === 'homework') return 'homework';
      if (kind === 'formula_sheet' || kind === 'summary') return 'summary';
      return 'summary';
    case 'other':
      return 'other';
  }
}

/** Sanitizes one filename segment per KLASOR_YAPISI.md: underscores instead of spaces, no path chars. */
function cleanFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');
}

/**
 * Generates a KLASOR_YAPISI.md base filename (`DERS_Konu_Tür`, underscores instead of spaces).
 * Strips any caller-supplied `.pdf`/`.md`/`.tex` extension so `.pdf` and source extensions append cleanly.
 */
export function buildDocumentFileName(input: {
  fileName?: string | null;
  courseCode?: string | null;
  courseName?: string | null;
  topicTitle?: string | null;
  title?: string | null;
  kind?: RenderDocKind;
}): string {
  if (input.fileName && input.fileName.trim()) {
    const withoutExt = input.fileName.trim().replace(/\.(pdf|md|tex)$/i, '');
    const clean = cleanFileSegment(withoutExt).slice(0, 120);
    if (clean) return clean;
  }
  const courseRaw = (input.courseCode ?? '').trim().replace(/\s+/g, '') || (input.courseName ?? '').trim();
  const courseSeg = cleanFileSegment(courseRaw).slice(0, 24);
  const subjectSeg = cleanFileSegment(input.topicTitle ?? input.title ?? '').slice(0, 64);
  const kindSeg = KIND_FILE_TOKEN[input.kind ?? 'summary'];
  const parts = [courseSeg, subjectSeg, kindSeg].filter(Boolean);
  return (parts.join('_') || 'Belge').slice(0, 120);
}

/** Strictly decodes a base64 payload (ignoring whitespace) into raw bytes. */
export function decodeBase64Strict(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new McpToolError('INVALID_PARAMS', 'Geçersiz base64 içeriği (contentBase64).');
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface ValidatedUpload {
  fileName: string;
  extension: string;
  mimeType: UploadMime;
  bytes: Uint8Array;
  textContent: string | null;
}

/** Validates MIME allowlist, extension↔MIME consistency, payload choice and the 1.5 MB raw byte cap. */
export function validateUploadInput(input: {
  fileName: string;
  mimeType: string;
  contentBase64?: string;
  text?: string;
}): ValidatedUpload {
  const hasB64 = input.contentBase64 !== undefined;
  const hasText = input.text !== undefined;
  if (hasB64 === hasText) {
    throw new McpToolError(
      'INVALID_PARAMS',
      'Tam olarak biri verilmelidir: ikili dosyalar için `contentBase64` veya metin dosyaları için `text`.',
    );
  }

  const mime = input.mimeType.split(';')[0]!.trim().toLowerCase();
  if (!(ALLOWED_UPLOAD_MIMES as readonly string[]).includes(mime)) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `İzin verilmeyen MIME türü: "${input.mimeType}". İzinliler: ${ALLOWED_UPLOAD_MIMES.join(', ')}.`,
      { details: { mimeType: input.mimeType, allowedMimes: ALLOWED_UPLOAD_MIMES } },
    );
  }
  const allowedMime = mime as UploadMime;

  const baseName = input.fileName.trim().replace(/^.*[/\\]/, '');
  if (!baseName || baseName.includes('\0') || /[\x00-\x1f\x7f]/.test(baseName)) {
    throw new McpToolError('INVALID_PARAMS', 'Geçersiz dosya adı (fileName).');
  }
  const dot = baseName.lastIndexOf('.');
  const ext = dot > 0 ? baseName.slice(dot + 1).toLowerCase() : '';
  const validExts = MIME_EXTENSIONS[allowedMime];
  if (!ext || !validExts.includes(ext)) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `Dosya uzantısı (.${ext || 'yok'}) ile MIME türü (${allowedMime}) uyuşmuyor; beklenen uzantı: ${validExts.map((e) => `.${e}`).join(' / ')}.`,
      { details: { fileName: baseName, extension: ext, mimeType: allowedMime, expectedExtensions: validExts } },
    );
  }

  let bytes: Uint8Array;
  let textContent: string | null = null;
  if (hasB64) {
    const raw = input.contentBase64!;
    // Fast pre-check before allocating decoded buffer (~4/3 expansion + whitespace tolerance)
    const strippedLen = raw.replace(/\s+/g, '').length;
    const estBytes = Math.floor((strippedLen * 3) / 4);
    if (estBytes > MAX_UPLOAD_BYTES + 4) {
      throw new McpToolError(
        'FILE_TOO_LARGE',
        `Dosya 1,5 MB (${MAX_UPLOAD_BYTES} bayt) sınırını aşıyor.`,
        { details: { limitBytes: MAX_UPLOAD_BYTES, actualBytes: estBytes } },
      );
    }
    bytes = decodeBase64Strict(raw);
    if (isTextMime(allowedMime)) {
      textContent = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  } else {
    if (!isTextMime(allowedMime)) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `${allowedMime} ikili bir dosya türüdür; \`text\` yerine \`contentBase64\` kullan.`,
      );
    }
    textContent = input.text!;
    bytes = new TextEncoder().encode(textContent);
  }

  if (bytes.byteLength === 0) {
    throw new McpToolError('INVALID_PARAMS', 'Boş dosya (0 bayt) yüklenemez.');
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new McpToolError(
      'FILE_TOO_LARGE',
      `Dosya 1,5 MB (${MAX_UPLOAD_BYTES} bayt) sınırını aşıyor (${bytes.byteLength} bayt).`,
      { details: { limitBytes: MAX_UPLOAD_BYTES, actualBytes: bytes.byteLength } },
    );
  }

  return {
    fileName: baseName,
    extension: CANONICAL_EXT[allowedMime],
    mimeType: allowedMime,
    bytes,
    textContent,
  };
}

interface ResolvedPlacement {
  courseId: string | null;
  topicId: string | null;
  taskId: string | null;
  examId: string | null;
  courseCode: string | null;
  courseName: string | null;
  topicTitle: string | null;
}

/** Resolves optional topic/task/course/exam handles into verified DB placement + naming metadata. */
async function resolvePlacement(
  scope: CallScope,
  handlesInput: { topic?: string; task?: string; course?: string; exam?: string },
  requireAny: boolean,
): Promise<ResolvedPlacement> {
  const { handles, user } = scope.ctx;
  let topicId = handlesInput.topic ? handles.idOf(handlesInput.topic, 'K') : null;
  const taskId = handlesInput.task ? handles.idOf(handlesInput.task, 'T') : null;
  let courseId = handlesInput.course ? handles.idOf(handlesInput.course, 'D') : null;
  const examId = handlesInput.exam ? handles.idOf(handlesInput.exam, 'S') : null;

  if (handlesInput.topic && !topicId) throw new McpToolError('NOT_FOUND', `${handlesInput.topic} konusu bulunamadı.`);
  if (handlesInput.task && !taskId) throw new McpToolError('NOT_FOUND', `${handlesInput.task} görevi bulunamadı.`);
  if (handlesInput.course && !courseId) throw new McpToolError('NOT_FOUND', `${handlesInput.course} dersi bulunamadı.`);
  if (handlesInput.exam && !examId) throw new McpToolError('NOT_FOUND', `${handlesInput.exam} sınavı bulunamadı.`);

  if (requireAny && !topicId && !taskId && !courseId && !examId) {
    throw new McpToolError(
      'INVALID_PARAMS',
      'En az bir bağ zorunludur: `topic` (K…), `task` (T…), `course` (D…) veya `exam` (S…) ver.',
    );
  }

  if (taskId) {
    const { data: task, error } = await user.from('tasks').select('id, topic_id').eq('id', taskId).maybeSingle();
    if (error) throw dbError('load task', error);
    if (!task) throw new McpToolError('NOT_FOUND', 'Görev bulunamadı.');
    if (topicId && task.topic_id !== topicId) {
      throw new McpToolError('INVALID_PARAMS', 'Verilen görev (task) seçilen konuya (topic) ait değil.');
    }
    topicId = task.topic_id;
  }

  let topicTitle: string | null = null;
  if (topicId) {
    const { data: topic, error } = await user.from('topics').select('id, title, course_id').eq('id', topicId).maybeSingle();
    if (error) throw dbError('load topic', error);
    if (!topic) throw new McpToolError('NOT_FOUND', 'Konu bulunamadı.');
    topicTitle = topic.title;
    if (courseId && topic.course_id !== courseId) {
      throw new McpToolError('INVALID_PARAMS', 'Verilen konu (topic) seçilen derse (course) ait değil.');
    }
    courseId = topic.course_id;
  }

  if (examId) {
    const { data: exam, error } = await user.from('exams').select('id, course_id').eq('id', examId).maybeSingle();
    if (error) throw dbError('load exam', error);
    if (!exam) throw new McpToolError('NOT_FOUND', 'Sınav bulunamadı.');
    if (courseId && exam.course_id !== courseId) {
      throw new McpToolError('INVALID_PARAMS', 'Verilen sınav (exam) seçilen derse (course) ait değil.');
    }
    if (!courseId) courseId = exam.course_id;
  }

  let courseCode: string | null = null;
  let courseName: string | null = null;
  if (courseId) {
    const { data: course, error } = await user.from('courses').select('id, code, name').eq('id', courseId).maybeSingle();
    if (error) throw dbError('load course', error);
    if (!course) throw new McpToolError('NOT_FOUND', 'Ders bulunamadı.');
    courseCode = course.code;
    courseName = course.name;
  }

  return { courseId, topicId, taskId, examId, courseCode, courseName, topicTitle };
}

async function ensureQuota(scope: CallScope, incomingBytes: number): Promise<void> {
  const { service, userId } = scope.ctx;
  const { data: used, error } = await service.rpc('attachment_bytes_used', { p_user: userId });
  if (error) throw dbError('read attachment usage', error);
  const current = typeof used === 'number' ? used : 0;
  if (current + incomingBytes > ATTACHMENT_QUOTA_BYTES) {
    throw new McpToolError(
      'FILE_TOO_LARGE',
      `Ek alanın (${ATTACHMENT_QUOTA_LABEL}) dolu; eski ekleri silerek yer açabilirsin.`,
      { details: { limitBytes: ATTACHMENT_QUOTA_BYTES, usedBytes: current, incomingBytes } },
    );
  }
}

// ---------------------------------------------------------------------------
// 1.4 render_document
// ---------------------------------------------------------------------------
const renderDocument = tool({
  name: 'render_document',
  description:
    'Compile Markdown or an academic LaTeX subset into a printable PDF (DejaVu Turkish fonts + MathJax formulas) and ' +
    'save it in the student\'s library tied to at least one of topic (K…), task (T…), course (D…) or exam (S…). ' +
    'Supports `layout: "standard"` (compact A4, answer key moved to end) and `layout: "boox"` (e-ink tablet: one question ' +
    'per page with solving space underneath, answer key as a separate section at the end; uses the student\'s profile ' +
    'boox_page_size A4/A5/Letter unless `pageSize` overrides it). On compile errors returns RENDER_FAILED with the 1-based ' +
    'line number and writes nothing. Optionally keeps the .md/.tex source (keepSource, default true).',
  input: z.object({
    title: z.string().trim().min(1).max(200).describe('Document title displayed in the PDF header.'),
    source: z.string().min(1).max(200_000).describe('Document body in Markdown or academic LaTeX subset.'),
    format: z.enum(['markdown', 'latex']).default('markdown').describe('Input format: markdown (default) or latex (subset).'),
    kind: z.enum(DOC_KINDS).default('summary').describe('Document kind for subtitle and default filename suffix.'),
    role: FileRoleSchema.default('study_material').describe('Semantic library role (default study_material).'),
    layout: PdfLayoutSchema
      .default('standard')
      .describe('Page layout: "standard" (compact, answer key at end) or "boox" (1 question per page + solving space + end answer key).'),
    pageSize: BooxPageSizeSchema
      .optional()
      .describe('Optional page size (A4, A5, Letter). Defaults to the student\'s profile boox_page_size for layout:"boox", or A4 for standard.'),
    language: z.enum(['tr', 'en']).default('tr').describe('Document language (tr or en).'),
    keepSource: z.boolean().default(true).describe('Also keep the .md or .tex source in the library alongside the PDF (default true).'),
    fileName: z.string().trim().min(1).max(140).optional().describe('Optional base filename (spaces become underscores); defaults to DERS_Konu_Tür.'),
    topic: handle('Topic handle (K…) to attach to.').optional(),
    task: handle('Task handle (T…) to attach to.').optional(),
    course: handle('Course handle (D…) to attach to.').optional(),
    exam: handle('Exam handle (S…) to attach to.').optional(),
    requestId: requestIdField(),
  }),
  annotations: { title: 'PDF belge üret', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`📄 PDF üretildi: ${args.title}`, `PDF üretildi: ${args.title}`, args.title),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { service, userId, handles } = scope.ctx;
    const place = await resolvePlacement(
      scope,
      { topic: args.topic, task: args.task, course: args.course, exam: args.exam },
      true,
    );

    // 1. Validate & convert source BEFORE touching storage or DB (zero partial files on failure).
    let markdown: string;
    try {
      if (args.format === 'latex') {
        markdown = latexSubsetToMarkdown(args.source).markdown;
      } else {
        validateMarkdownForRender(args.source);
        markdown = args.source;
      }
    } catch (error) {
      if (error instanceof LatexSubsetError) {
        throw new McpToolError('RENDER_FAILED', error.message, {
          details: { line: error.line, format: args.format },
          cause: error,
        });
      }
      throw new McpToolError(
        'RENDER_FAILED',
        `Belge derlenemedi: ${error instanceof Error ? error.message : String(error)}`,
        { details: { format: args.format }, cause: error },
      );
    }

    const subtitleKind = (args.language === 'en' ? KIND_SUBTITLE_EN : KIND_SUBTITLE_TR)[args.kind];
    const subtitle = [APP_NAME, subtitleKind, place.topicTitle ?? place.courseName, documentDate(new Date(), args.language)]
      .filter(Boolean)
      .join(' · ');

    const pageSize: BooxPageSize =
      args.pageSize ?? (args.layout === 'boox' ? await readBooxPageSize(service, userId) : 'A4');

    let pdfBytes: Uint8Array;
    let pageCount: number;
    try {
      pdfBytes = await renderPdf({
        title: args.title,
        subtitle,
        markdown,
        language: args.language,
        layout: args.layout,
        pageSize,
      });
      const loaded = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
      pageCount = loaded.getPageCount();
    } catch (error) {
      throw new McpToolError(
        'RENDER_FAILED',
        `PDF oluşturulamadı: ${error instanceof Error ? error.message : String(error)}`,
        { details: { format: args.format }, cause: error },
      );
    }

    if (pdfBytes.byteLength > MAX_PDF_BYTES) {
      throw new McpToolError(
        'FILE_TOO_LARGE',
        'Oluşturulan PDF 20 MB sınırını aşıyor.',
        { details: { limitBytes: MAX_PDF_BYTES, actualBytes: pdfBytes.byteLength } },
      );
    }

    const sourceBytes = args.keepSource ? new TextEncoder().encode(args.source) : null;
    await ensureQuota(scope, pdfBytes.byteLength + (sourceBytes?.byteLength ?? 0));

    const baseName = buildDocumentFileName({
      fileName: args.fileName,
      courseCode: place.courseCode,
      courseName: place.courseName,
      topicTitle: place.topicTitle,
      title: args.title,
      kind: args.kind,
    });
    const pdfFileName = `${baseName}.pdf`;
    const pdfId = crypto.randomUUID();
    const pdfPath = `${userId}/${pdfId}.pdf`;
    const pdfSha = await sha256Hex(pdfBytes);

    const { error: pdfUpErr } = await service.storage
      .from(LIBRARY_BUCKET)
      .upload(pdfPath, pdfBytes, { contentType: 'application/pdf', upsert: false });
    if (pdfUpErr) throw new HttpError('internal', 'Storage error during upload rendered PDF.', { cause: pdfUpErr });

    const category = categoryForRole(args.role, args.kind);
    const { error: pdfDbErr } = await service.from('attachments').insert({
      id: pdfId,
      user_id: userId,
      course_id: place.courseId,
      topic_id: place.topicId,
      task_id: place.taskId,
      exam_id: place.examId,
      kind: 'file',
      title: pdfFileName.slice(0, 200),
      storage_path: pdfPath,
      mime_type: 'application/pdf',
      size_bytes: pdfBytes.byteLength,
      origin: 'mcp',
      category,
      file_role: args.role,
      no_handwriting: true,
      content_sha256: pdfSha,
      page_count: pageCount,
    });
    if (pdfDbErr) {
      await service.storage.from(LIBRARY_BUCKET).remove([pdfPath]);
      if (pdfDbErr.code === '23514' || pdfDbErr.code === 'P0001') {
        throw new McpToolError('INVALID_PARAMS', pdfDbErr.message, { cause: pdfDbErr });
      }
      throw dbError('insert rendered PDF attachment', pdfDbErr);
    }

    const textStore = new FileTextStore(service, userId);
    await textStore.put(pdfSha, 'text', markdown, { pages: pageCount });

    let sourceFileHandle: string | null = null;
    let sourceFileName: string | null = null;
    if (sourceBytes && sourceBytes.byteLength > 0) {
      const srcExt = args.format === 'latex' ? 'tex' : 'md';
      const srcMime = args.format === 'latex' ? 'text/x-tex' : 'text/markdown';
      sourceFileName = `${baseName}.${srcExt}`;
      const srcId = crypto.randomUUID();
      const srcPath = `${userId}/${srcId}.${srcExt}`;
      const srcSha = await sha256Hex(sourceBytes);

      const { error: srcUpErr } = await service.storage
        .from(LIBRARY_BUCKET)
        .upload(srcPath, sourceBytes, { contentType: srcMime, upsert: false });
      if (srcUpErr) {
        await service.from('attachments').delete().eq('id', pdfId).eq('user_id', userId);
        await service.storage.from(LIBRARY_BUCKET).remove([pdfPath]);
        throw new HttpError('internal', 'Storage error during upload source file.', { cause: srcUpErr });
      }

      const { error: srcDbErr } = await service.from('attachments').insert({
        id: srcId,
        user_id: userId,
        course_id: place.courseId,
        topic_id: place.topicId,
        task_id: place.taskId,
        exam_id: place.examId,
        kind: 'file',
        title: sourceFileName.slice(0, 200),
        storage_path: srcPath,
        mime_type: srcMime,
        size_bytes: sourceBytes.byteLength,
        origin: 'mcp',
        category,
        file_role: args.role,
        no_handwriting: true,
        content_sha256: srcSha,
      });
      if (srcDbErr) {
        await service.storage.from(LIBRARY_BUCKET).remove([srcPath, pdfPath]);
        await service.from('attachments').delete().eq('id', pdfId).eq('user_id', userId);
        if (srcDbErr.code === '23514' || srcDbErr.code === 'P0001') {
          throw new McpToolError('INVALID_PARAMS', srcDbErr.message, { cause: srcDbErr });
        }
        throw dbError('insert rendered source attachment', srcDbErr);
      }
      await textStore.put(srcSha, 'text', args.source, { pages: null });
      sourceFileHandle = handles.of('E', srcId);
    }

    scope.ctx.invalidate.add('attachments');
    const pdfHandle = handles.of('E', pdfId);

    const lines = [
      `[${pdfHandle}] ${pdfFileName} oluşturuldu (${pageCount} sayfa, ${args.layout} / ${pageSize}, ${pdfBytes.byteLength} bayt, rol: ${args.role}).`,
      ...(sourceFileHandle && sourceFileName
        ? [`Kaynak dosya da saklandı: [${sourceFileHandle}] ${sourceFileName}.`]
        : []),
    ];

    return {
      text: lines.join('\n'),
      summary: `PDF üretildi: [${pdfHandle}] ${pdfFileName} (${pageCount} sayfa, ${args.layout}/${pageSize}).`,
      label: `📄 ${pdfFileName} (${pageCount} sayfa)`,
      structured: {
        file: pdfHandle,
        fileName: pdfFileName,
        pages: pageCount,
        sizeBytes: pdfBytes.byteLength,
        role: args.role,
        layout: args.layout,
        pageSize,
        ...(sourceFileHandle ? { sourceFile: sourceFileHandle, sourceFileName } : {}),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 1.4 upload_file
// ---------------------------------------------------------------------------
const uploadFile = tool({
  name: 'upload_file',
  description:
    'Upload a file (up to 1.5 MB raw bytes) into the student\'s library via base64 (`contentBase64`) or UTF-8 text (`text`). ' +
    'Allowed MIME types: image/jpeg, image/png, image/webp, application/pdf, text/markdown, text/plain, text/csv, ' +
    'application/json, text/x-tex, application/x-tex (extension must match MIME). Attach optionally to topic (K…), ' +
    'task (T…), course (D…) or exam (S…) with a semantic role. Set scan=true to queue background handwriting/OCR.',
  input: z.object({
    fileName: z.string().trim().min(3).max(180).describe('Filename including extension (e.g. "cozum.png", "notlar.md").'),
    mimeType: z.enum(ALLOWED_UPLOAD_MIMES).describe('Exact MIME type matching the file extension.'),
    contentBase64: z.string().optional().describe('Base64-encoded file bytes (mutually exclusive with `text`).'),
    text: z.string().optional().describe('UTF-8 text content for text/md/csv/json/tex files (mutually exclusive with `contentBase64`).'),
    title: z.string().trim().min(1).max(200).optional().describe('Optional display title in the library (defaults to fileName).'),
    role: FileRoleSchema.default('study_material').describe('Semantic library role (default study_material).'),
    topic: handle('Optional topic handle (K…).').optional(),
    task: handle('Optional task handle (T…).').optional(),
    course: handle('Optional course handle (D…).').optional(),
    exam: handle('Optional exam handle (S…).').optional(),
    scan: z.boolean().default(false).describe('true: queue background OCR/handwriting transcription for images or PDFs.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Dosya yükle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`📎 Dosya yüklendi: ${args.title ?? args.fileName}`, `Dosya yüklendi: ${args.fileName}`, args.title ?? args.fileName),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const validated = validateUploadInput({
      fileName: args.fileName,
      mimeType: args.mimeType,
      contentBase64: args.contentBase64,
      text: args.text,
    });

    const place = await resolvePlacement(
      scope,
      { topic: args.topic, task: args.task, course: args.course, exam: args.exam },
      false,
    );
    await ensureQuota(scope, validated.bytes.byteLength);

    const { service, userId, handles, env, settings } = scope.ctx;
    const id = crypto.randomUUID();
    const storagePath = `${userId}/${id}.${validated.extension}`;
    const sha = await sha256Hex(validated.bytes);

    let pageCount: number | null = null;
    if (validated.mimeType === 'application/pdf') {
      try {
        const doc = await PDFDocument.load(validated.bytes, { ignoreEncryption: true, updateMetadata: false });
        pageCount = doc.getPageCount();
      } catch {
        pageCount = null;
      }
    }

    const { error: upErr } = await service.storage
      .from(LIBRARY_BUCKET)
      .upload(storagePath, validated.bytes, { contentType: validated.mimeType, upsert: false });
    if (upErr) throw new HttpError('internal', 'Storage error during upload_file.', { cause: upErr });

    const displayTitle = (args.title ?? validated.fileName).replace(/\s+/g, ' ').trim().slice(0, 200);
    const { error: dbErr } = await service.from('attachments').insert({
      id,
      user_id: userId,
      course_id: place.courseId,
      topic_id: place.topicId,
      task_id: place.taskId,
      exam_id: place.examId,
      kind: 'file',
      title: displayTitle,
      storage_path: storagePath,
      mime_type: validated.mimeType,
      size_bytes: validated.bytes.byteLength,
      origin: 'mcp',
      category: categoryForRole(args.role),
      file_role: args.role,
      no_handwriting: !args.scan,
      content_sha256: sha,
      ...(pageCount !== null ? { page_count: pageCount } : {}),
    });
    if (dbErr) {
      await service.storage.from(LIBRARY_BUCKET).remove([storagePath]);
      if (dbErr.code === '23514' || dbErr.code === 'P0001') {
        throw new McpToolError('INVALID_PARAMS', dbErr.message, { cause: dbErr });
      }
      throw dbError('insert uploaded attachment', dbErr);
    }

    const textStore = new FileTextStore(service, userId);
    if (validated.textContent !== null) {
      await textStore.put(sha, 'text', validated.textContent, { pages: null });
    }

    const canScan = isImageMime(validated.mimeType) || validated.mimeType === 'application/pdf';
    let scanQueued = false;
    if (args.scan && canScan) {
      scanQueued = true;
      const bytesCopy = new Uint8Array(validated.bytes);
      runInBackground(
        readStoredFile(
          textStore,
          { bytes: bytesCopy, mimeType: validated.mimeType, filename: validated.fileName },
          {
            noHandwriting: false,
            allowOcr: true,
            llm: () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort),
          },
        ).catch((err) => {
          console.warn(
            JSON.stringify({
              event: 'upload_file_bg_ocr_failed',
              attachmentId: id,
              message: err instanceof Error ? err.message : String(err),
            }),
          );
        }),
      );
    }

    scope.ctx.invalidate.add('attachments');
    const fileHandle = handles.of('E', id);
    const scanNote = scanQueued ? ' El yazısı/OCR taraması arka planda başlatıldı.' : '';
    return {
      text: `[${fileHandle}] "${displayTitle}" kütüphaneye yüklendi (${validated.mimeType}, ${validated.bytes.byteLength} bayt, rol: ${args.role}).${scanNote}`,
      summary: `Dosya yüklendi: [${fileHandle}] ${displayTitle}`,
      label: `📎 ${displayTitle}`,
      structured: {
        file: fileHandle,
        title: displayTitle,
        fileName: validated.fileName,
        mimeType: validated.mimeType,
        sizeBytes: validated.bytes.byteLength,
        role: args.role,
        ...(pageCount !== null ? { pages: pageCount } : {}),
        scanQueued,
      },
    };
  },
});

export const DOC_TOOLS: readonly ToolDef[] = [renderDocument, uploadFile] as ToolDef[];
