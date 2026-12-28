// The tools an outside AI gets: everything Tekrar's study assistant can do,
// through the assistant's own tools. Their arguments are the assistant's own
// step fields where there is one (a plan preview, task changes, the mistake
// book), so the rules and the descriptions the assistant's model reads are
// the ones the outside AI reads too; ids are the thread's handles (D1, K4,
// T12, S1, H3, N1…), never raw uuids.
//
// Writing documents: the outside AI is the writer. create_quiz,
// create_study_material, create_flashcards and feynman_review called without
// `content` hand it the brief Tekrar's own writer would get — the topic's
// place in the syllabus, the mistake book, the lecturer's material, the
// kind's rules — and nothing is written; called again with `content`, the
// draft goes through the same code as the assistant's: topics checked, a
// mixed set put in A B C A B A order, the canvas opened, drafts kept for
// Kartlar. No model of Tekrar's is paid for it.
import { z } from 'zod';
import {
  AddWorkSchema,
  AssistantStepSchema,
  AssistantTaskChangesSchema,
  BooxPageSizeSchema,
  CanvasArtifactSchema,
  type CardOp,
  CardOpSchema,
  type CheckinProposal,
  type ContextRef,
  EMPTY_TASK_CHANGES,
  FeynmanReviewDraftSchema,
  McpStudyMaterialDraftSchema,
  type MemoryUpdatesCard,
  type MistakeProposalItem,
  type MistakeTag,
  MistakeTagSchema,
  PdfLayoutSchema,
  QuizAnswerSchema,
  QuizArtifactSchema,
  QuizDraftSchema,
  type ResearchReportArtifact,
  StateSectionSchema,
  TelemetryViewSchema,
  type WebSource,
} from '../_shared/contracts/assistant.contract.ts';
import { CustomWorkKindSchema } from '../_shared/contracts/daily-checkin.contract.ts';
import { FlashcardDraftSchema } from '../_shared/contracts/cards.contract.ts';
import { APP, APP_NAME } from '../_shared/domain/app-name.ts';
import { findSimilarMistakes, roundPoints } from '../_shared/domain/attempts.ts';
import { diffInDays } from '../_shared/domain/dates.ts';
import { normaliseHandoffCode } from '../_shared/domain/outside-ai.ts';
import { replaceRefTags, REF_TAG_PREFIX } from '../_shared/domain/ref-tags.ts';
import { HttpError } from '../_shared/errors.ts';
import { isImageMime, toBase64 } from '../_shared/files/file-text.ts';
import { neutraliseTags, promptAttribute } from '../_shared/llm/guards.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { addQuizMistakes, examSaveTarget, recordQuizResult, saveArtifact } from '../assistant-chat/artifacts.ts';
import { cardAction } from '../assistant-chat/cards.ts';
import type { ThreadHandles } from '../assistant-chat/handles.ts';
import { buildTurnPrompt } from '../assistant-chat/prompt.ts';
import { quizNotesText } from '../assistant-chat/quiz-notes.ts';
import { readQuestionFiles } from '../assistant-chat/reading.ts';
import { setExamScopes, setTermWeeks } from '../assistant-chat/tools/exam-scope.ts';
import { runFeynmanReview } from '../assistant-chat/tools/feynman.ts';
import { runFlashcards } from '../assistant-chat/tools/flashcards.ts';
import { runMaterials } from '../assistant-chat/tools/materials.ts';
import { manageDirectives, manageMemories } from '../assistant-chat/tools/notebook.ts';
import { readNotes } from '../assistant-chat/tools/notes.ts';
import { previewPlans } from '../assistant-chat/tools/plan-preview.ts';
import { executeTaskChanges } from '../assistant-chat/tools/task-changes.ts';
import { diffFromPlanDiffCard, formatTaskDiff } from '../assistant-chat/tools/task-diff.ts';
import { runTelemetry } from '../assistant-chat/tools/telemetry.ts';
import { EMPTY_DIRECTIVES } from '../generate-weekly-plan/directives.ts';
import { triggerCalendarSyncInBackground } from '../google-calendar-sync/sync.ts';
import { isValidIsoDate, resolveDayParam, resolveDueInDays } from './dates.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import {
  extractPdfPageImages,
  filterTextByPages,
  IMAGE_UNAVAILABLE_WARNING_CODE,
  MAX_IMAGE_LONG_EDGE_PX,
  MAX_READ_FILE_IMAGE_PAGES,
  MAX_RETURNED_IMAGE_BYTES,
  parsePageSpec,
  pdfPageCount,
  previewStoragePath,
  readImageDimensions,
} from './file-images.ts';
import { resolvePermanentId } from './permanent-handles.ts';
import { parseCardRef, renderCard } from './render.ts';
import { capabilitiesOf, type CallImageBlock, type CallOutcome, type CallPlan, type CallScope, liveUrl } from './run.ts';
import { basePlan, dayField, handle, joined, requestIdField, tool, type ToolDef } from './tool-def.ts';
import { MAS_TOOLS } from './mas/index.ts';
import { revertMasUndoBatch } from './mas/undo.ts';
import { AGENT_FILE_TOOLS } from './tools-agent-files.ts';
import { ASSESSMENT_TOOLS } from './tools-assessment.ts';
import { AUTONOMOUS_TOOLS } from './tools-autonomous.ts';
import { DOC_TOOLS } from './tools-docs.ts';
import { EXAM_TOPIC_TOOLS } from './tools-exams-topics.ts';
import { LIBRARY_TOOLS } from './tools-library.ts';
import { LOOP_TOOLS } from './tools-loop.ts';
import { PATTERNS_BANK_TOOLS } from './tools-patterns-bank.ts';
import { RESULT_TOOLS } from './tools-results.ts';
import { SCHEDULE_CALENDAR_TOOLS } from './tools-schedule.ts';
import { SCHOOL_TOOLS } from './tools-school.ts';
import { STUDY_TIME_TOOLS } from './tools-study-time.ts';

export type { ToolAnnotations, ToolDef } from './tool-def.ts';

const step = AssistantStepSchema.shape;

/** The handles of one kind a call names, resolved now; the unknown ones are said in the answer. */
function refsOf(handles: ThreadHandles, entries: readonly [ContextRef['kind'], string | null | undefined][]): ContextRef[] {
  const prefixOf = REF_TAG_PREFIX as Record<ContextRef['kind'], string>;
  const out: ContextRef[] = [];
  for (const [kind, value] of entries) {
    if (!value) continue;
    const id = handles.idOf(value, prefixOf[kind] as Parameters<ThreadHandles['idOf']>[1]);
    if (id && !out.some((ref) => ref.id === id)) out.push({ kind, id });
  }
  return out;
}

/** The brief a writer gathered for the outside AI, when the call came without its content. */
function briefOf(scope: CallScope, toolName: string): CallOutcome | null {
  const asked = scope.ctx.outside?.asked ?? [];
  if (asked.length === 0) return null;
  const brief = asked[0]!;
  return {
    text: [
      `# Yazım talimatı (${toolName})`,
      `Henüz hiçbir şey yazılmadı. Bu belgeyi sen yazacaksın: aşağıdaki talimat ${APP.of} kendi yazarına verilecek olanın aynısı — öğrencinin izlencedeki yeri, hata defteri, hocanın materyali ve türün kuralları.`,
      `Yazdıktan sonra ${toolName} aracını AYNI argümanlarla, \`content\` alanını da doldurarak yeniden çağır (biçimi bu aracın girdi şemasında). Belgeyi sohbete yazma; ${APP_NAME} tuvalde açar.`,
      '',
      '## Kurallar',
      brief.system,
      '',
      '## Öğrenci ve kaynak',
      brief.user,
    ].join('\n'),
    label: `${toolName}: yazım talimatı hazırlandı`,
  };
}

/** Whether a document call carries its content: only then is anything shown in Tekrar. */
const drafted = (content: unknown): boolean => content !== undefined && content !== null;

// ---------------------------------------------------------------------------
// Session identity (K9) and reading
// ---------------------------------------------------------------------------
const beginSession = tool({
  name: 'begin_session',
  description:
    'Identify this MCP session at the start of a conversation or scheduled job (kind: chat or scheduled, optional label) and ' +
    `retrieve metadata about the previous session. Call this once right after connecting so ${APP_NAME} attributes writes properly ` +
    'and tracks continuity across sessions. Do NOT call repeatedly inside the same session.',
  input: z.object({
    kind: z.enum(['chat', 'scheduled']).describe('chat: interactive conversation with the student; scheduled: automated job.'),
    label: z.string().trim().min(1).max(120).optional().describe('Short label for this session (e.g. "Sabah plan kontrolü").'),
  }),
  annotations: { title: 'Oturumu başlat', readOnlyHint: false, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => ({ ...basePlan(null, `Oturum başladı (${args.kind})`), light: true }),
  async run(scope, args) {
    const { store, session } = scope.deps;
    const label = args.label?.trim() || null;
    const { session: updated, lastSession } = await store.beginSession(session.id, args.kind, label);
    session.actorKind = updated.actorKind;
    session.actorLabel = updated.actorLabel;
    session.begunAt = updated.begunAt;
    const prevLine = lastSession
      ? `Önceki oturum: ${lastSession.kind}${lastSession.label ? ` ("${lastSession.label}")` : ''}, son etkinlik ${lastSession.at}.`
      : 'Önceki oturum kaydı yok.';
    return {
      text: `Oturum kimliği kaydedildi: ${updated.actorKind}${updated.actorLabel ? ` ("${updated.actorLabel}")` : ''}. ${prevLine}`,
      structured: {
        session: {
          id: updated.id,
          actorKind: updated.actorKind,
          label: updated.actorLabel,
          begunAt: updated.begunAt,
        },
        lastSession,
      },
    };
  },
});

const getState = tool({
  name: 'get_state',
  description:
    `Read the student's study state in ${APP_NAME}: courses (D), exams and what they cover (S), the -10…+14 day CALENDAR ` +
    '(daysAhead), each day\'s budget and free minutes, tasks near today (T), topics with their review loop (K), open ' +
    'mistakes (H), standing plan rules (P), notes by title (N), memory (M) and the library files (E). Every row ' +
    'is named by a permanent handle (e.g. Tb3f91a2c) that stays the same across conversations: copy them into the other ' +
    'tools. Pass `sections` (e.g. ["exams"] or ["calendar", "tasks"]) to load ONLY those sections and skip all other DB queries.',
  input: z.object({
    full: z
      .boolean()
      .default(true)
      .describe('true: everything listed above. false: only memory, standing rules and the topics `about` names (much shorter). Ignored when `sections` is set.'),
    about: z.string().max(2000).optional().describe('What the conversation is about, in the student\'s words: the topics it names are listed first.'),
    sections: z
      .array(StateSectionSchema)
      .min(1)
      .max(10)
      .optional()
      .describe('Optional subset of sections to read: calendar, courses, exams, tasks, topics, mistakes, rules, notes, memory, files. Unselected sections are neither queried nor printed.'),
  }),
  annotations: { title: 'Öğrencinin durumu', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(null, 'Durumunu okudu', args.about ?? ''),
    ...(args.sections && args.sections.length > 0 ? { sections: [...new Set(args.sections)] } : {}),
  }),
  async run(scope, args) {
    const uniqueSections = args.sections && args.sections.length > 0 ? [...new Set(args.sections)] : undefined;
    const built = buildTurnPrompt({
      snapshot: scope.ctx.snapshot,
      handles: scope.ctx.handles,
      capabilities: capabilitiesOf(scope.deps.connection),
      unavailable: [],
      intent: 'chat',
      question: args.about ?? '',
      history: [],
      documents: scope.ctx.documents,
      imageCount: 0,
      fileSeen: new Map(),
      results: [],
      mcpTools: [],
      step: 1,
      maxSteps: 1,
      sendState: uniqueSections ? true : args.full,
      frame: 'outside',
      ...(uniqueSections ? { sections: uniqueSections } : {}),
    });
    const { context } = scope.ctx.snapshot;
    return {
      text: built.prompt,
      label: uniqueSections
        ? `Durumunu okudu (${uniqueSections.join(', ')})`
        : `Durumunu okudu: ${context.courses.length} ders, ${context.topics.length} konu, ${context.tasks.length} görev`,
      structured: {
        today: scope.today,
        sections: uniqueSections ?? (args.full ? 'all' : 'partial'),
        counts: built.counts,
      },
    };
  },
});

const SEARCH_PREFIX: Record<string, 'N' | 'T' | 'K' | 'D' | 'S' | 'E'> = {
  note: 'N',
  task: 'T',
  topic: 'K',
  course: 'D',
  exam: 'S',
  file: 'E',
};

const search = tool({
  name: 'search',
  description:
    `Search everything the student keeps in ${APP_NAME} — notes and their text, tasks, topics, courses, exams, library files and the ` +
    'text inside them — Turkish letters and case aside, titles first. Returns handles to use with the other tools.',
  input: z.object({ query: z.string().min(2).max(200).describe('Words to look for.') }),
  annotations: { title: `${APP.at} ara`, readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `"${args.query}" arandı`, args.query),
  async run(scope, args) {
    const { data, error } = await scope.ctx.user.rpc('search_everything', { p_query: args.query });
    if (error) throw new HttpError('internal', 'Database error during search.', { cause: error });
    const found = (data ?? []).slice(0, 60);
    // The glass wall: a MAS project's notes and files are the project's, never the study side's.
    const ofKind = (kind: string) => found.filter((row) => row.kind === kind).map((row) => row.id);
    const [studyNotes, studyFiles] = await Promise.all([
      ofKind('note').length ? scope.ctx.user.from('notes').select('id').in('id', ofKind('note')).is('mas_project_id', null) : Promise.resolve({ data: [] as { id: string }[] }),
      ofKind('file').length
        ? scope.ctx.user
            .from('attachments')
            .select('id, file_role, term, exam_kind')
            .in('id', ofKind('file'))
            .is('mas_project_id', null)
        : Promise.resolve({ data: [] as { id: string; file_role: string; term: string | null; exam_kind: string | null }[] }),
    ]);
    const fileMeta = new Map((studyFiles.data ?? []).map((row) => [row.id, row]));
    const kept = new Set([...(studyNotes.data ?? []).map((row) => row.id), ...fileMeta.keys()]);
    const rows = found.filter((row) => (row.kind !== 'note' && row.kind !== 'file') || kept.has(row.id)).slice(0, 40);
    if (rows.length === 0) return { text: `"${args.query}" için bir şey bulunamadı.`, structured: { results: [] } };
    const structuredResults: Record<string, unknown>[] = [];
    const lines = rows.map((row) => {
      const prefix = SEARCH_PREFIX[row.kind];
      const handleStr = prefix ? scope.ctx.handles.of(prefix, row.id) : null;
      const name = handleStr ? `[${handleStr}]` : `(${row.kind})`;
      const meta = row.kind === 'file' ? fileMeta.get(row.id) : undefined;
      const roleTag = meta
        ? ` [${meta.file_role}${meta.term ? ` · ${meta.term}` : ''}${meta.exam_kind ? ` · ${meta.exam_kind}` : ''}]`
        : '';
      structuredResults.push({
        ...(handleStr ? { handle: handleStr } : {}),
        kind: row.kind,
        title: row.title,
        ...(row.detail ? { detail: row.detail } : {}),
        ...(meta ? { role: meta.file_role, ...(meta.term ? { term: meta.term } : {}), ...(meta.exam_kind ? { examKind: meta.exam_kind } : {}) } : {}),
      });
      return `- ${name}${roleTag} ${row.title}${row.detail ? ` — ${row.detail}` : ''}${row.snippet ? ` · "${row.snippet.replace(/\s+/g, ' ').slice(0, 200)}"` : ''}`;
    });
    return {
      text: [`"${args.query}" için ${rows.length} sonuç:`, ...lines].join('\n'),
      structured: { results: structuredResults },
    };
  },
});

const readNote = tool({
  name: 'read_note',
  description:
    "Read one of the student's own notes (N…) — Markdown with [[links]] to other notes and > [!type] callouts. A long note " +
    'comes cut at its headings and names the ones left out; ask for one heading to read only that section.',
  input: z.object({
    note: handle('Note handle (N…) from get_state or search.'),
    heading: z.string().max(200).optional().describe('One heading of the note to read only its section.'),
  }),
  annotations: { title: 'Not oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.note} notunu okudu`),
  async run(scope, args) {
    return { text: joined(await readNotes(scope.ctx, [{ noteId: args.note, heading: args.heading ?? null }])) };
  },
});

/** A library file's text this long goes back whole; a longer one is cut. */
const MAX_FILE_CHARS = 60_000;

const readFile = tool({
  name: 'read_file',
  description:
    "Read a file in the student's library (E…) as text, MCP image blocks, or both (`as`: text | image | both, default text). " +
    'For text: returns the PDF text layer or kept OCR transcript (use scan_file to run OCR on unscanned files). ' +
    'For images (max 6 pages per call, long edge ≤ 1600 px): returns direct image files, embedded JPEG/PNG pages from ' +
    'scanned/BOOX PDFs, or web-generated preview JPEGs for vector PDFs (falling back to text + IMAGE_UNAVAILABLE_FOR_VECTOR_PDF ' +
    'warning when previews have not been generated yet).',
  input: z.object({
    file: handle('Library file handle (E…) from get_state or search.'),
    pages: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe('Optional 1-based page range for PDFs (e.g. "1-3", "1,3,5"). Max 6 pages per call when `as` is image or both.'),
    as: z
      .enum(['text', 'image', 'both'])
      .default('text')
      .describe('text (default): text layer or OCR transcript · image: MCP image content blocks · both: text + images.'),
  }),
  annotations: { title: 'Dosya oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.file} dosyasını okudu`),
  async run(scope, args) {
    const id = scope.ctx.handles.idOf(args.file, 'E');
    if (!id) throw new McpToolError('NOT_FOUND', `${args.file} bilinmiyor: get_state ya da search ile dosyanın tutamacını al.`);
    const { service, user, userId, repo } = scope.ctx;

    if (args.as === 'text') {
      const requestedPages = args.pages ? parsePageSpec(args.pages, null, 200) : [];
      const prepared = await readQuestionFiles({ service, user, userId, repo }, [], [id]);
      const document = prepared.documents[0];
      if (!document) {
        const why = prepared.toScan.length > 0
          ? 'Bu dosyanın basılı metni yok ya da el yazısı içeriyor ve henüz taranmadı. scan_file ile taratabilir ya da as:"image" ile sayfalarını görebilirsin.'
          : 'Bu dosyanın okunabilen bir metni yok (bir bağlantı ya da görsel olabilir; görselse as:"image" ile okuyabilirsin).';
        return { text: [`[${args.file}]`, why, ...prepared.notes].join('\n'), structured: { file: args.file, as: 'text', hasText: false } };
      }
      const filtered = requestedPages.length > 0 ? filterTextByPages(document.text, requestedPages) : document.text;
      const text = filtered.length > MAX_FILE_CHARS ? `${filtered.slice(0, MAX_FILE_CHARS)}\n\n(… dosyanın kalanı sığmadı)` : filtered;
      return {
        text: [`<file handle="${args.file}" name="${promptAttribute(document.filename, 120)}" read="${document.read === 'ocr' ? 'taranmış' : 'metin'}">`, neutraliseTags(text), '</file>'].join('\n'),
        label: `${document.filename} dosyasını okudu`,
        structured: {
          file: args.file,
          title: document.filename,
          as: 'text',
          read: document.read,
          ...(requestedPages.length > 0 ? { pages: requestedPages } : {}),
        },
      };
    }

    // Image or both: validate requested page count early before downloading large files.
    if (args.pages) parsePageSpec(args.pages, null, MAX_READ_FILE_IMAGE_PAGES);

    const { data: row, error: rowErr } = await user
      .from('attachments')
      .select('id, title, kind, storage_path, mime_type, page_count')
      .eq('id', id)
      .is('mas_project_id', null)
      .maybeSingle();
    if (rowErr) throw new HttpError('internal', 'Database error during load attachment.', { cause: rowErr });
    if (!row) throw new McpToolError('NOT_FOUND', `${args.file} kütüphanede bulunamadı.`);
    if (row.kind !== 'file' || !row.storage_path) {
      throw new McpToolError('INVALID_PARAMS', `${args.file} bir dosya değil; görüntüsü okunamaz.`);
    }

    const mimeType = row.mime_type ?? '';
    const isImage = isImageMime(mimeType);
    const isPdf = mimeType === 'application/pdf';
    if (!isImage && !isPdf) {
      throw new McpToolError('INVALID_PARAMS', `Görüntü olarak yalnızca görsel (PNG/JPEG/WebP) veya PDF dosyaları okunabilir (${mimeType || 'bilinmiyor'}).`);
    }

    const { data: blob, error: dlErr } = await service.storage.from('attachments').download(row.storage_path);
    if (dlErr || !blob) {
      throw new HttpError('internal', 'Dosya depodan indirilemedi.', { cause: dlErr });
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());

    // Layer 1: Direct image file
    if (isImage) {
      if (args.pages) parsePageSpec(args.pages, 1, MAX_READ_FILE_IMAGE_PAGES);
      if (bytes.byteLength > MAX_RETURNED_IMAGE_BYTES) {
        throw new McpToolError('FILE_TOO_LARGE', 'Görsel 4 MB sınırını aşıyor; görüntü bloğu olarak dönülemedi.', {
          details: { limitBytes: MAX_RETURNED_IMAGE_BYTES, actualBytes: bytes.byteLength },
        });
      }
      const dims = readImageDimensions(bytes, mimeType);
      const imageBlock: CallImageBlock = { data: toBase64(bytes), mimeType };
      let textSection = '';
      if (args.as === 'both') {
        const prepared = await readQuestionFiles({ service, user, userId, repo }, [], [id]);
        const doc = prepared.documents[0];
        textSection = doc
          ? `\n\n<file handle="${args.file}" name="${promptAttribute(doc.filename, 120)}" read="${doc.read === 'ocr' ? 'taranmış' : 'metin'}">\n${neutraliseTags(doc.text.slice(0, MAX_FILE_CHARS))}\n</file>`
          : '\n\n(Bu görsel için kayıtlı OCR metni yok; istersen scan_file çağırabilirsin.)';
      }
      const dimNote = dims ? ` (${dims.width}×${dims.height} px)` : '';
      return {
        text: `[${args.file}] "${row.title}" görseli okundu${dimNote}.${textSection}`,
        images: [imageBlock],
        label: `${row.title} görselini okudu`,
        structured: {
          file: args.file,
          title: row.title,
          mimeType,
          as: args.as,
          layer: 'direct_image',
          totalPages: 1,
          returnedPages: [1],
          ...(dims ? { width: dims.width, height: dims.height } : {}),
          maxLongEdgePx: MAX_IMAGE_LONG_EDGE_PX,
        },
      };
    }

    // PDF: Layer 2 (embedded raster streams) + Layer 3 (web-generated previews)
    const totalPages = await pdfPageCount(bytes);
    const requestedPages = parsePageSpec(args.pages, totalPages, MAX_READ_FILE_IMAGE_PAGES);
    const extraction = await extractPdfPageImages(bytes, requestedPages);

    const byPage = new Map<number, { block: CallImageBlock; layer: 'embedded' | 'preview'; width: number | null; height: number | null }>();
    for (const item of extraction.extracted) {
      byPage.set(item.page, {
        block: { data: toBase64(item.bytes), mimeType: item.mimeType },
        layer: 'embedded',
        width: item.width,
        height: item.height,
      });
    }

    const unavailablePages: number[] = [];
    for (const page of extraction.missingPages) {
      const path = previewStoragePath(userId, id, page);
      const { data: previewBlob, error: prevErr } = await service.storage.from('attachments').download(path);
      if (!prevErr && previewBlob) {
        const prevBytes = new Uint8Array(await previewBlob.arrayBuffer());
        if (prevBytes.byteLength > 0 && prevBytes.byteLength <= MAX_RETURNED_IMAGE_BYTES) {
          const dims = readImageDimensions(prevBytes, 'image/jpeg');
          byPage.set(page, {
            block: { data: toBase64(prevBytes), mimeType: 'image/jpeg' },
            layer: 'preview',
            width: dims?.width ?? null,
            height: dims?.height ?? null,
          });
          continue;
        }
      }
      unavailablePages.push(page);
    }

    const returnedPages = requestedPages.filter((p) => byPage.has(p));
    const images: CallImageBlock[] = returnedPages.map((p) => byPage.get(p)!.block);
    const embeddedPages = returnedPages.filter((p) => byPage.get(p)!.layer === 'embedded');
    const previewPages = returnedPages.filter((p) => byPage.get(p)!.layer === 'preview');

    const warnings: { code: string; message: string; pages?: number[] }[] = [];
    if (unavailablePages.length > 0) {
      warnings.push({
        code: IMAGE_UNAVAILABLE_WARNING_CODE,
        pages: unavailablePages,
        message:
          `Sayfa ${unavailablePages.join(', ')} vektörel PDF; web önizlemesi henüz üretilmemiş ` +
          `(${APP.at} dosya sayfası açılınca ilk 30 sayfa otomatik oluşur). Şimdilik metin katmanı dönüldü.`,
      });
    }

    let textBlock = '';
    if (args.as === 'both' || unavailablePages.length > 0) {
      const prepared = await readQuestionFiles({ service, user, userId, repo }, [], [id]);
      const doc = prepared.documents[0];
      if (doc) {
        const filtered = filterTextByPages(doc.text, requestedPages);
        const clipped = filtered.length > MAX_FILE_CHARS ? `${filtered.slice(0, MAX_FILE_CHARS)}\n\n(… dosyanın kalanı sığmadı)` : filtered;
        textBlock = `<file handle="${args.file}" name="${promptAttribute(doc.filename, 120)}" read="${doc.read === 'ocr' ? 'taranmış' : 'metin'}">\n${neutraliseTags(clipped)}\n</file>`;
      } else if (unavailablePages.length > 0) {
        textBlock = '(Metin katmanı da bulunamadı; scan_file ile taratabilirsin.)';
      }
    }

    const summaryLines = [
      `[${args.file}] "${row.title}" (${totalPages} sayfa · istenen: ${requestedPages.join(', ')} · görüntü dönen: ${returnedPages.length > 0 ? returnedPages.join(', ') : 'yok'}).`,
      ...warnings.map((w) => `Uyarı (${w.code}): ${w.message}`),
      ...(textBlock ? ['', textBlock] : []),
    ];

    return {
      text: summaryLines.join('\n'),
      ...(images.length > 0 ? { images } : {}),
      label: `${row.title} (${returnedPages.length}/${requestedPages.length} sayfa görüntü)`,
      structured: {
        file: args.file,
        title: row.title,
        mimeType,
        as: args.as,
        totalPages,
        requestedPages,
        returnedPages,
        layers: { embedded: embeddedPages, preview: previewPages },
        unavailablePages,
        maxLongEdgePx: MAX_IMAGE_LONG_EDGE_PX,
        ...(warnings.length > 0 ? { warnings } : {}),
      },
    };
  },
});

const VIEW_LABEL: Record<z.infer<typeof TelemetryViewSchema>, string> = {
  overview: 'Genel durum',
  capacity: 'Kapasite ve çalışılan süre',
  estimates: 'Tahmin – gerçek süre',
  exam_pace: 'Sınav hızı',
  weak_spots: 'Zayıf konular',
  workload: 'İş yükü',
  course: 'Ders özeti',
  materials: 'Malzemeler',
  checkins: 'Değerlendirmeler',
  focus: 'Çalışma süreleri',
  cards: 'Kartlar',
  attempts: 'Denemeler',
  patterns: 'Örüntü isabeti',
  feynman: 'Feynman geçmişi',
};

const telemetryItem = step.telemetry.element;

const readTelemetry = tool({
  name: 'read_telemetry',
  description:
    `Measured facts about the student, computed by ${APP_NAME} (never estimate them yourself): ask before you judge progress, ` +
    'capacity, pace, weak spots or workload. The result also appears as a card on the live canvas.',
  input: z.object({
    view: telemetryItem.shape.view,
    course: handle('Course handle (D…) to narrow to.').optional(),
    exam: handle('Exam handle (S…) for exam_pace or course.').optional(),
    topic: handle('Topic handle (K…) for materials or weak_spots.').optional(),
    task: handle('Task handle (T…) for materials or workload.').optional(),
    days: z.number().int().min(1).max(120).optional().describe('How far back to look ("son 2 hafta" = 14); default 14.'),
  }),
  annotations: { title: 'Telemetri', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(`📊 ${VIEW_LABEL[args.view]}`, `${VIEW_LABEL[args.view]} okundu`),
  async run(scope, args) {
    const blocks = await runTelemetry(scope.ctx, [
      { view: args.view, courseId: args.course ?? null, examId: args.exam ?? null, topicId: args.topic ?? null, taskId: args.task ?? null, days: args.days ?? null },
    ]);
    return { text: joined(blocks), summary: `${VIEW_LABEL[args.view]} — sonuç yukarıdaki kartta.` };
  },
});

// ---------------------------------------------------------------------------
// A question handed over from a Tekrar screen
// ---------------------------------------------------------------------------
const NEEDS_LINE = {
  write: 'Bu istek plan ya da görev değişikliği istiyor: preview_plan / change_tasks (önizleme ya da öneri, geri alınabilir).',
  files: 'Bu istek bir belge, sınav ya da kart istiyor: create_quiz, create_study_material ya da create_flashcards (önce content olmadan çağır, talimatı al).',
  web: 'Bu istek kaynak araması istiyor: kendi web aramanı kullan, sonucu publish_research_report ile tuvale koy.',
} as const;

const openHandoff = tool({
  name: 'open_handoff',
  description:
    `Open a question the student handed over from a ${APP_NAME} screen ("Dış yapay zekâyla çalış"). Handoffs are persistent ` +
    'and never expire: given a six-letter code ("Tekrar devri K7M2QX: …"), it ALWAYS returns the full question and rows, ' +
    'including `alreadyClaimedBy` if another session opened it first. Without a code, it opens the newest unclaimed handoff. ' +
    'Call it first when the student\'s message names a Tekrar devri, and call update_handoff(status:"done", summary) when finished.',
  input: z.object({ code: z.string().max(12).optional().describe('The six letters after "Tekrar devri".') }),
  annotations: { title: 'Tekrar devrini aç', readOnlyHint: false, idempotentHint: true, openWorldHint: false },
  writes: false,
  async plan(args, deps) {
    const code = args.code ? normaliseHandoffCode(args.code) : null;
    if (args.code && !code) throw new HttpError('bad_request', `"${args.code}" bir devir kodu değil (6 harf, ör. K7M2QX).`);
    const claimLabel = deps.session.actorLabel || deps.connection.name;
    const found = await deps.store.openHandoff(code, deps.session.id, deps.connection.id, claimLabel);
    if (!found) {
      throw new HttpError(
        'not_found',
        code ? `${code} kodlu bir devir bulunamadı.` : `Açık (alınmamış) bir devir yok. Öğrenci ${APP.within} "Dış yapay zekâ" düğmesinden başlatabilir.`,
      );
    }
    const plan: CallPlan = {
      ...basePlan('Devir', `Devri açtı: ${found.request.slice(0, 120)}`, found.request),
      refs: found.refs,
      files: [],
      threadId: found.threadId,
      question: found.request,
      handoff: {
        code: found.code,
        request: found.request,
        refs: found.refs,
        needs: found.needs,
        status: found.status,
        alreadyClaimedBy: found.alreadyClaimedBy,
        doneSummary: found.doneSummary,
        threadId: found.threadId,
      },
    };
    return plan;
  },
  async run(scope, _args, plan) {
    const found = plan.handoff;
    if (!found) throw new HttpError('internal', 'Devir okunamadı.');
    const { ctx } = scope;
    const handleOf = (ref: Pick<ContextRef, 'kind' | 'id'>) =>
      ctx.handles.of(REF_TAG_PREFIX[ref.kind] as Parameters<ThreadHandles['of']>[0], ref.id);
    const question = replaceRefTags(found.request, found.refs, handleOf);
    const { service, user, userId, repo } = ctx;
    const attachments = found.refs.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id);
    const prepared = attachments.length > 0 ? await readQuestionFiles({ service, user, userId, repo }, [], attachments) : null;
    const state = buildTurnPrompt({
      snapshot: ctx.snapshot,
      handles: ctx.handles,
      capabilities: capabilitiesOf(scope.deps.connection),
      unavailable: [],
      intent: 'chat',
      question,
      history: [],
      documents: prepared?.documents ?? [],
      imageCount: 0,
      fileSeen: new Map(),
      results: [],
      mcpTools: [],
      step: 1,
      maxSteps: 1,
      sendState: false,
      frame: 'outside',
    });
    const link = liveUrl(scope.deps.env, scope.threadId, scope.deps.session.id);
    return {
      text: [
        `# Tekrar devri ${found.code} (${found.status})`,
        ...(found.alreadyClaimedBy
          ? ['', `⚠ Uyarı: Bu devir daha önce "${found.alreadyClaimedBy}" tarafından açıldı; içerik yine de aşağıda.`]
          : []),
        ...(found.status === 'done' && found.doneSummary ? ['', `Önceki yanıt özeti: ${found.doneSummary}`] : []),
        '',
        '## Öğrencinin isteği',
        question,
        '',
        ...(found.needs ? [NEEDS_LINE[found.needs], ''] : []),
        `Öğrenci bu isteği ${APP.from} gönderdi; açık ${APP_NAME} sekmesi bu sohbeti canlı gösteriyor` +
          (link ? ` (${link})` : '') +
          '. Planı, görevleri ya da sınavları gerekiyorsa önce get_state çağır. İşin bitince update_handoff(status:"done", summary) ile kapat.',
        '',
        '## İsteğin gösterdiği satırlar',
        state.prompt,
      ].join('\n'),
      summary: `🔌 ${scope.deps.connection.name} isteği açtı ve üzerinde çalışıyor.`,
      structured: {
        code: found.code,
        status: found.status,
        alreadyClaimedBy: found.alreadyClaimedBy,
        doneSummary: found.doneSummary,
        threadId: found.threadId,
        request: question,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Plans and tasks — the assistant's own writes
// ---------------------------------------------------------------------------
const planItem = step.planPreviews.element;

const PLAN_KIND_LABEL = { week: 'Haftalık plan', day: 'Gün planı', exam_sprint: 'Sınav haftası planı', recovery: 'Telafi planı' } as const;

const previewPlan = tool({
  name: 'preview_plan',
  description:
    `A PREVIEW of a study plan made by ${APP_NAME}'s own planner — nothing is written. It comes back as a diff (+ added, → ` +
    'moved, − removed) and as a card on the live canvas; the student taps Uygula there, or asks you and you call ' +
    'press_card_button with "apply" (add_on_top keeps what is planned and adds; undo takes an applied plan back). Within 7 ' +
    'days of an exam use kind exam_sprint for it. A plan chooses its own work: work the student names goes to change_tasks ' +
    'addWork. It never moves existing tasks: that is change_tasks too.',
  input: planItem,
  annotations: { title: 'Plan önizlemesi', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`${PLAN_KIND_LABEL[args.kind]}${args.request ? `: ${args.request}` : ''}`, `${PLAN_KIND_LABEL[args.kind]} önizlemesi`, args.request ?? ''),
  async run(scope, args) {
    const beforeCount = scope.ctx.answer.cards.length;
    const blocks = await previewPlans(scope.ctx, [args], new Set());
    const addedCards = scope.ctx.answer.cards.slice(beforeCount);
    const planCard = addedCards.find((card) => card.type === 'plan_diff');
    const structured = planCard
      ? {
          card: scope.answerId ? `${scope.answerId}:${planCard.id}` : planCard.id,
          diff: diffFromPlanDiffCard(planCard, scope.ctx.handles),
          warnings: planCard.notes,
        }
      : { diff: [], warnings: [] };
    return {
      text: joined(blocks),
      summary: `${PLAN_KIND_LABEL[args.kind]} önizlemesi hazır: kartta Uygula, Üstüne ekle ya da Vazgeç.`,
      structured,
    };
  },
});

const isoDateOpt = z.string().optional().describe('Calendar date YYYY-MM-DD (K11). Do not pass together with daysAhead / dueInDays.');

const McpAddWorkSchema = z
  .array(
    AddWorkSchema.element.extend({
      dueInDays: z
        .number()
        .int()
        .optional()
        .describe(
          'Day offset from CALENDAR (0 = today), at most 59 (60 days ahead, loop steps and mixed sets alike). A later day is ' +
            'rejected item by item with DATE_OUT_OF_RANGE naming the last allowed day — never moved to an earlier day; ' +
            'dry_run and apply give the same result. Omit when `date` is provided.',
        ),
      date: isoDateOpt,
      problemCount: z.number().int().nullable().optional().default(null).describe('problems: questions (null = 10). mixed_set: questions (null = 12).'),
      includePrerequisites: z
        .boolean()
        .optional()
        .describe('Whether to auto-prepend earlier loop steps (default false in MCP; set true to add prerequisites).'),
    }),
  )
  .describe(AddWorkSchema.description ?? '');

const McpTaskReschedulesSchema = z.array(
  AssistantTaskChangesSchema.shape.taskReschedules.element.extend({
    dueInDays: z.number().int().optional().describe('Target day offset (0 = today). Omit when `date` is provided.'),
    date: isoDateOpt,
  }),
);

const McpDayClearancesSchema = z.array(
  AssistantTaskChangesSchema.shape.dayClearances.element.extend({
    daysAhead: z.number().int().optional().describe('Day offset to clear (0 = today). Omit when `date` is provided.'),
    date: isoDateOpt,
    untilDaysAhead: z.number().int().nullable().optional().default(null),
    spreadFromDaysAhead: z.number().int().nullable().optional().default(null),
    everyWeek: z.boolean().optional().default(false),
    reason: z.string().nullable().optional().default(null),
  }),
);

const McpDayLoadsSchema = z.array(
  AssistantTaskChangesSchema.shape.dayLoads.element.extend({
    daysAhead: z.number().int().optional().describe('Day offset (0 = today). Omit when `date` is provided.'),
    date: isoDateOpt,
    untilDaysAhead: z.number().int().nullable().optional().default(null),
    minutes: z.number().int().nullable().optional().default(null),
  }),
);

const McpCapacityWaiversSchema = z.array(
  AssistantTaskChangesSchema.shape.capacityWaivers.element.extend({
    daysAhead: z.number().int().optional().describe('First day offset (0 = today). Omit when `date` is provided.'),
    date: isoDateOpt,
    untilDaysAhead: z.number().int().nullable().optional().default(null),
    untilDate: isoDateOpt.describe('Last day as YYYY-MM-DD, instead of untilDaysAhead.'),
    remove: z
      .boolean()
      .optional()
      .default(false)
      .describe('true takes back an earlier waiver on these days: the capacity limit holds there again (H6).'),
  }),
);

const McpDayBudgetsSchema = z
  .array(
    z.object({
      daysAhead: z.number().int().optional().describe('First day offset (0 = today). Omit when `date` is provided.'),
      date: isoDateOpt,
      untilDaysAhead: z.number().int().nullable().optional().default(null).describe('Last day offset of a stretch; null = one day.'),
      untilDate: isoDateOpt.describe('Last day as YYYY-MM-DD, instead of untilDaysAhead.'),
      minutes: z
        .number()
        .int()
        .min(0)
        .max(600)
        .nullable()
        .describe('Study minutes on each of those days (0–600). null removes the day\'s own budget: its weekday\'s usual number applies again.'),
    }),
  )
  .describe(
    'A LASTING budget for named dates ("17–20 Aralık günde 60 dk"): every planner, get_state DAYS, read_telemetry ' +
      'and the board use it until changed; work that no longer fits is moved now. At most 31 days per item, ' +
      'within 59 days of today. dayLoads only lightens days once.',
  );

const McpStepMovesSchema = z
  .array(
    z.object({
      taskId: handle('The step (T…) to move.'),
      dueInDays: z.number().int().optional().describe('Its new day, as daysAhead in the CALENDAR. Omit when `date` is provided.'),
      date: isoDateOpt,
    }),
  )
  .max(40)
  .optional()
  .describe('One step of a card moved alone ("yalnızca Feynman\'ı cumaya al"): the other steps stay and it remains part of the card.');

const McpPinsSchema = z
  .array(
    z.object({
      task: handle('Task handle (T…) to pin or unpin.'),
      pinned: z.boolean().describe('true: pin task so automatic planners cannot move or remove it; false: unpin.'),
    }),
  )
  .max(40)
  .optional()
  .describe('Pin or unpin tasks (2.3). Pinned tasks stay untouched by automatic reshaping, clearances, holds, backlog spread and plan replacements.');

const McpTaskRemovalsSchema = z
  .array(
    z
      .object({
        taskId: handle('Task handle (T…) to remove.').optional(),
        task: handle('Task handle (T…) to remove (alias for taskId).').optional(),
        reason: z.string().max(300).nullable().optional().default(null),
        keepLoop: z
          .boolean()
          .optional()
          .describe(
            'Default true. A removed step that was already DONE stays done (preserved). A removed step that was NOT done is ' +
              'marked skipped: it is NOT done, the loop does not count as finished and no review is planned from it; the topic ' +
              'shows "… atlandı". Add the step back later with addWork, or clear it with manage_topics resetLoop. false resets the step.',
          ),
        suppressUntil: z
          .string()
          .trim()
          .optional()
          .describe('Optional YYYY-MM-DD date until which spaced reviews will not be regenerated for this topic.'),
      })
      .refine((v) => Boolean(v.taskId || v.task), { message: 'task veya taskId zorunludur.' }),
  )
  .max(40)
  .optional();

const McpTaskEditsSchema = z
  .array(
    z.object({
      task: handle('Task handle (T…) to edit.'),
      title: z.string().trim().min(1).max(200).optional(),
      estimateMinutes: z.number().int().min(5).max(600).optional(),
      note: z.string().trim().min(1).max(2000).optional(),
      topic: z
        .string()
        .trim()
        .min(2)
        .max(16)
        .optional()
        .describe('New topic handle (K…), or "none" to detach the task into the course general topic.'),
      course: handle('Optional course handle (D…) when re-filing to another course\'s general topic.').optional(),
    }),
  )
  .max(30)
  .optional()
  .describe('Edit task fields (title, estimateMinutes, note) or re-link to another topic / "none" (general topic); recalculates loop states (2.9).');

const McpCustomWorkSchema = z
  .array(
    z.object({
      course: handle('Course handle (D…).'),
      topic: handle('Optional topic handle (K…); omit to file directly under the course (hidden general topic).').optional(),
      title: z.string().trim().min(1).max(200),
      kind: CustomWorkKindSchema.describe('homework | lab_report | reading | project | other'),
      day: dayField(
        'Work day: integer daysAhead (0 = today) or YYYY-MM-DD (K11). The task sits on this day and counts against its budget.',
      ),
      dueDate: z
        .string()
        .trim()
        .optional()
        .describe(
          'Optional deadline YYYY-MM-DD, written on the card ("Son teslim: …"). It never moves the task; a work day after ' +
            'the deadline is rejected.',
        ),
      estimateMinutes: z.number().int().min(5).max(600),
      steps: z.array(z.string().trim().min(1).max(200)).max(20).optional().describe('Optional steps appended to task instructions.'),
      urgent: z.boolean().optional().describe('true: mark task as priority (acil).'),
    }),
  )
  .max(20)
  .optional()
  .describe('Add non-loop custom work (homework, lab_report, reading, project, other): deducts from daily capacity without entering the study loop (2.9).');

function requireResolvedOffset(
  input: { date?: string; daysAhead?: number },
  today: string,
  field: string,
): number {
  const offset = resolveDueInDays(input, today, { field });
  if (offset === null) {
    throw new McpToolError('INVALID_PARAMS', `${field}: gün farkı (daysAhead/dueInDays) veya tarih (date: YYYY-MM-DD) zorunludur.`, {
      details: { field },
    });
  }
  return offset;
}

const changeTasks = tool({
  name: 'change_tasks',
  description:
    `Change the student's schedule through ${APP_NAME}'s deterministic check-in planner: move (taskReschedules / stepMoves), remove ` +
    '(taskRemovals — keepLoop defaults to true: a done step stays done, an undone step becomes "skipped", which is NOT done; optional suppressUntil suppresses due reviews), edit fields or topic link ' +
    '(taskEdits: title, estimateMinutes, note, topic K…|"none"), add non-loop custom work (customWork: homework/lab_report/reading/project/other), ' +
    'clear days (dayClearances), lighten crowded days once (dayLoads), set a lasting budget for dates (dayBudgets; minutes null removes it), waive capacity or take a waiver back (capacityWaivers, remove: true), hold a course with balanced spread ' +
    '(courseHolds), split a task (taskBreakdowns), spread backlog (backlogActions), set priorities, pin/unpin tasks (pins), and add ' +
    'named loop work (addWork — in MCP includePrerequisites defaults to false; finished-loop topics accept extra tasks). Warns when ' +
    'noNewTopicBeforeExam standing rule is violated. Supports mode "dry_run" (exact TaskDiff, zero writes, no card), "propose" (preview card), ' +
    'and "apply" (undoable card). Dates accept either daysAhead/dueInDays or YYYY-MM-DD (never both). Do NOT use this to record completion ' +
    'or scores (use record_task_results).',
  input: z.object({
    mode: z
      .enum(['apply', 'propose', 'dry_run'])
      .describe('apply: persist now (undoable card). propose: preview card the student applies. dry_run: exact TaskDiff with zero writes and no card.'),
    label: z.string().min(2).max(120).describe('Short Turkish title for the change set ("Geciken 6 işi 7 güne dağıt").'),
    ...AssistantTaskChangesSchema.omit({ capacityWaiverRemovals: true }).partial().shape,
    addWork: McpAddWorkSchema.optional(),
    taskReschedules: McpTaskReschedulesSchema.optional(),
    taskRemovals: McpTaskRemovalsSchema,
    dayClearances: McpDayClearancesSchema.optional(),
    dayLoads: McpDayLoadsSchema.optional(),
    capacityWaivers: McpCapacityWaiversSchema.optional(),
    dayBudgets: McpDayBudgetsSchema.optional(),
    stepMoves: McpStepMovesSchema,
    pins: McpPinsSchema,
    taskEdits: McpTaskEditsSchema,
    customWork: McpCustomWorkSchema,
    requestId: requestIdField(),
  }),
  annotations: { title: 'Görevleri değiştir', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : `${args.mode === 'apply' ? 'Değişiklik' : 'Öneri'}: ${args.label}`,
      args.label,
      args.label,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    const { mode, label, stepMoves, pins, taskEdits: rawTaskEdits, customWork: rawCustomWork, requestId: _reqId, ...rawOps } = args;

    // Resolve K11 date / offset choices before building the proposal.
    const addWork = (rawOps.addWork ?? []).map((work, i) => ({
      kind: work.kind,
      topicIds: work.topicIds,
      dueInDays: requireResolvedOffset({ date: work.date, daysAhead: work.dueInDays }, today, `addWork[${i}]`),
      problemCount: work.problemCount,
      includePrerequisites: work.includePrerequisites ?? false,
    }));
    const taskReschedules = (rawOps.taskReschedules ?? []).map((item, i) => ({
      taskId: item.taskId,
      dueInDays: requireResolvedOffset({ date: item.date, daysAhead: item.dueInDays }, today, `taskReschedules[${i}]`),
    }));
    const normalizedRemovals = (rawOps.taskRemovals ?? []).map((item, i) => {
      if (item.suppressUntil !== undefined && !isValidIsoDate(item.suppressUntil)) {
        throw new McpToolError('INVALID_PARAMS', `taskRemovals[${i}].suppressUntil: geçersiz tarih "${item.suppressUntil}" (YYYY-MM-DD beklenir).`, {
          details: { field: `taskRemovals[${i}].suppressUntil`, value: item.suppressUntil },
        });
      }
      return {
        taskId: (item.taskId ?? item.task)!,
        reason: item.reason ?? null,
        keepLoop: item.keepLoop ?? true,
        ...(item.suppressUntil !== undefined ? { suppressUntil: item.suppressUntil } : {}),
      };
    });
    const dayClearances = (rawOps.dayClearances ?? []).map((item, i) => ({
      daysAhead: requireResolvedOffset({ date: item.date, daysAhead: item.daysAhead }, today, `dayClearances[${i}]`),
      untilDaysAhead: item.untilDaysAhead,
      spreadFromDaysAhead: item.spreadFromDaysAhead,
      everyWeek: item.everyWeek,
      reason: item.reason,
    }));
    const dayLoads = (rawOps.dayLoads ?? []).map((item, i) => ({
      daysAhead: requireResolvedOffset({ date: item.date, daysAhead: item.daysAhead }, today, `dayLoads[${i}]`),
      untilDaysAhead: item.untilDaysAhead,
      minutes: item.minutes,
    }));
    const untilOffset = (item: { untilDaysAhead: number | null; untilDate?: string }, label: string): number | null =>
      item.untilDate !== undefined
        ? requireResolvedOffset({ date: item.untilDate, daysAhead: item.untilDaysAhead ?? undefined }, today, label)
        : item.untilDaysAhead;
    const waiverItems = (rawOps.capacityWaivers ?? []).map((item, i) => ({
      remove: item.remove,
      daysAhead: requireResolvedOffset({ date: item.date, daysAhead: item.daysAhead }, today, `capacityWaivers[${i}]`),
      untilDaysAhead: untilOffset(item, `capacityWaivers[${i}].untilDate`),
    }));
    const capacityWaivers = waiverItems
      .filter((item) => !item.remove)
      .map(({ daysAhead, untilDaysAhead }) => ({ daysAhead, untilDaysAhead }));
    const capacityWaiverRemovals = waiverItems
      .filter((item) => item.remove)
      .map(({ daysAhead, untilDaysAhead }) => ({ daysAhead, untilDaysAhead }));
    const dayBudgets = (rawOps.dayBudgets ?? []).map((item, i) => ({
      daysAhead: requireResolvedOffset({ date: item.date, daysAhead: item.daysAhead }, today, `dayBudgets[${i}]`),
      untilDaysAhead: untilOffset(item, `dayBudgets[${i}].untilDate`),
      minutes: item.minutes,
    }));
    const resolvedStepMoves = (stepMoves ?? []).map((item, i) => ({
      taskId: item.taskId,
      dueInDays: requireResolvedOffset({ date: item.date, daysAhead: item.dueInDays }, today, `stepMoves[${i}]`),
    }));
    const resolvedPins = (pins ?? []).map((item) => ({
      taskId: ctx.handles.idOf(item.task, 'T') ?? item.task,
      pinned: item.pinned,
    }));

    // Resolve hidden course general topics lazily for taskEdits(topic:"none") and customWork(no topic).
    const generalTopicCache = new Map<string, string>();
    const resolveGeneralTopicId = async (courseId: string): Promise<string> => {
      const cached = generalTopicCache.get(courseId);
      if (cached) return cached;
      const { data: existing, error: selErr } = await ctx.user
        .from('topics')
        .select('id')
        .eq('course_id', courseId)
        .eq('is_general', true)
        .maybeSingle();
      if (selErr) throw new HttpError('internal', 'Database error during load general topic.', { cause: selErr });
      if (existing?.id) {
        generalTopicCache.set(courseId, existing.id);
        return existing.id;
      }
      if (mode === 'dry_run') {
        const synthetic = `__general__:${courseId}`;
        generalTopicCache.set(courseId, synthetic);
        return synthetic;
      }
      const { data: createdId, error: rpcErr } = await ctx.user.rpc('course_general_topic', { p_course_id: courseId });
      if (rpcErr || typeof createdId !== 'string') {
        throw new HttpError('internal', 'Database error during course_general_topic.', { cause: rpcErr });
      }
      generalTopicCache.set(courseId, createdId);
      return createdId;
    };

    const preRejectedResults: ItemResult[] = [];
    const resolvedTaskEdits: NonNullable<CheckinProposal['taskEdits']> = [];
    const taskEditIndexMap: { inputIndex: number; handle: string; plannedIndex: number }[] = [];
    if ((rawTaskEdits?.length ?? 0) > 0) {
      // Map taskId -> courseId from snapshot + DB fallback for out-of-window tasks.
      const topicCourseMap = new Map(ctx.snapshot.context.topics.map((t) => [t.id, t.courseId]));
      const taskTopicMap = new Map(ctx.snapshot.context.tasks.map((t) => [t.id, t.topicId]));
      const needTaskLookup: string[] = [];
      for (const edit of rawTaskEdits!) {
        const tid = ctx.handles.idOf(edit.task, 'T');
        if (tid && !taskTopicMap.has(tid)) needTaskLookup.push(tid);
      }
      if (needTaskLookup.length > 0) {
        const { data: rows } = await ctx.user
          .from('tasks')
          .select('id, topic_id, topic:topics!tasks_topic_fk(course_id)')
          .in('id', needTaskLookup);
        for (const r of rows ?? []) {
          taskTopicMap.set(r.id, r.topic_id);
          if (r.topic?.course_id) topicCourseMap.set(r.topic_id, r.topic.course_id);
        }
      }

      for (let i = 0; i < rawTaskEdits!.length; i++) {
        const item = rawTaskEdits![i]!;
        const taskId = ctx.handles.idOf(item.task, 'T');
        if (!taskId) {
          preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' });
          continue;
        }
        let topicId: string | undefined;
        if (item.topic !== undefined) {
          if (item.topic.toLowerCase() === 'none') {
            const explicitCourseId = item.course ? ctx.handles.idOf(item.course, 'D') : null;
            if (item.course && !explicitCourseId) {
              preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
              continue;
            }
            const curTopicId = taskTopicMap.get(taskId);
            const fallbackCourseId = curTopicId ? topicCourseMap.get(curTopicId) : undefined;
            const courseId = explicitCourseId ?? fallbackCourseId ?? null;
            if (!courseId) {
              preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: 'Görevin dersi belirlenemedi.' });
              continue;
            }
            topicId = await resolveGeneralTopicId(courseId);
          } else {
            const resolvedTopic = ctx.handles.idOf(item.topic, 'K');
            if (!resolvedTopic) {
              preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
              continue;
            }
            if (item.course) {
              const explicitCourseId = ctx.handles.idOf(item.course, 'D');
              const topicCourse = topicCourseMap.get(resolvedTopic);
              if (!explicitCourseId || (topicCourse && topicCourse !== explicitCourseId)) {
                preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: `${item.topic} konusu ${item.course} dersine ait değil.` });
                continue;
              }
            }
            topicId = resolvedTopic;
          }
        } else if (item.course !== undefined) {
          const explicitCourseId = ctx.handles.idOf(item.course, 'D');
          if (!explicitCourseId) {
            preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
            continue;
          }
          topicId = await resolveGeneralTopicId(explicitCourseId);
        }

        if (item.title === undefined && item.estimateMinutes === undefined && item.note === undefined && topicId === undefined) {
          preRejectedResults.push({ index: i, input: `taskEdits[${i}] ${item.task}`, status: 'skipped', handle: item.task, reason: 'Değişiklik alanı verilmedi.' });
          continue;
        }
        taskEditIndexMap.push({ inputIndex: i, handle: item.task, plannedIndex: resolvedTaskEdits.length });
        resolvedTaskEdits.push({
          taskId,
          ...(item.title !== undefined ? { title: item.title } : {}),
          ...(item.estimateMinutes !== undefined ? { estimateMinutes: item.estimateMinutes } : {}),
          ...(item.note !== undefined ? { note: item.note } : {}),
          ...(topicId !== undefined ? { topicId } : {}),
        });
      }
    }

    const resolvedCustomWork: NonNullable<CheckinProposal['customWork']> = [];
    const customWorkIndexMap: { inputIndex: number; title: string; plannedIndex: number }[] = [];
    if ((rawCustomWork?.length ?? 0) > 0) {
      for (let i = 0; i < rawCustomWork!.length; i++) {
        const item = rawCustomWork![i]!;
        const workDay = resolveDayParam(item.day, today, { minDays: -7, maxDays: 365, field: `customWork[${i}].day` });
        if (item.dueDate !== undefined && !isValidIsoDate(item.dueDate)) {
          throw new McpToolError('INVALID_PARAMS', `customWork[${i}].dueDate: geçersiz tarih "${item.dueDate}" (YYYY-MM-DD beklenir).`, {
            details: { field: `customWork[${i}].dueDate`, value: item.dueDate },
          });
        }
        const courseId = ctx.handles.idOf(item.course, 'D');
        if (!courseId) {
          preRejectedResults.push({ index: i, input: `customWork[${i}] ${item.title}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
          continue;
        }
        let topicId: string;
        if (item.topic) {
          const resolvedTopic = ctx.handles.idOf(item.topic, 'K');
          if (!resolvedTopic) {
            preRejectedResults.push({ index: i, input: `customWork[${i}] ${item.title}`, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
            continue;
          }
          const topicObj = ctx.snapshot.context.topics.find((t) => t.id === resolvedTopic);
          if (topicObj && topicObj.courseId !== courseId) {
            preRejectedResults.push({ index: i, input: `customWork[${i}] ${item.title}`, status: 'rejected', reason: `${item.topic} konusu ${item.course} dersine ait değil.` });
            continue;
          }
          topicId = resolvedTopic;
        } else {
          topicId = await resolveGeneralTopicId(courseId);
        }
        customWorkIndexMap.push({ inputIndex: i, title: item.title, plannedIndex: resolvedCustomWork.length });
        resolvedCustomWork.push({
          courseId,
          topicId,
          title: item.title,
          kind: item.kind,
          dueInDays: diffInDays(today, workDay),
          ...(item.dueDate !== undefined ? { dueDate: item.dueDate } : {}),
          estimateMinutes: item.estimateMinutes,
          ...(item.steps && item.steps.length > 0 ? { steps: item.steps } : {}),
          ...(item.urgent !== undefined ? { urgent: item.urgent } : {}),
        });
      }
    }

    const hasAnyOp =
      addWork.length +
        taskReschedules.length +
        dayClearances.length +
        dayLoads.length +
        waiverItems.length +
        dayBudgets.length +
        normalizedRemovals.length +
        (rawOps.courseHolds?.length ?? 0) +
        (rawOps.taskBreakdowns?.length ?? 0) +
        (rawOps.backlogActions?.length ?? 0) +
        (rawOps.priorities?.length ?? 0) +
        resolvedStepMoves.length +
        resolvedPins.length +
        (rawTaskEdits?.length ?? 0) +
        (rawCustomWork?.length ?? 0) >
      0;
    if (!hasAnyOp) {
      throw new McpToolError('INVALID_PARAMS', 'Bir değişiklik verilmedi: listelerden en az birini doldur.');
    }

    const rawProposal: CheckinProposal = {
      ...EMPTY_TASK_CHANGES,
      ...ctx.handles.resolve({
        taskReschedules,
        taskRemovals: normalizedRemovals,
        dayClearances,
        dayLoads,
        dayBudgets,
        capacityWaivers,
        capacityWaiverRemovals,
        courseHolds: rawOps.courseHolds ?? [],
        taskBreakdowns: rawOps.taskBreakdowns ?? [],
        backlogActions: rawOps.backlogActions ?? [],
        priorities: rawOps.priorities ?? [],
        addWork,
      }),
      examPlans: [],
      ...(resolvedStepMoves.length > 0 ? { stepMoves: ctx.handles.resolve(resolvedStepMoves) } : {}),
      ...(resolvedPins.length > 0 ? { pins: resolvedPins } : {}),
      ...(resolvedTaskEdits.length > 0 ? { taskEdits: resolvedTaskEdits } : {}),
      ...(resolvedCustomWork.length > 0 ? { customWork: resolvedCustomWork } : {}),
    };

    const executed = await executeTaskChanges(ctx, {
      mode,
      label,
      changes: rawProposal,
      model: `🔌 ${deps.connection.name}`,
      actor: deps.session.actorKind,
    });

    // Build per-item K7 ItemResult[] across all array inputs.
    const handleView = mode === 'apply' ? ctx.handles : ctx.handles.clone();
    const handleFor = (id?: string) => (id ? handleView.of('T', id) : undefined);
    const results: ItemResult[] = [...preRejectedResults];
    const { plan, ask } = executed.run;

    for (const route of ask.addWorkRoutes) {
      if (route.mixedSetIndex !== null) {
        const out = plan.mixedSetOutcomes?.[route.mixedSetIndex];
        results.push({
          index: route.index,
          input: `addWork[${route.index}] mixed_set`,
          status: out?.status ?? 'skipped',
          ...(out?.taskId ? { handle: handleFor(out.taskId) } : {}),
          ...(out?.reason ? { reason: out.reason } : {}),
        });
      }
      for (const entry of route.studyStepIndices) {
        const out = plan.studyStepOutcomes?.[entry.index];
        const topicRef = handleView.of('K', entry.topicId);
        results.push({
          index: route.index,
          input: `addWork[${route.index}] ${route.kind} (${topicRef})`,
          status: out?.status ?? 'skipped',
          ...(out?.taskId ? { handle: handleFor(out.taskId) } : {}),
          ...(out?.reason ? { reason: out.reason } : {}),
        });
      }
      for (const entry of route.plannedWorkIndices) {
        const out = plan.plannedWorkOutcomes?.[entry.index];
        const topicRef = handleView.of('K', entry.topicId);
        results.push({
          index: route.index,
          input: `addWork[${route.index}] problems (${topicRef})`,
          status: out?.status ?? 'skipped',
          ...(out?.taskId ? { handle: handleFor(out.taskId) } : {}),
          ...(out?.reason ? { reason: out.reason } : {}),
        });
      }
    }

    const movedIds = new Set(plan.taskMoves.map((m) => m.task_id));
    const removedIds = new Set(plan.taskRemovals.map((r) => r.task_id));
    const pinnedIds = new Set((plan.pins ?? []).map((p) => p.task_id));
    const prioIds = new Set(plan.priorities.map((p) => p.task_id));

    for (let i = 0; i < taskReschedules.length; i++) {
      const orig = taskReschedules[i]!;
      const resolvedId = ctx.handles.idOf(orig.taskId, 'T');
      if (!resolvedId) {
        results.push({ index: i, input: `taskReschedules[${i}] ${orig.taskId}`, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' });
      } else if (movedIds.has(resolvedId)) {
        results.push({ index: i, input: `taskReschedules[${i}] ${orig.taskId}`, status: 'applied', handle: orig.taskId });
      } else {
        results.push({ index: i, input: `taskReschedules[${i}] ${orig.taskId}`, status: 'skipped', handle: orig.taskId, reason: 'Görev zaten o günde veya açık değil.' });
      }
    }
    for (let i = 0; i < resolvedStepMoves.length; i++) {
      const orig = resolvedStepMoves[i]!;
      const resolvedId = ctx.handles.idOf(orig.taskId, 'T');
      if (!resolvedId) {
        results.push({ index: i, input: `stepMoves[${i}] ${orig.taskId}`, status: 'rejected', reason: 'Adım tutamacı bulunamadı.' });
      } else if (movedIds.has(resolvedId)) {
        results.push({ index: i, input: `stepMoves[${i}] ${orig.taskId}`, status: 'applied', handle: orig.taskId });
      } else {
        results.push({ index: i, input: `stepMoves[${i}] ${orig.taskId}`, status: 'skipped', handle: orig.taskId, reason: 'Adım zaten o günde veya açık değil.' });
      }
    }
    for (let i = 0; i < normalizedRemovals.length; i++) {
      const orig = normalizedRemovals[i]!;
      const resolvedId = ctx.handles.idOf(orig.taskId, 'T');
      if (!resolvedId) {
        results.push({ index: i, input: `taskRemovals[${i}] ${orig.taskId}`, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' });
      } else if (removedIds.has(resolvedId)) {
        results.push({ index: i, input: `taskRemovals[${i}] ${orig.taskId}`, status: 'applied', handle: orig.taskId });
      } else {
        results.push({ index: i, input: `taskRemovals[${i}] ${orig.taskId}`, status: 'skipped', handle: orig.taskId, reason: 'Görev silinemedi veya bulunamadı.' });
      }
    }
    for (const entry of taskEditIndexMap) {
      const out = plan.taskEditOutcomes?.[entry.plannedIndex];
      results.push({
        index: entry.inputIndex,
        input: `taskEdits[${entry.inputIndex}] ${entry.handle}`,
        status: out?.status ?? 'skipped',
        handle: entry.handle,
        ...(out?.reason ? { reason: out.reason } : {}),
      });
    }
    for (const entry of customWorkIndexMap) {
      const out = plan.customWorkOutcomes?.[entry.plannedIndex];
      results.push({
        index: entry.inputIndex,
        input: `customWork[${entry.inputIndex}] ${entry.title}`,
        status: out?.status ?? 'skipped',
        ...(out?.taskId ? { handle: handleFor(out.taskId) } : {}),
        ...(out?.reason ? { reason: out.reason } : {}),
      });
    }
    for (let i = 0; i < (pins?.length ?? 0); i++) {
      const orig = pins![i]!;
      const resolvedId = ctx.handles.idOf(orig.task, 'T');
      if (!resolvedId) {
        results.push({ index: i, input: `pins[${i}] ${orig.task}`, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' });
      } else if (pinnedIds.has(resolvedId)) {
        results.push({
          index: i,
          input: `pins[${i}] ${orig.task}`,
          status: 'applied',
          handle: orig.task,
          reason: orig.pinned ? 'sabitlendi' : 'sabitleme kaldırıldı',
        });
      } else {
        results.push({ index: i, input: `pins[${i}] ${orig.task}`, status: 'skipped', handle: orig.task, reason: 'Görev zaten bu sabitleme durumunda.' });
      }
    }
    for (let i = 0; i < (rawOps.priorities?.length ?? 0); i++) {
      const orig = rawOps.priorities![i]!;
      const resolvedId = ctx.handles.idOf(orig.taskId, 'T');
      if (!resolvedId) {
        results.push({ index: i, input: `priorities[${i}] ${orig.taskId}`, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' });
      } else if (prioIds.has(resolvedId)) {
        results.push({ index: i, input: `priorities[${i}] ${orig.taskId}`, status: 'applied', handle: orig.taskId });
      } else {
        results.push({ index: i, input: `priorities[${i}] ${orig.taskId}`, status: 'skipped', handle: orig.taskId, reason: 'Görev zaten bu öncelik durumunda.' });
      }
    }

    // R7: writing modes (apply / propose) never return success without producing a change & card.
    if (executed.empty && mode !== 'dry_run') {
      const why =
        executed.warnings[0] ??
        results.find((r) => r.status !== 'applied' && r.reason)?.reason ??
        'Planlayıcı bu değişikliklerle yapılacak bir şey bulmadı.';
      throw new McpToolError('EMPTY_PLAN', why, { details: { results, warnings: executed.warnings } });
    }

    const cardRef = executed.cardId && scope.answerId ? `${scope.answerId}:${executed.cardId}` : executed.cardId ?? undefined;
    if (mode === 'apply' && resolvedCustomWork.length > 0 && executed.diff.length > 0) {
      triggerCalendarSyncInBackground({
        service: ctx.service,
        env: deps.env,
        userId: ctx.userId,
        log: deps.log,
      });
    }
    const head =
      mode === 'dry_run'
        ? `Önizleme (dry_run, hiçbir şey yazılmadı · ${executed.diff.length} değişiklik):`
        : mode === 'propose'
          ? `Öneri kartı gösterildi, henüz uygulanmadı (${executed.diff.length} değişiklik):`
          : `Uygulandı (${executed.diff.length} değişiklik); kartındaki "Geri al" hepsini geri alır:`;
    const text = [
      head,
      formatTaskDiff(executed.diff),
      formatItemResults(results),
      ...executed.warnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      text,
      ...(mode === 'dry_run'
        ? {}
        : {
            summary: mode === 'apply' ? `${label} — uygulandı; kartta Geri al var.` : `${label} — öneri; kartta Uygula ile yapılır.`,
          }),
      structured: {
        mode,
        ...(cardRef ? { card: cardRef } : {}),
        ...(executed.dailyLogId ? { dailyLogId: executed.dailyLogId } : {}),
        diff: executed.diff,
        results,
        warnings: executed.warnings,
      },
    };
  },
});

const setExamScope = tool({
  name: 'set_exam_scope',
  description:
    'Write which topics an exam covers, when the student says it ("vize ilk beş haftayı kapsıyor", "finalde Carnot da ' +
    'var"). Before planning for an exam that covers no topics yet, ask the student instead of guessing.',
  input: z.object({ scopes: step.examScopes }),
  annotations: { title: 'Sınav kapsamı', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan('Sınav kapsamı', `Sınav kapsamı yazıldı (${args.scopes.length})`),
  async run(scope, args) {
    return { text: joined(await setExamScopes(scope.ctx, args.scopes)), summary: 'Sınav kapsamı yazıldı; kartta Geri al var.' };
  },
});

const setTermWeek = tool({
  name: 'set_term_week',
  description: 'Set the teaching week it is now ("6. haftadayız"), when the student says it and get_state shows it unknown or wrong.',
  input: z.object({ entries: step.termWeeks }),
  annotations: { title: 'Dönem haftası', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: () => basePlan('Dönem haftası', 'Dönem haftası yazıldı'),
  async run(scope, args) {
    return { text: joined(await setTermWeeks(scope.ctx, args.entries)), summary: 'Dönem haftası güncellendi.' };
  },
});

const MistakeAddInputSchema = z.object({
  topicId: handle('Topic handle (K…) the mistake belongs to.').optional(),
  topic: handle('Topic handle (K…) — alias for topicId.').optional(),
  taskId: handle('Optional task handle (T…).').nullable().optional(),
  task: handle('Optional task handle (T…) — alias for taskId.').nullable().optional(),
  body: z.string().trim().min(2).max(300).describe('Concrete mistake in the student\'s words.'),
  correction: z.string().trim().max(600).nullable().optional().describe('Optional "Doğrusu" correction.'),
  tags: z.array(MistakeTagSchema).max(5).optional().describe('Optional error tags: C | M | S | T | A.'),
});

const MistakeEvidenceInputSchema = z.object({
  mistake: handle('Existing mistake handle (H…) that recurred (bumps occurrences++; reopens resolved mistakes with reopenedCount++).'),
  note: z.string().trim().min(1).max(600).describe('Short concrete evidence of this recurrence.'),
  task: handle('Optional task handle (T…).').optional(),
  attempt: handle('Optional attempt handle (A…).').optional(),
  day: dayField('Optional day the recurrence happened (daysAhead <= 0 or YYYY-MM-DD, default today).').optional(),
});

const MistakeCorrectionInputSchema = z.object({
  mistakeId: handle('Mistake handle (H…).').optional(),
  mistake: handle('Mistake handle (H…) — alias for mistakeId.').optional(),
  correction: z.string().trim().min(1).max(600).describe('"Doğrusu" correction text.'),
});

const tidyMistake = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

const updateMistakeBook = tool({
  name: 'update_mistake_book',
  description:
    'The mistake book (Hata defteri): add CONCRETE mistakes (with optional C/M/S/T/A `tags` and `correction`), attach ' +
    '`evidence[]` to recurring mistakes (automatically increments `occurrences`, reopens resolved entries with `reopenedCount++`), ' +
    'resolve entries (H…), or write "Doğrusu" (`corrections`). Warns with `similar: [H…]` when a new entry overlaps an existing ' +
    'open or closed mistake on the same topic. Defaults to `mode: "apply"`; pass `mode: "propose"` to emit a checkbox approval ' +
    `card in ${APP_NAME} without writing yet (the student checks which items to apply).`,
  input: z.object({
    mode: z
      .enum(['apply', 'propose'])
      .default('apply')
      .describe('apply (default): write immediately · propose: emit checkbox approval card without writing.'),
    add: z.array(MistakeAddInputSchema).max(15).optional(),
    evidence: z.array(MistakeEvidenceInputSchema).max(20).optional(),
    resolve: z.array(handle('Mistake handle (H…) to mark resolved.')).max(20).optional(),
    corrections: z.array(MistakeCorrectionInputSchema).max(15).optional(),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Hata defteri', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'propose' ? 'Hata defteri önerisi' : 'Hata defteri',
      `Hata defteri (${args.mode}): ${args.add?.length ?? 0} yeni, ${args.evidence?.length ?? 0} kanıt, ${args.resolve?.length ?? 0} çözüldü`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, today } = scope;
    const { handles, user, userId, snapshot } = ctx;
    const addList = args.add ?? [];
    const evidenceList = args.evidence ?? [];
    const resolveList = args.resolve ?? [];
    const correctionList = args.corrections ?? [];
    if (addList.length === 0 && evidenceList.length === 0 && resolveList.length === 0 && correctionList.length === 0) {
      throw new McpToolError('INVALID_PARAMS', 'Hata defterine yazılacak bir şey verilmedi (add, evidence, resolve veya corrections gerekli).');
    }

    // Resolve topics for `add` and load all mistakes (open & resolved) on those topics for similarity checks.
    const taskTopicMap = new Map(snapshot.context.tasks.map((t) => [t.id, t.topicId]));
    const topicTitleMap = new Map(snapshot.context.topics.map((t) => [t.id, t.title]));
    const resolvedAdds = addList.map((entry, index) => {
      const rawTopic = entry.topicId ?? entry.topic ?? null;
      const rawTask = entry.taskId ?? entry.task ?? null;
      const taskId = rawTask ? handles.idOf(rawTask, 'T') : null;
      const explicitTopicId = rawTopic ? handles.idOf(rawTopic, 'K') : null;
      const topicId = (taskId ? taskTopicMap.get(taskId) : undefined) ?? explicitTopicId;
      const body = tidyMistake(entry.body, 300);
      const correction = entry.correction ? tidyMistake(entry.correction, 600) : null;
      const tags = [...new Set(entry.tags ?? [])] as MistakeTag[];
      return { index, rawTopic, taskId, topicId, body, correction, tags };
    });

    // If a task wasn't in snapshot, look up its topic_id.
    const missingTaskIds = resolvedAdds.filter((a) => a.taskId && !a.topicId).map((a) => a.taskId!);
    if (missingTaskIds.length > 0) {
      const { data: extraTasks } = await user.from('tasks').select('id, topic_id').in('id', missingTaskIds);
      for (const row of extraTasks ?? []) {
        taskTopicMap.set(row.id, row.topic_id);
        for (const a of resolvedAdds) {
          if (a.taskId === row.id && !a.topicId) a.topicId = row.topic_id;
        }
      }
    }

    const touchedTopicIds = [...new Set(resolvedAdds.map((a) => a.topicId).filter((id): id is string => Boolean(id)))];
    const referencedMistakeIds = [
      ...new Set(
        [
          ...evidenceList.map((e) => handles.idOf(e.mistake, 'H')),
          ...resolveList.map((h) => handles.idOf(h, 'H')),
          ...correctionList.map((c) => handles.idOf(c.mistakeId ?? c.mistake, 'H')),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];

    const [topicMistakesRes, refMistakesRes, extraTopicsRes] = await Promise.all([
      touchedTopicIds.length > 0
        ? user
            .from('topic_mistakes')
            .select('id, topic_id, body, resolved_at, occurrences, reopened_count')
            .in('topic_id', touchedTopicIds)
        : Promise.resolve({ data: [], error: null }),
      referencedMistakeIds.length > 0
        ? user
            .from('topic_mistakes')
            .select('id, topic_id, body, resolved_at, occurrences, reopened_count')
            .in('id', referencedMistakeIds)
        : Promise.resolve({ data: [], error: null }),
      touchedTopicIds.filter((id) => !topicTitleMap.has(id)).length > 0
        ? user
            .from('topics')
            .select('id, title')
            .in('id', touchedTopicIds.filter((id) => !topicTitleMap.has(id)))
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (topicMistakesRes.error) throw new HttpError('internal', 'Database error during load topic mistakes.', { cause: topicMistakesRes.error });
    if (refMistakesRes.error) throw new HttpError('internal', 'Database error during load mistakes.', { cause: refMistakesRes.error });
    for (const t of extraTopicsRes.data ?? []) topicTitleMap.set(t.id, t.title);

    const existingForSimilarity = (topicMistakesRes.data ?? []).map((r) => ({
      id: r.id,
      topicId: r.topic_id,
      body: r.body,
      resolvedAt: r.resolved_at,
    }));
    const refMistakeById = new Map((refMistakesRes.data ?? []).map((r) => [r.id, r]));

    const similarAll = new Set<string>();
    const warnings: string[] = [];
    const results: ItemResult[] = [];

    // ---- PROPOSE MODE: emit checkbox approval card without writing anything ----
    if (args.mode === 'propose') {
      const proposalItems: MistakeProposalItem[] = [];
      let seq = 1;

      for (const item of resolvedAdds) {
        if (!item.topicId || item.body.length < 2) {
          results.push({ index: item.index, input: `add[${item.index}]`, status: 'rejected', reason: 'Konu tanınmadı veya metin çok kısa.' });
          continue;
        }
        const matches = findSimilarMistakes(item.topicId, item.body, existingForSimilarity);
        const similarHandles = matches.map((m) => handles.of('H', m.id));
        for (const h of similarHandles) similarAll.add(h);
        if (similarHandles.length > 0) {
          warnings.push(`"${item.body.slice(0, 60)}" için benzer kayıtlar: ${similarHandles.map((h) => `[${h}]`).join(', ')}`);
        }
        const pid = `p${seq++}`;
        proposalItems.push({
          id: pid,
          kind: 'add',
          topicId: item.topicId,
          topicTitle: topicTitleMap.get(item.topicId) ?? null,
          taskId: item.taskId,
          mistakeId: null,
          mistakeHandle: null,
          attemptId: null,
          body: item.body,
          correction: item.correction,
          tags: item.tags,
          happenedOn: null,
          similar: similarHandles,
        });
        results.push({
          index: item.index,
          input: `add[${item.index}] ${item.body.slice(0, 50)}`,
          status: 'applied',
          reason: similarHandles.length > 0 ? `önerildi (benzer: ${similarHandles.join(', ')})` : 'önerildi',
        });
      }

      for (let i = 0; i < evidenceList.length; i++) {
        const ev = evidenceList[i]!;
        const mistakeId = handles.idOf(ev.mistake, 'H');
        const row = mistakeId ? refMistakeById.get(mistakeId) : undefined;
        if (!mistakeId || !row) {
          results.push({ index: i, input: `evidence[${i}] ${ev.mistake}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
          continue;
        }
        const happenedOn = resolveDayParam(ev.day, today, { minDays: -90, maxDays: 0, field: `evidence[${i}].day` });
        const taskId = ev.task ? handles.idOf(ev.task, 'T') : null;
        const attemptId = ev.attempt ? resolvePermanentId(handles, ev.attempt, 'A') : null;
        const pid = `p${seq++}`;
        proposalItems.push({
          id: pid,
          kind: 'evidence',
          topicId: row.topic_id,
          topicTitle: topicTitleMap.get(row.topic_id) ?? null,
          taskId,
          mistakeId,
          mistakeHandle: handles.of('H', mistakeId),
          mistakeBody: row.body,
          wasResolved: row.resolved_at !== null,
          attemptId,
          body: tidyMistake(ev.note, 600),
          correction: null,
          tags: [],
          happenedOn,
          similar: [],
        });
        results.push({
          index: i,
          input: `evidence[${i}] ${ev.mistake}`,
          status: 'applied',
          handle: handles.of('H', mistakeId),
          reason: row.resolved_at !== null ? 'önerildi (yeniden açacak)' : 'önerildi',
        });
      }

      for (let i = 0; i < resolveList.length; i++) {
        const h = resolveList[i]!;
        const mistakeId = handles.idOf(h, 'H');
        const row = mistakeId ? refMistakeById.get(mistakeId) : undefined;
        if (!mistakeId || !row) {
          results.push({ index: i, input: `resolve[${i}] ${h}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
          continue;
        }
        const pid = `p${seq++}`;
        proposalItems.push({
          id: pid,
          kind: 'resolve',
          topicId: row.topic_id,
          topicTitle: topicTitleMap.get(row.topic_id) ?? null,
          taskId: null,
          mistakeId,
          mistakeHandle: handles.of('H', mistakeId),
          mistakeBody: row.body,
          attemptId: null,
          body: row.body,
          correction: null,
          tags: [],
          happenedOn: null,
          similar: [],
        });
        results.push({ index: i, input: `resolve[${i}] ${h}`, status: 'applied', handle: handles.of('H', mistakeId), reason: 'önerildi' });
      }

      for (let i = 0; i < correctionList.length; i++) {
        const c = correctionList[i]!;
        const rawH = c.mistakeId ?? c.mistake ?? '';
        const mistakeId = handles.idOf(rawH, 'H');
        const row = mistakeId ? refMistakeById.get(mistakeId) : undefined;
        const corr = tidyMistake(c.correction, 600);
        if (!mistakeId || !row || !corr) {
          results.push({ index: i, input: `corrections[${i}] ${rawH}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
          continue;
        }
        const pid = `p${seq++}`;
        proposalItems.push({
          id: pid,
          kind: 'correction',
          topicId: row.topic_id,
          topicTitle: topicTitleMap.get(row.topic_id) ?? null,
          taskId: null,
          mistakeId,
          mistakeHandle: handles.of('H', mistakeId),
          mistakeBody: row.body,
          attemptId: null,
          body: row.body,
          correction: corr,
          tags: [],
          happenedOn: null,
          similar: [],
        });
        results.push({ index: i, input: `corrections[${i}] ${rawH}`, status: 'applied', handle: handles.of('H', mistakeId), reason: 'önerildi' });
      }

      if (proposalItems.length === 0) {
        throw new McpToolError('EMPTY_PLAN', 'Önerilecek geçerli hata defteri değişikliği bulunamadı.', { details: { results } });
      }

      const cardId = ctx.answer.nextCardId('mistakes');
      ctx.answer.addCard({
        type: 'mistake_proposals',
        id: cardId,
        status: 'proposed',
        title: 'Hata defteri önerileri',
        items: proposalItems,
        appliedIds: [],
        error: null,
      });
      const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
      return {
        text: [
          `Hata defteri öneri kartı hazırlandı (${proposalItems.length} madde, henüz yazılmadı); öğrenci istediklerini seçip uygulayabilir:`,
          formatItemResults(results),
          ...warnings.map((w) => `Uyarı: ${w}`),
        ]
          .filter(Boolean)
          .join('\n\n'),
        summary: `Hata defteri için ${proposalItems.length} öneri hazır: kartta seçip uygula.`,
        structured: {
          mode: 'propose',
          card: cardRef,
          items: proposalItems,
          similar: [...similarAll],
          results,
          warnings,
        },
      };
    }

    // ---- APPLY MODE (default) ----
    const cardItems: MemoryUpdatesCard['items'] = [];
    const added: { mistake: string; topic: string; body: string; tags: MistakeTag[]; similar: string[] }[] = [];
    const evidences: { mistake: string; occurrences: number; reopened: boolean; reopenedCount: number }[] = [];
    const resolved: string[] = [];
    const corrected: string[] = [];

    for (const item of resolvedAdds) {
      if (!item.topicId || item.body.length < 2) {
        results.push({ index: item.index, input: `add[${item.index}]`, status: 'rejected', reason: 'Konu tanınmadı veya metin çok kısa.' });
        continue;
      }
      const matches = findSimilarMistakes(item.topicId, item.body, existingForSimilarity);
      const similarHandles = matches.map((m) => handles.of('H', m.id));
      const exactOpenDup = existingForSimilarity.find(
        (m) => m.topicId === item.topicId && m.resolvedAt === null && m.body.toLocaleLowerCase('tr') === item.body.toLocaleLowerCase('tr'),
      );
      if (exactOpenDup) {
        const dupH = handles.of('H', exactOpenDup.id);
        similarAll.add(dupH);
        warnings.push(`Aynı açık kayıt zaten var: [${dupH}] (tekrar için evidence[] kullanabilirsin).`);
        results.push({ index: item.index, input: `add[${item.index}]`, status: 'skipped', handle: dupH, reason: 'Aynı açık kayıt zaten var.' });
        continue;
      }
      for (const h of similarHandles) similarAll.add(h);
      if (similarHandles.length > 0) {
        warnings.push(`"${item.body.slice(0, 60)}" için benzer kayıtlar: ${similarHandles.map((h) => `[${h}]`).join(', ')}`);
      }
      const { data: inserted, error } = await user
        .from('topic_mistakes')
        .insert({
          user_id: userId,
          topic_id: item.topicId,
          body: item.body,
          task_id: item.taskId,
          tags: item.tags,
          ...(item.correction ? { correction: item.correction } : {}),
        })
        .select('id')
        .single();
      if (error || !inserted) {
        results.push({ index: item.index, input: `add[${item.index}]`, status: 'rejected', reason: error?.message ?? 'Yazılamadı.' });
        continue;
      }
      const h = handles.of('H', inserted.id);
      const k = handles.of('K', item.topicId);
      existingForSimilarity.push({ id: inserted.id, topicId: item.topicId, body: item.body, resolvedAt: null });
      snapshot.context.openMistakes.push({ id: inserted.id, topicId: item.topicId, body: item.body });
      added.push({ mistake: h, topic: k, body: item.body, tags: item.tags, similar: similarHandles });
      cardItems.push({ kind: 'mistake', id: inserted.id, label: item.body, action: 'added', note: similarHandles.length > 0 ? `Benzer: ${similarHandles.join(', ')}` : null });
      results.push({
        index: item.index,
        input: `add[${item.index}] ${item.body.slice(0, 50)}`,
        status: 'applied',
        handle: h,
        ...(similarHandles.length > 0 ? { reason: `eklendi (benzer: ${similarHandles.join(', ')})` } : {}),
      });
    }

    for (let i = 0; i < evidenceList.length; i++) {
      const ev = evidenceList[i]!;
      const mistakeId = handles.idOf(ev.mistake, 'H');
      const before = mistakeId ? refMistakeById.get(mistakeId) : undefined;
      if (!mistakeId || !before) {
        results.push({ index: i, input: `evidence[${i}] ${ev.mistake}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
        continue;
      }
      const happenedOn = resolveDayParam(ev.day, today, { minDays: -90, maxDays: 0, field: `evidence[${i}].day` });
      const taskId = ev.task ? handles.idOf(ev.task, 'T') : null;
      const attemptId = ev.attempt ? resolvePermanentId(handles, ev.attempt, 'A') : null;
      const wasResolved = before.resolved_at !== null;
      const { error: evErr } = await user.from('mistake_evidences').insert({
        user_id: userId,
        mistake_id: mistakeId,
        note: tidyMistake(ev.note, 600),
        task_id: taskId,
        attempt_id: attemptId,
        happened_on: happenedOn,
      });
      if (evErr) {
        results.push({ index: i, input: `evidence[${i}] ${ev.mistake}`, status: 'rejected', reason: evErr.message });
        continue;
      }
      // Read back updated occurrences/reopened_count set atomically by mistake_evidences_touch_mistake().
      const { data: after } = await user
        .from('topic_mistakes')
        .select('occurrences, reopened_count, resolved_at')
        .eq('id', mistakeId)
        .maybeSingle();
      const occurrences = after?.occurrences ?? before.occurrences + 1;
      const reopenedCount = after?.reopened_count ?? (wasResolved ? before.reopened_count + 1 : before.reopened_count);
      before.resolved_at = after?.resolved_at ?? null;
      before.occurrences = occurrences;
      before.reopened_count = reopenedCount;
      const h = handles.of('H', mistakeId);
      evidences.push({ mistake: h, occurrences, reopened: wasResolved, reopenedCount });
      cardItems.push({
        kind: 'mistake',
        id: mistakeId,
        label: before.body,
        action: 'added',
        note: wasResolved ? `Geri döndü (×${occurrences})` : `Tekrar etti (×${occurrences})`,
      });
      results.push({
        index: i,
        input: `evidence[${i}] ${h}`,
        status: 'applied',
        handle: h,
        reason: wasResolved ? `yeniden açıldı (×${occurrences}, geri dönüş: ${reopenedCount})` : `kanıt eklendi (×${occurrences})`,
      });
    }

    const resolveIds = resolveList.map((h) => handles.idOf(h, 'H')).filter((id): id is string => Boolean(id));
    if (resolveIds.length > 0) {
      const { data: resolvedRows, error: resErr } = await user
        .from('topic_mistakes')
        .update({ resolved_at: new Date().toISOString() })
        .in('id', resolveIds)
        .is('resolved_at', null)
        .select('id, body');
      if (resErr) throw new HttpError('internal', 'Database error during resolve mistakes.', { cause: resErr });
      const resolvedIdSet = new Set((resolvedRows ?? []).map((r) => r.id));
      for (const row of resolvedRows ?? []) {
        const h = handles.of('H', row.id);
        resolved.push(h);
        cardItems.push({ kind: 'mistake', id: row.id, label: row.body, action: 'resolved', note: null });
      }
      for (let i = 0; i < resolveList.length; i++) {
        const h = resolveList[i]!;
        const id = handles.idOf(h, 'H');
        if (!id) results.push({ index: i, input: `resolve[${i}] ${h}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
        else if (resolvedIdSet.has(id)) results.push({ index: i, input: `resolve[${i}] ${h}`, status: 'applied', handle: handles.of('H', id), reason: 'kapatıldı' });
        else results.push({ index: i, input: `resolve[${i}] ${h}`, status: 'skipped', handle: handles.of('H', id), reason: 'Zaten kapalı.' });
      }
      snapshot.context.openMistakes = snapshot.context.openMistakes.filter((open) => !resolvedIdSet.has(open.id));
    }

    for (let i = 0; i < correctionList.length; i++) {
      const c = correctionList[i]!;
      const rawH = c.mistakeId ?? c.mistake ?? '';
      const id = handles.idOf(rawH, 'H');
      const corr = tidyMistake(c.correction, 600);
      if (!id || !corr) {
        results.push({ index: i, input: `corrections[${i}] ${rawH}`, status: 'rejected', reason: 'Hata kaydı bulunamadı.' });
        continue;
      }
      const { data: updated, error: corrErr } = await user
        .from('topic_mistakes')
        .update({ correction: corr })
        .eq('id', id)
        .select('id, body')
        .maybeSingle();
      if (corrErr || !updated) {
        results.push({ index: i, input: `corrections[${i}] ${rawH}`, status: 'rejected', reason: corrErr?.message ?? 'Yazılamadı.' });
        continue;
      }
      const h = handles.of('H', updated.id);
      corrected.push(h);
      cardItems.push({ kind: 'mistake', id: updated.id, label: tidyMistake(`${updated.body} → doğrusu: ${corr}`, 300), action: 'added', note: null });
      results.push({ index: i, input: `corrections[${i}] ${h}`, status: 'applied', handle: h, reason: 'doğrusu yazıldı' });
    }

    if (cardItems.length > 0) {
      ctx.answer.addCard({ type: 'memory_updates', id: ctx.answer.nextCardId('notes'), items: cardItems.slice(0, 40) });
      ctx.invalidate.add('mistakes');
    }

    const text = [
      'Hata defteri güncellendi:',
      formatItemResults(results),
      ...warnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      text,
      summary: 'Hata defteri güncellendi.',
      structured: {
        mode: 'apply',
        added,
        evidences,
        resolved,
        corrected,
        similar: [...similarAll],
        results,
        warnings,
      },
    };
  },
});

/** The rule's name in the student's list; asking for it twice keeps one. */
export const EXAM_EVE_RULE = 'Sınavdan önceki gün o dersin yeni konusu planlanmaz.';

const updateStandingRules = tool({
  name: 'update_standing_rules',
  description:
    'Standing plan rules the weekly planner follows EVERY week ("her hafta cuma hafif olsun"); remove rules (P…). ' +
    'One-week wishes go in preview_plan\'s request instead. noNewTopicBeforeExam keeps a course\'s new topics off the day ' +
    'before its exam in every weekly and daily plan; change_tasks moves are not bound by it, so check those yourself.',
  input: z.object({
    add: step.standingDirectives.optional(),
    remove: step.removeDirectiveIds.optional(),
    noNewTopicBeforeExam: z.boolean().optional().describe('true: keep this rule (no model is asked). To drop it, remove its P… handle.'),
  }),
  annotations: { title: 'Kalıcı plan kuralları', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: () => basePlan('Kalıcı plan kuralları', 'Kalıcı plan kuralları güncellendi'),
  async run(scope, args) {
    const ready = args.noNewTopicBeforeExam ? [{ label: EXAM_EVE_RULE, directives: { ...EMPTY_DIRECTIVES, noNewTopicBeforeExam: true } }] : [];
    const blocks = await manageDirectives(scope.ctx, args.add ?? [], args.remove ?? [], ready);
    if (blocks.length === 0) return { text: 'Eklenecek ya da silinecek bir kural verilmedi.', isError: true };
    return { text: joined(blocks), summary: 'Kalıcı plan kuralları güncellendi.' };
  },
});

const updateMemories = tool({
  name: 'update_memories',
  description:
    'Lasting facts about how this student studies — said by them or plain from the conversation (never a schedule, never a ' +
    `mistake, never what memory already holds) — shared with ${APP_NAME}'s own assistant; forget memories (M…) on request.`,
  input: z.object({ save: step.memoriesToSave.optional(), forget: step.forgetMemoryIds.optional() }),
  annotations: { title: 'Asistan hafızası', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  // Memories reach every later answer's prompt: a write like any other (security report R-05).
  writes: true,
  plan: () => basePlan('Hafıza', 'Hafıza güncellendi'),
  async run(scope, args) {
    const blocks = await manageMemories(scope.ctx, args.save ?? [], args.forget ?? []);
    if (blocks.length === 0) return { text: 'Kaydedilecek ya da unutulacak bir şey verilmedi.', isError: true };
    return { text: joined(blocks), summary: 'Hafıza güncellendi.' };
  },
});

const BUTTON_WORD: Record<CardOp, string> = { apply: 'Uygula', add_on_top: 'Üstüne ekle', undo: 'Geri al', dismiss: 'Vazgeç' };

const pressCardButton = tool({
  name: 'press_card_button',
  description:
    'Press a button on a card for the student — only when they ask you to ("uygula", "geri al"): apply a plan preview or a ' +
    'proposed change set, add_on_top (a weekly preview again, keeping what is planned), undo an applied plan, change set ' +
    'or exam scope, dismiss. Card references come with the results of the other tools.',
  input: z.object({
    card: z.string().min(10).max(90).describe('The card reference "<answer id>:<card id>" a tool result gave.'),
    button: CardOpSchema,
    selectedIds: z
      .array(z.string().min(1).max(60))
      .max(40)
      .optional()
      .describe('Optional subset of proposal item ids to apply on a mistake_proposals card (defaults to all).'),
  }),
  annotations: { title: 'Kart düğmesi', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `Kart: ${BUTTON_WORD[args.button]}`),
  async run(scope, args) {
    const ref = parseCardRef(args.card);
    if (!ref) return { text: `"${args.card}" bir kart referansı değil ("<cevap id>:<kart id>").`, isError: true };
    const { deps, ctx, conversation, today } = scope;

    // 7.2 MAS undo cards stay on the MAS side of the glass wall (revert_mas_change_set via mas/undo.ts).
    const existingCards = (await conversation.cardsOf([ref.messageId])).get(ref.messageId) ?? [];
    const targetIndex = existingCards.findIndex((card) => card.id === ref.cardId);
    const targetCard = targetIndex >= 0 ? existingCards[targetIndex] : undefined;
    if (targetCard?.type === 'mas_change_set') {
      if (args.button !== 'undo') {
        throw new McpToolError('INVALID_PARAMS', 'Bu MAS kartında yalnızca "undo" (Geri al) düğmesi vardır.');
      }
      if (targetCard.status !== 'applied') {
        throw new McpToolError('VERSION_CONFLICT', 'Bu MAS değişikliği zaten geri alınmış.');
      }
      try {
        const reverted = await revertMasUndoBatch(ctx.user, targetCard.batchId);
        const updatedCard = { ...targetCard, status: 'reverted' as const, error: null };
        const nextCards = [...existingCards];
        nextCards[targetIndex] = updatedCard;
        await conversation.saveCards(ref.messageId, nextCards);
        ctx.invalidate.add('mas');
        ctx.invalidate.add('threads');
        return {
          text: ['Geri al yapıldı.', renderCard(ref.messageId, updatedCard)].join('\n\n'),
          label: 'Kart: MAS geri alındı',
          structured: {
            card: args.card,
            button: args.button,
            status: updatedCard.status,
            batchId: targetCard.batchId,
            reverted,
          },
        };
      } catch (error) {
        if (error instanceof HttpError) {
          const nextCards = [...existingCards];
          nextCards[targetIndex] = { ...targetCard, error: error.message };
          await conversation.saveCards(ref.messageId, nextCards);
        }
        throw error;
      }
    }

    const result = await cardAction(
      {
        service: ctx.service,
        user: ctx.user,
        userId: ctx.userId,
        env: deps.env,
        log: deps.log,
        settings: deps.settings,
        conversation,
        actor: deps.session.actorKind,
        handles: ctx.handles,
      },
      { messageId: ref.messageId, cardId: ref.cardId, op: args.button, today, selectedIds: args.selectedIds },
    );
    for (const family of result.invalidate) ctx.invalidate.add(family);
    const pressed = result.cards.find((card) => card.id === ref.cardId);
    const added = result.cards.filter((card) => card.id !== ref.cardId && !card.id.startsWith('replies'));
    return {
      text: [
        `${BUTTON_WORD[args.button]} yapıldı.`,
        ...(result.diff && result.diff.length > 0 ? [formatTaskDiff(result.diff)] : []),
        ...(pressed ? [renderCard(ref.messageId, pressed)] : []),
        ...(args.button === 'add_on_top' ? added.slice(-1).map((card) => renderCard(ref.messageId, card)) : []),
      ].join('\n\n'),
      label: `Kart: ${BUTTON_WORD[args.button]}`,
      structured: {
        card: args.card,
        button: args.button,
        status: pressed && 'status' in pressed ? pressed.status : null,
        ...(result.diff ? { diff: result.diff } : {}),
        ...(result.warnings ? { warnings: result.warnings } : {}),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Documents, quizzes, cards — the outside AI writes, Tekrar shows
// ---------------------------------------------------------------------------
const topicsField = z.array(handle('Topic handle (K…).')).min(1).max(4).describe('Topics (K…) it covers.');
const taskField = handle('The task (T…) it is for — a quiz, spaced_review, problem_set, advanced_problems, mock_exam, or mixed set whose score it records.').optional();
const briefField = z
  .string()
  .max(1000)
  .describe('What to emphasise, one or two sentences: the student\'s request, their mistakes. Write "Türkçe hazırla" here for a Turkish document; otherwise it is English, like the courses.');
const filesField = z.array(handle('Library file (E…).')).max(4).optional().describe('Library files (E…) to base it on: their text goes into the brief.');

const MATERIAL_LABEL = { worksheet: 'Çalışma kâğıdı', formula_sheet: 'Formül kâğıdı', summary: 'Konu özeti', mock_exam: 'Deneme sınavı' } as const;

const createStudyMaterial = tool({
  name: 'create_study_material',
  description:
    `A printable study document opened on ${APP_NAME}'s canvas: worksheet (summary, formulas, worked problems), formula_sheet, ` +
    `summary or mock_exam. Call it first WITHOUT content: you get the brief ${APP_NAME}'s writer would get (including no a/b/c ` +
    'sub-parts and end-only answer-key rules). Write the document from it and call again with the same arguments and content. ' +
    'For mock_exam and worksheet, pass structured `content.questions[]` (id, topic K…, optional pattern O…, points, prompt, ' +
    'answer, optional rubric[]) so read_document and record_attempt can grade against it and save_document can render BOOX ' +
    '1-question-per-page PDFs. Never paste the document into the chat.',
  input: z.object({
    kind: z.enum(['worksheet', 'formula_sheet', 'summary', 'mock_exam']),
    topics: topicsField,
    task: taskField,
    questionCount: z.number().int().min(1).max(20).optional().describe('Problems to write; default 10.'),
    brief: briefField,
    files: filesField,
    content: McpStudyMaterialDraftSchema.optional().describe(
      'The document you wrote from the brief: title, markdown (optional when questions[] is given), and optional structured questions[] for mock_exam/worksheet.',
    ),
  }),
  annotations: { title: 'Çalışma belgesi', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? `📄 ${MATERIAL_LABEL[args.kind]}` : null, `📄 ${MATERIAL_LABEL[args.kind]}`, args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['study_material', args.content]]) : new Map(),
    pointAt: (handles) => refsOf(handles, [['task', args.task]]),
  }),
  async run(scope, args) {
    for (const q of args.content?.questions ?? []) {
      if (q.pattern && !resolvePermanentId(scope.ctx.handles, q.pattern, 'O')) {
        throw new McpToolError('NOT_FOUND', `${q.pattern} örüntüsü bulunamadı.`);
      }
    }
    const blocks = await runMaterials(
      scope.ctx,
      [{ kind: args.kind, topicIds: args.topics, taskId: args.task ?? null, questionCount: args.questionCount ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_study_material');
    if (brief) return brief;
    const opened = scope.ctx.answer.canvas;
    const docHandle = opened && scope.answerId ? scope.ctx.handles.of('Z', scope.answerId) : null;
    const questions = opened?.kind === 'material' ? opened.questions : undefined;
    const pointTotal =
      questions && questions.length > 0 ? roundPoints(questions.reduce((sum, q) => sum + q.points, 0)) : undefined;
    return {
      text: [joined(blocks), ...(docHandle ? [`Belge tutamacı (read_document / save_document için): ${docHandle}`] : [])].join('\n\n'),
      summary: opened ? `${MATERIAL_LABEL[args.kind]} tuvalde açıldı.` : `${MATERIAL_LABEL[args.kind]} yazılamadı; nedeni yukarıda.`,
      isError: opened === null,
      ...(docHandle
        ? {
            structured: {
              document: docHandle,
              ...(questions && questions.length > 0 ? { questionsCount: questions.length, pointTotal } : {}),
            },
          }
        : {}),
    };
  },
});

const createQuiz = tool({
  name: 'create_quiz',
  description:
    `A quiz the student solves on ${APP_NAME}'s live canvas, one question at a time, with its animations: quiz (one topic or ` +
    `more) or mixed_set (2–4 topics, interleaved A B C A B A by ${APP_NAME}). Tied to a quiz task or a mixed set (task), the ` +
    'score is recorded there, through the same rules as the task screen. Call it first WITHOUT content to get the brief, ' +
    `write the questions, call again with content. Then tell the student it is open in ${APP_NAME}; read the outcome with ` +
    'get_quiz_result. If they would rather answer here, ask the questions one by one and send their answers with ' +
    'submit_quiz_answers. Never give away an answer they have not given.',
  input: z.object({
    kind: z.enum(['quiz', 'mixed_set']),
    topics: topicsField,
    task: taskField,
    questionCount: z.number().int().min(3).max(24).optional().describe('Questions to write; default 10.'),
    brief: briefField,
    files: filesField,
    content: QuizDraftSchema.optional().describe('The questions you wrote from the brief, each on one listed topic (K…).'),
  }),
  annotations: { title: 'Canlı sınav', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? `📝 ${args.kind === 'mixed_set' ? 'Karışık set' : 'Mini sınav'}` : null, args.kind === 'mixed_set' ? '📝 Karışık set' : '📝 Mini sınav', args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['quiz', args.content]]) : new Map(),
    // R14: ensure an out-of-window scorable task is loaded into the snapshot so its score links back.
    pointAt: (handles) => refsOf(handles, [['task', args.task]]),
  }),
  async run(scope, args) {
    for (const q of args.content?.questions ?? []) {
      if (q.pattern && !resolvePermanentId(scope.ctx.handles, q.pattern, 'O')) {
        throw new McpToolError('NOT_FOUND', `${q.pattern} örüntüsü bulunamadı.`);
      }
    }
    const blocks = await runMaterials(
      scope.ctx,
      [{ kind: args.kind, topicIds: args.topics, taskId: args.task ?? null, questionCount: args.questionCount ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_quiz');
    if (brief) return brief;
    const quiz = scope.ctx.answer.canvas;
    if (quiz?.kind !== 'quiz' || !scope.answerId) return { text: joined(blocks), summary: 'Sınav yazılamadı; nedeni yukarıda.', isError: true };
    const handle = scope.ctx.handles.of('Z', scope.answerId);
    return {
      text: [joined(blocks), `Sınavın tutamacı: ${handle} (get_quiz_result / submit_quiz_answers / quiz_to_mistake_book için).`].join('\n\n'),
      summary: `${quiz.mode === 'mixed_set' ? 'Karışık set' : 'Mini sınav'} [${handle}] tuvalde: "${quiz.title}", ${quiz.questions.length} soru. Çözmeye başlayabilirsin.`,
      label: `📝 "${quiz.title}" tuvalde — çözmeye hazır`,
      structured: { quiz: handle, questionCount: quiz.questions.length },
    };
  },
});

/** The quiz a Z handle names, as its answer row keeps it. */
async function loadQuiz(scope: CallScope, value: string) {
  const messageId = scope.ctx.handles.idOf(value, 'Z');
  if (!messageId) throw new HttpError('not_found', `${value} bilinmiyor: create_quiz'in verdiği Z… tutamacını kullan.`);
  const { data, error } = await scope.ctx.user.from('assistant_messages').select('id, thread_id, canvas_artifact').eq('id', messageId).maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load quiz.', { cause: error });
  const quiz = QuizArtifactSchema.safeParse(data?.canvas_artifact);
  if (!data || !quiz.success) throw new HttpError('not_found', 'Bu sınav bulunamadı.');
  return { messageId, threadId: data.thread_id, quiz: quiz.data };
}

const getQuizResult = tool({
  name: 'get_quiz_result',
  description:
    'How the student did on a canvas quiz (Z…): the score per topic, each wrong answer with what they chose and the key, ' +
    'and the notes they wrote on questions while solving. "Not finished yet" while they are still solving it.',
  input: z.object({ quiz: handle('Quiz handle (Z…) from create_quiz.') }),
  annotations: { title: 'Sınav sonucu', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.quiz} sonucu okundu`),
  async run(scope, args) {
    const { messageId, quiz } = await loadQuiz(scope, args.quiz);
    const { handles } = scope.ctx;
    const { data: notes } = await scope.ctx.user.from('quiz_notes').select('question_id, body').eq('message_id', messageId);
    const noted = quizNotesText(
      { messageId, quiz, notes: (notes ?? []).map((row) => ({ questionId: row.question_id, body: row.body })) },
      (topicId) => handles.of('K', topicId),
    );
    if (!quiz.result) {
      const answeredNote = (notes ?? []).length > 0 ? `\n\nÖğrencinin şimdiye kadarki notları:\n${noted}` : '';
      return {
        text: `"${quiz.title}" henüz bitirilmedi (${quiz.questions.length} soru). Öğrenci ${APP.at} çözüyor.${answeredNote}`,
        structured: { quiz: args.quiz, finished: false, total: quiz.questions.length },
      };
    }
    const result = quiz.result;
    const wrong = result.answers.filter((answer) => !answer.correct);
    const patternIds = [
      ...new Set(
        (result.byPattern ?? [])
          .map((p) => p.patternId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ];
    const patternTitles = new Map<string, string>();
    if (patternIds.length > 0) {
      const { data: patRows } = await scope.ctx.user
        .from('topic_patterns')
        .select('id, title')
        .in('id', patternIds);
      for (const row of patRows ?? []) patternTitles.set(row.id, row.title);
    }
    const byPatternOut = (result.byPattern ?? []).map((entry) => {
      const title = entry.patternId ? patternTitles.get(entry.patternId) : undefined;
      return {
        pattern: entry.pattern,
        ...(title ? { title } : {}),
        correct: entry.correct,
        total: entry.total,
      };
    });
    const lines = [
      `"${quiz.title}": ${result.correct}/${result.total} doğru · ${result.recorded === 'none' ? 'bir göreve işlenmedi' : result.recorded === 'mixed_set' ? 'karışık sete işlendi' : 'sınav görevine işlendi'}`,
      ...result.byTopic.map((topic) => `- [${handles.of('K', topic.topicId)}] ${topic.correct}/${topic.total}`),
    ];
    if (byPatternOut.length > 0) {
      lines.push(
        '',
        'Örüntü bazında:',
        ...byPatternOut.map((p) => `- [${p.pattern}]${p.title ? ` ${p.title}` : ''}: ${p.correct}/${p.total}`),
      );
    }
    if (wrong.length > 0) {
      lines.push('', 'Yanlışlar:');
      for (const answer of wrong) {
        const question = quiz.questions.find((row) => row.id === answer.questionId);
        if (!question) continue;
        const chosen = answer.choiceIndex === null ? 'açık uçlu, kendi değerlendirmesi: yanlış' : question.choices[answer.choiceIndex] ?? '—';
        lines.push(
          `- ${question.id} [${handles.of('K', question.topicId)}]${question.pattern ? ` [${question.pattern}]` : ''}: ${question.prompt.replace(/\s+/g, ' ').slice(0, 300)}`,
          `  seçtiği: ${chosen} · doğrusu: ${question.answer.replace(/\s+/g, ' ').slice(0, 300)}`,
        );
      }
    }
    if ((notes ?? []).length > 0) lines.push('', 'Öğrencinin soru notları:', noted);
    return {
      text: lines.join('\n'),
      structured: {
        quiz: args.quiz,
        finished: true,
        correct: result.correct,
        total: result.total,
        byTopic: result.byTopic.map((t) => ({ topic: handles.of('K', t.topicId), correct: t.correct, total: t.total })),
        ...(byPatternOut.length > 0 ? { byPattern: byPatternOut } : {}),
      },
    };
  },
});

const submitQuizAnswers = tool({
  name: 'submit_quiz_answers',
  description:
    `The student answered a canvas quiz here in the chat instead: send their answers and ${APP_NAME} scores them itself (never ` +
    'score it yourself) and records the score on the quiz task or mixed set, exactly as the canvas would. choice is the ' +
    '0-based index of the option they picked; an open question gets selfCorrect — the student\'s own "doğru yaptım / ' +
    'yanlış yaptım" after seeing the answer.',
  input: z.object({
    quiz: handle('Quiz handle (Z…).'),
    answers: z
      .array(
        z.object({
          question: z.string().min(1).max(20).describe('Question id: q1, q2…'),
          choice: z.number().int().min(0).max(5).nullable().optional(),
          selfCorrect: z.boolean().nullable().optional(),
        }),
      )
      .min(1)
      .max(40),
  }),
  annotations: { title: 'Sınavı puanla', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `${args.quiz} puanlandı`),
  async run(scope, args) {
    const { messageId } = await loadQuiz(scope, args.quiz);
    const { ctx, deps, today } = scope;
    const answers = args.answers.map((answer) =>
      QuizAnswerSchema.parse({ questionId: answer.question, choiceIndex: answer.choice ?? null, selfCorrect: answer.selfCorrect ?? null }),
    );
    const response = await recordQuizResult(
      {
        service: ctx.service,
        user: ctx.user,
        userId: ctx.userId,
        model: `🔌 ${deps.connection.name}`,
        actor: deps.session.actorKind,
        llm: () => createLlmProvider(deps.env, deps.settings.model, deps.settings.apiKey, deps.settings.effort),
      },
      { messageId, answers, today },
    );
    for (const family of response.invalidate) ctx.invalidate.add(family);
    const result = response.artifact.kind === 'quiz' ? response.artifact.result : null;
    const passed = result && result.total > 0 ? result.correct / result.total >= 0.6 : null;
    return {
      text: [
        result ? `${result.correct}/${result.total} doğru.` : 'Puanlandı.',
        ...(response.note ? [response.note] : []),
        ...(response.cardsAdded > 0 ? [`${response.cardsAdded} yanlış Kartlar'a eklendi.`] : []),
        'Ayrıntı için get_quiz_result.',
      ].join(' '),
      label: result ? `${args.quiz}: ${result.correct}/${result.total} doğru` : `${args.quiz} puanlandı`,
      structured: {
        quiz: args.quiz,
        correct: result?.correct ?? null,
        total: result?.total ?? null,
        passed,
        recorded: result?.recorded ?? null,
        dailyLogId: result?.dailyLogId ?? null,
        ...(result?.byPattern && result.byPattern.length > 0 ? { byPattern: result.byPattern } : {}),
        ...(response.note ? { note: response.note } : {}),
      },
    };
  },
});

const quizToMistakeBook = tool({
  name: 'quiz_to_mistake_book',
  description: 'Write a finished quiz\'s wrong answers into the mistake book, each with its key as "Doğrusu" — when the student wants it.',
  input: z.object({ quiz: handle('Quiz handle (Z…).') }),
  annotations: { title: 'Yanlışları hata defterine', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `${args.quiz} yanlışları hata defterine`),
  async run(scope, args) {
    const { messageId } = await loadQuiz(scope, args.quiz);
    const { ctx } = scope;
    const response = await addQuizMistakes({ service: ctx.service, user: ctx.user, userId: ctx.userId }, messageId);
    for (const family of response.invalidate) ctx.invalidate.add(family);
    return { text: response.mistakesAdded > 0 ? `${response.mistakesAdded} yanlış hata defterine yazıldı.` : 'Yanlışların hepsi zaten hata defterinde.' };
  },
});

const createFlashcards = tool({
  name: 'create_flashcards',
  description:
    `Flashcards for Kartlar (spaced repetition), written as DRAFTS the student approves (on the card in ${APP_NAME}, or ` +
    'press_card_button apply when they ask). From the topics\' material and mistakes, from library files (files), or ' +
    'rewriting cards they keep forgetting (rewriteCards). Call it first WITHOUT content for the brief, then with content. ' +
    'Never write the cards into the chat.',
  input: z.object({
    topics: z.array(handle('Topic handle (K…).')).max(4).describe('Topics (K…) the cards are on.'),
    files: filesField,
    rewriteCards: z.array(handle('Card handle (C…).')).max(20).optional().describe('Cards (C…) to split or ask another way.'),
    count: z.number().int().min(1).max(40).optional().describe('Cards to write; default 12.'),
    brief: z.string().max(1000).describe('What the cards should cover: the student\'s request, their mistakes.'),
    content: FlashcardDraftSchema.optional().describe('The cards you wrote from the brief.'),
  }),
  annotations: { title: 'Kart taslakları', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? '🃏 Kart taslakları' : null, '🃏 Kart taslakları', args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['flashcards', args.content]]) : new Map(),
  }),
  async run(scope, args) {
    const source = (args.rewriteCards?.length ?? 0) > 0 ? 'cards' : (args.files?.length ?? 0) > 0 ? 'files' : 'topics';
    const blocks = await runFlashcards(
      scope.ctx,
      [{ topicIds: args.topics, cardIds: args.rewriteCards ?? [], source, count: args.count ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_flashcards');
    if (brief) return brief;
    const made = scope.ctx.answer.cards.some((card) => card.type === 'card_drafts');
    return {
      text: joined(blocks),
      summary: made ? 'Kart taslakları hazır: kartta ya da Kartlar sayfasında onayla.' : 'Kartlar yazılamadı; nedeni yukarıda.',
      isError: !made,
    };
  },
});

const feynmanReview = tool({
  name: 'feynman_review',
  description:
    'The Feynman check: evaluate the student\'s explanation of a topic against its syllabus place, lecturer material, ' +
    'topic briefing pre-questions (4.1), and any previous Feynman review\'s missing items (4.2). Opens on the canvas\'s ' +
    'Feynman tab (showing any attached `files` E… page photos) and saves the review into `feynman_reviews` history for ' +
    '`read_telemetry(view:"feynman")`. Call first WITHOUT content (read-only) for the brief, then with content (Turkish; ' +
    'optionally include `preQuestionCheck[]`, `closedSinceLast[]`, `stillMissing[]`).',
  input: z.object({
    topic: handle('Topic handle (K…) the explanation is about.'),
    task: handle('A Feynman task (T…) it was written for.').optional(),
    explanation: z.string().min(20).max(12_000).describe('The student\'s explanation, as they wrote it.'),
    files: filesField,
    content: FeynmanReviewDraftSchema.optional().describe('Your review, written from the brief (optional preQuestionCheck, closedSinceLast, stillMissing).'),
  }),
  annotations: { title: 'Feynman kontrolü', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  readOnlyArgs: (args) => !drafted(args.content),
  plan(args) {
    return {
      ...basePlan(drafted(args.content) ? `🧠 Feynman kontrolü: ${args.topic}` : null, '🧠 Feynman kontrolü', args.explanation),
      files: args.files ?? [],
      drafts: drafted(args.content) ? new Map([['feynman_review', args.content]]) : new Map(),
      // The check finds its topic among the rows pointed at, as when the student tags it with @.
      pointAt: (handles) => refsOf(handles, [['topic', args.topic], ['task', args.task]]),
    };
  },
  async run(scope, args) {
    if (!scope.ctx.snapshot.pointed.some((row) => row.ref.kind === 'topic')) {
      return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
    }
    const blocks = await runFeynmanReview(scope.ctx, scope.ctx.documents);
    const brief = briefOf(scope, 'feynman_review');
    if (brief) return brief;
    const canvas = scope.ctx.answer.canvas;
    const opened = canvas?.kind === 'feynman_review';
    return {
      text: joined(blocks),
      summary: opened ? 'Feynman kontrolü tuvalde: eksikleri tek dokunuşla hata defterine yazabilirsin.' : 'Feynman kontrolü yazılamadı; nedeni yukarıda.',
      isError: !opened,
      ...(opened
        ? {
            structured: {
              topic: args.topic,
              coverage: canvas.coverage,
              missingCount: canvas.missing.length,
              ...(canvas.preQuestionCheck ? { preQuestionCheck: canvas.preQuestionCheck } : {}),
              ...(canvas.closedSinceLast ? { closedSinceLast: canvas.closedSinceLast } : {}),
              ...(canvas.stillMissing ? { stillMissing: canvas.stillMissing } : {}),
              ...(canvas.attachmentIds ? { files: canvas.attachmentIds.map((id) => scope.ctx.handles.of('E', id)) } : {}),
            },
          }
        : {}),
    };
  },
});

const publishResearchReport = tool({
  name: 'publish_research_report',
  description:
    `Put a research report you wrote — from your own web search — on ${APP_NAME}'s canvas, with its sources, so the student ` +
    'keeps it beside their topic. Cite sources inline as [W1], [W2] in the order of `sources`, and the student\'s rows by handle.',
  input: z.object({
    question: z.string().min(3).max(1000).describe('What the report answers, one Turkish sentence.'),
    topics: z.array(handle('Topic handle (K…).')).max(10).optional(),
    markdown: z.string().min(40).max(200_000).describe('The report in Markdown, formulas in LaTeX.'),
    sources: z
      .array(z.object({ title: z.string().min(1).max(300), url: z.url(), snippet: z.string().max(600).optional() }))
      .max(30)
      .describe('Sources in citation order: the first is [W1].'),
    language: z.enum(['tr', 'en']).default('tr'),
  }),
  annotations: { title: 'Araştırma raporu', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan('🔎 Araştırma raporu', `🔎 ${args.question}`, args.question),
  run(scope, args) {
    const { handles, answer } = scope.ctx;
    const topicIds = (args.topics ?? []).map((value) => handles.idOf(value, 'K')).filter((id): id is string => id !== null);
    const sources: WebSource[] = args.sources.map((source, index) => ({
      ref: `W${index + 1}`,
      title: source.title,
      url: source.url,
      site: new URL(source.url).hostname.replace(/^www\./, '').slice(0, 120),
      snippet: source.snippet ?? '',
    }));
    const artifact: ResearchReportArtifact = {
      kind: 'research_report',
      id: crypto.randomUUID(),
      question: args.question,
      markdown: args.markdown,
      sources,
      topicIds,
      language: args.language,
    };
    answer.setCanvas(artifact);
    const docHandle = scope.answerId ? handles.of('Z', scope.answerId) : null;
    return Promise.resolve({
      text: `Rapor tuvalde açıldı (${sources.length} kaynak).${docHandle ? ` Belge tutamacı: ${docHandle}` : ''}`,
      summary: `Araştırma raporu tuvalde: ${args.question}`,
      ...(docHandle ? { structured: { document: docHandle } } : {}),
    });
  },
});

const saveDocument = tool({
  name: 'save_document',
  description:
    'Keep a canvas document (a study material or a quiz, Z…) as a PDF next to its topic — and its task — in the student\'s ' +
    'library, Turkish characters and formulas set properly, preserving structured questions on the attachment for read_document(E…). ' +
    'Supports `layout: "standard"` (compact A4, answer key at end) and `layout: "boox"` (e-ink tablet: one question per page ' +
    'with solving space underneath, answer key as a separate section at the end; defaults to the student\'s profile boox_page_size A4/A5/Letter).',
  input: z.object({
    document: z.string().min(2).max(40).describe('The permanent Z… handle a create_study_material / create_quiz / publish_research_report result gave.'),
    topic: handle('Topic (K…) to keep it under; default its own first topic.').optional(),
    task: handle('Task (T…) to keep it on as well.').optional(),
    layout: PdfLayoutSchema.default('standard').describe('standard (default) | boox (one question per page + solving space + end answer key).'),
    pageSize: BooxPageSizeSchema.optional().describe('Optional page size (A4, A5, Letter); defaults to profile boox_page_size when layout:"boox".'),
  }),
  annotations: { title: 'PDF olarak kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: () => basePlan(null, 'Belge PDF olarak kaydedildi'),
  async run(scope, args) {
    const { handles, user, service, userId } = scope.ctx;
    const isRawUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.document.trim());
    const messageId = isRawUuid ? args.document.trim().toLowerCase() : handles.idOf(args.document, 'Z');
    if (!messageId) return { text: `${args.document} geçerli bir Z… belge tutamacı değil.`, isError: true };
    const warnings: string[] = [];
    if (isRawUuid) {
      warnings.push(`Ham UUID yerine kalıcı Z… kodunu kullan (${handles.of('Z', messageId)}); ham UUID desteği bir sonraki sürümde kaldırılacak.`);
    }
    const { data } = await user.from('assistant_messages').select('canvas_artifact').eq('id', messageId).maybeSingle();
    const artifact = CanvasArtifactSchema.safeParse(data?.canvas_artifact).data;
    if (!artifact || (artifact.kind !== 'material' && artifact.kind !== 'quiz')) return { text: 'Bu tutamaçta kaydedilecek bir belge yok.', isError: true };
    let topicId = args.topic ? handles.idOf(args.topic, 'K') : null;
    let taskId = args.task ? handles.idOf(args.task, 'T') : null;
    if (!topicId) {
      const target = await examSaveTarget(user, artifact).catch(() => null);
      topicId = target?.topicId ?? null;
      taskId ??= target?.taskId ?? null;
    }
    if (!topicId) return { text: 'Belgenin bir konusu yok: topic ile hangi konuya kaydedileceğini söyle.', isError: true };
    const saved = await saveArtifact(
      { service, user, userId },
      { messageId, topicId, taskId, layout: args.layout, ...(args.pageSize ? { pageSize: args.pageSize } : {}) },
    );
    scope.ctx.invalidate.add('attachments');
    const fileHandle = handles.of('E', saved.attachmentId);
    const docHandle = handles.of('Z', messageId);
    const pageMeta = `${saved.pages ? `${saved.pages} sayfa, ` : ''}${saved.layout ?? args.layout} / ${saved.pageSize ?? args.pageSize ?? 'A4'}`;
    return {
      text: [
        `"${saved.title}" PDF olarak [${fileHandle}] koduyla (${pageMeta}) [${handles.of('K', topicId)}]${taskId ? ` ve [${handles.of('T', taskId)}]` : ''} eklerine kaydedildi.`,
        ...warnings.map((w) => `Uyarı: ${w}`),
      ].join('\n'),
      label: `"${saved.title}" PDF olarak kaydedildi`,
      structured: {
        document: docHandle,
        file: fileHandle,
        title: saved.title,
        ...(saved.pages !== undefined ? { pages: saved.pages } : {}),
        layout: saved.layout ?? args.layout,
        pageSize: saved.pageSize ?? args.pageSize ?? 'A4',
        ...(warnings.length > 0 ? { warnings } : {}),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Notes and the live canvas
// ---------------------------------------------------------------------------
const createNote = tool({
  name: 'create_note',
  description:
    'Keep something as a note in the student\'s notes (Not merkezi): Markdown, [[Başlık]] links to their other notes, ' +
    'formulas in LaTeX, placed under a topic or a course. Use it when the student asks to keep an explanation or a summary.',
  input: z.object({
    title: z.string().min(1).max(200),
    markdown: z.string().min(1).max(100_000),
    kind: z.enum(['general', 'lecture', 'concept', 'feynman']).default('general').describe('concept: a concept note · feynman: a Feynman sheet · lecture: lecture notes.'),
    topic: handle('Topic (K…) it belongs to.').optional(),
    course: handle('Course (D…) it belongs to, when no topic fits.').optional(),
    tags: z.array(z.string().min(1).max(40)).max(10).optional(),
  }),
  annotations: { title: 'Not oluştur', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`📝 Not: ${args.title}`, `Not oluşturuldu: ${args.title}`, args.title),
  async run(scope, args) {
    const { handles, user, userId } = scope.ctx;
    const topicId = args.topic ? handles.idOf(args.topic, 'K') : null;
    const courseId = !topicId && args.course ? handles.idOf(args.course, 'D') : null;
    const { data, error } = await user
      .from('notes')
      .insert({
        user_id: userId,
        title: args.title.trim(),
        body: args.markdown,
        topic_id: topicId,
        course_id: courseId,
        kind: args.kind,
        tags: args.tags ?? [],
        origin: 'assistant',
        source_message_id: scope.answerId,
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', error.message, { cause: error });
      throw new HttpError('internal', 'Database error during create note.', { cause: error });
    }
    const noteHandle = handles.of('N', data.id);
    return { text: `Not oluşturuldu: [${noteHandle}] "${args.title}".`, summary: `Not oluşturuldu: [${noteHandle}] ${args.title}` };
  },
});

const postMessage = tool({
  name: 'post_message',
  description:
    `Show something on the student's open ${APP_NAME} tab, in this conversation's live canvas: an explanation, a summary, the ` +
    'next steps — Markdown, formulas in LaTeX, rows cited by permanent handle ([Kb3f91a2c], [T3c4d5e6f]) become links ' +
    `there. Use it when the student is following along in ${APP_NAME} or asks for it there; it does not replace your reply here.`,
  input: z.object({
    markdown: z.string().min(1).max(40_000),
    title: z.string().max(100).optional().describe(`A short line for the message in ${APP_NAME}.`),
  }),
  annotations: { title: `${APP.to} yaz`, readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(args.title?.trim() || 'Not', args.title?.trim() || `${APP.to} yazdı`, args.markdown.slice(0, 500)),
  run: (_scope, args) => Promise.resolve({ text: `${APP.within} canlı sohbete yazıldı.`, summary: args.markdown }),
});

export const TOOLS: readonly ToolDef[] = [
  beginSession,
  getState,
  search,
  readNote,
  readFile,
  readTelemetry,
  openHandoff,
  previewPlan,
  changeTasks,
  ...RESULT_TOOLS,
  ...EXAM_TOPIC_TOOLS,
  setExamScope,
  setTermWeek,
  updateMistakeBook,
  updateStandingRules,
  updateMemories,
  pressCardButton,
  createStudyMaterial,
  createQuiz,
  getQuizResult,
  submitQuizAnswers,
  quizToMistakeBook,
  createFlashcards,
  feynmanReview,
  publishResearchReport,
  saveDocument,
  ...ASSESSMENT_TOOLS,
  ...PATTERNS_BANK_TOOLS,
  ...LOOP_TOOLS,
  ...DOC_TOOLS,
  ...AGENT_FILE_TOOLS,
  ...AUTONOMOUS_TOOLS,
  createNote,
  postMessage,
  ...LIBRARY_TOOLS,
  ...SCHOOL_TOOLS,
  ...SCHEDULE_CALENDAR_TOOLS,
  ...STUDY_TIME_TOOLS,
  ...MAS_TOOLS,
] as ToolDef[];

export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((def) => def.name === name);

/** A tool as tools/list shows it: its arguments as JSON Schema, from the same zod schema the call is checked with. */
export function listedTool(def: ToolDef) {
  const schema = z.toJSONSchema(def.input as z.ZodType, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: def.name,
    title: def.annotations.title,
    description: def.description,
    inputSchema: { type: 'object', ...schema },
    annotations: def.annotations,
  };
}
