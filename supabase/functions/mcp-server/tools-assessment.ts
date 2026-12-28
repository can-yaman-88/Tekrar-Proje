// Faz 3a MCP tools:
//   - 3.1 read_document   — read a canvas (Z…) or library (E…) study document with structured questions
//   - 3.3 record_attempt  — record a graded exam/worksheet attempt (A…), server-computed totals,
//                           optional exam.point_table defaults, optional 1.1 task score update,
//                           and change_events (`quiz_finished`) logging
//   - 3.4 list_mistakes   — filter mistake book by status, course, topic, tag, minOccurrences + evidence history
//   - 3.6 scan_file       — trigger OCR transcription on an image or PDF via the existing file-text pipeline
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { logChangeEvent } from '../_shared/change-events.ts';
import {
  CanvasArtifactSchema,
  type CheckinProposal,
  EMPTY_CHECKIN_PROPOSAL,
  MISTAKE_TAG_LABELS,
  MISTAKE_TAGS,
  MistakeTagSchema,
  type MistakeTag,
  StructuredQuestionSchema,
} from '../_shared/contracts/assistant.contract.ts';
import { ExamPointTableEntrySchema } from '../_shared/contracts/daily-checkin.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import {
  type AttemptCalcItem,
  computeAttemptTotals,
  type DefaultQuestionSource,
  matchDefaultQuestion,
  roundPoints,
} from '../_shared/domain/attempts.ts';
import { diffInDays } from '../_shared/domain/dates.ts';
import { HttpError } from '../_shared/errors.ts';
import {
  FileTextStore,
  isImageMime,
  readStoredFile,
  sha256Hex,
} from '../_shared/files/file-text.ts';
import { runInBackground } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { artifactMarkdown } from '../assistant-chat/artifacts.ts';
import { readQuestionFiles } from '../assistant-chat/reading.ts';
import { applyRun, type TaskOutcome } from '../assistant-chat/tools/checkin-engine.ts';
import { resolveDayParam } from './dates.ts';
import { McpToolError } from './errors.ts';
import { codeOf, parsePermanentCode, PermanentHandles, resolvePermanentId } from './permanent-handles.ts';
import { basePlan, dayField, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';
import { findGroupTaskIds } from './tools-results.ts';

const LIBRARY_BUCKET = 'attachments';
const MAX_SYNC_SCAN_PAGES = 6;
const MAX_DOC_MARKDOWN_CHARS = 80_000;

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const StoredStructuredDocSchema = z.object({
  title: z.string().optional(),
  kind: z.string().optional(),
  language: z.enum(['tr', 'en']).optional(),
  layout: z.enum(['standard', 'boox']).optional(),
  pageSize: z.enum(['A4', 'A5', 'Letter']).optional(),
  topicIds: z.array(z.string()).optional(),
  questions: z.array(StructuredQuestionSchema).optional(),
  pointTotal: z.number().optional(),
});

// ---------------------------------------------------------------------------
// 3.1 read_document
// ---------------------------------------------------------------------------
const readDocument = tool({
  name: 'read_document',
  description:
    `Read a study document created in ${APP_NAME} by permanent handle: either a live canvas document/quiz (Z…) or a saved library ` +
    'attachment (E…). Returns title, kind, topics (K…), Markdown body, and — when structured questions were saved — the full ' +
    '`questions[]` array (id, topic K…, optional pattern O…, points, prompt, answer, rubric[]) plus `pointTotal`. ' +
    'Use this to inspect questions and rubric before grading a student\'s attempt with record_attempt.',
  input: z.object({
    document: handle('Document handle: canvas Z… (from create_study_material / create_quiz) or library E… (from save_document / render_document).'),
  }),
  annotations: { title: 'Belge oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.document} belgesini okudu`),
  async run(scope, args) {
    const { handles, user, service, userId, repo, snapshot } = scope.ctx;
    const parsed = parsePermanentCode(args.document);
    if (!parsed || (parsed.prefix !== 'Z' && parsed.prefix !== 'E')) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `${args.document} geçerli bir belge tutamacı değil (tuval için Z… veya kütüphane için E… beklenir).`,
        { details: { field: 'document', value: args.document } },
      );
    }

    const topicTitleMap = new Map(snapshot.context.topics.map((t) => [t.id, t.title]));
    const topicTitle = (id: string) => topicTitleMap.get(id) ?? 'Konu';

    if (parsed.prefix === 'Z') {
      const messageId = handles.idOf(args.document, 'Z');
      if (!messageId) {
        throw new McpToolError('NOT_FOUND', `${args.document} bulunamadı.`);
      }
      const { data, error } = await user
        .from('assistant_messages')
        .select('id, canvas_artifact')
        .eq('id', messageId)
        .maybeSingle();
      if (error) throw dbError('load canvas document', error);
      const artifact = CanvasArtifactSchema.safeParse(data?.canvas_artifact).data;
      if (!data || !artifact) {
        throw new McpToolError('NOT_FOUND', `${args.document} tutamacında tuval belgesi bulunamadı.`);
      }

      const rendered = artifactMarkdown(artifact, topicTitle);
      const markdown =
        rendered.markdown.length > MAX_DOC_MARKDOWN_CHARS
          ? `${rendered.markdown.slice(0, MAX_DOC_MARKDOWN_CHARS)}\n\n(… belgenin kalanı kırpıldı)`
          : rendered.markdown;

      if (artifact.kind === 'material') {
        const topics = artifact.topicIds.map((id) => handles.of('K', id));
        const questions =
          artifact.questions && artifact.questions.length > 0
            ? artifact.questions.map((q) => ({
                id: q.id,
                ...(q.topicId ? { topic: handles.of('K', q.topicId) } : {}),
                ...(q.pattern ? { pattern: q.pattern } : {}),
                points: q.points,
                prompt: q.prompt,
                answer: q.answer,
                ...(q.rubric && q.rubric.length > 0 ? { rubric: q.rubric } : {}),
              }))
            : undefined;
        const pointTotal = questions
          ? roundPoints(questions.reduce((sum, q) => sum + q.points, 0))
          : undefined;
        const header = [
          `# ${artifact.title} (${artifact.materialKind})`,
          topics.length > 0 ? `Konular: ${topics.map((h) => `[${h}]`).join(', ')}` : null,
          questions ? `Yapılandırılmış sorular: ${questions.length} soru · toplam ${pointTotal} puan` : null,
        ]
          .filter(Boolean)
          .join('\n');
        return {
          text: `${header}\n\n${markdown}`,
          label: `${artifact.title} belgesini okudu`,
          structured: {
            document: args.document,
            title: artifact.title,
            kind: artifact.materialKind,
            language: artifact.language,
            topics,
            markdown,
            ...(questions ? { questions, pointTotal } : {}),
          },
        };
      }

      if (artifact.kind === 'quiz') {
        const topics = [...new Set(artifact.questions.map((q) => q.topicId))].map((id) => handles.of('K', id));
        const questions = artifact.questions.map((q, index) => ({
          id: q.id || `q${index + 1}`,
          topic: handles.of('K', q.topicId),
          ...(q.pattern ? { pattern: q.pattern } : {}),
          points: 1,
          prompt: q.prompt,
          answer: q.answer,
        }));
        const pointTotal = questions.length;
        return {
          text: `# ${artifact.title} (${artifact.mode})\nSorular: ${questions.length} · toplam ${pointTotal} puan\n\n${markdown}`,
          label: `${artifact.title} sınavını okudu`,
          structured: {
            document: args.document,
            title: artifact.title,
            kind: artifact.mode,
            language: artifact.language,
            topics,
            markdown,
            questions,
            pointTotal,
          },
        };
      }

      const rawTopics =
        artifact.kind === 'research_report'
          ? artifact.topicIds
          : [artifact.topicId];
      const topics = rawTopics.map((id) => handles.of('K', id));
      return {
        text: `# ${rendered.title} (${artifact.kind})\n\n${markdown}`,
        label: `${rendered.title} belgesini okudu`,
        structured: {
          document: args.document,
          title: rendered.title,
          kind: artifact.kind,
          topics,
          markdown,
        },
      };
    }

    // Library attachment (E…)
    const attachmentId = handles.idOf(args.document, 'E');
    if (!attachmentId) {
      throw new McpToolError('NOT_FOUND', `${args.document} bulunamadı.`);
    }
    const { data: row, error } = await user
      .from('attachments')
      .select('id, title, topic_id, category, file_role, mime_type, content_sha256, structured_doc, page_count')
      .eq('id', attachmentId)
      .is('mas_project_id', null)
      .maybeSingle();
    if (error) throw dbError('load library document', error);
    if (!row) {
      throw new McpToolError('NOT_FOUND', `${args.document} kütüphanede bulunamadı.`);
    }

    const parsedMeta = StoredStructuredDocSchema.safeParse(row.structured_doc).data;
    let markdown = '';
    if (row.content_sha256) {
      const kept = await new FileTextStore(service, userId).get(row.content_sha256);
      markdown = kept.text?.body ?? kept.ocr?.body ?? '';
    }
    if (!markdown) {
      const prepared = await readQuestionFiles({ service, user, userId, repo }, [], [attachmentId]);
      markdown = prepared.documents[0]?.text ?? '';
    }
    if (markdown.length > MAX_DOC_MARKDOWN_CHARS) {
      markdown = `${markdown.slice(0, MAX_DOC_MARKDOWN_CHARS)}\n\n(… belgenin kalanı kırpıldı)`;
    }

    const topicIds = parsedMeta?.topicIds?.length
      ? parsedMeta.topicIds
      : row.topic_id
        ? [row.topic_id]
        : [];
    const topics = [...new Set(topicIds)].map((id) => handles.of('K', id));
    const title = parsedMeta?.title ?? row.title;
    const kind = parsedMeta?.kind ?? row.file_role ?? row.category ?? 'document';
    const questions =
      parsedMeta?.questions && parsedMeta.questions.length > 0
        ? parsedMeta.questions.map((q) => ({
            id: q.id,
            ...(q.topicId ? { topic: handles.of('K', q.topicId) } : {}),
            ...(q.pattern ? { pattern: q.pattern } : {}),
            points: q.points,
            prompt: q.prompt,
            answer: q.answer,
            ...(q.rubric && q.rubric.length > 0 ? { rubric: q.rubric } : {}),
          }))
        : undefined;
    const pointTotal = questions
      ? roundPoints(questions.reduce((sum, q) => sum + q.points, 0))
      : parsedMeta?.pointTotal;

    const header = [
      `# ${title} (${kind})`,
      topics.length > 0 ? `Konular: ${topics.map((h) => `[${h}]`).join(', ')}` : null,
      questions ? `Yapılandırılmış sorular: ${questions.length} soru · toplam ${pointTotal} puan` : null,
      row.page_count !== null ? `Sayfa sayısı: ${row.page_count}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      text: `${header}${markdown ? `\n\n${markdown}` : '\n\n(Belgenin kayıtlı metin içeriği yok.)'}`,
      label: `${title} belgesini okudu`,
      structured: {
        document: args.document,
        title,
        kind,
        topics,
        markdown,
        ...(questions ? { questions, pointTotal } : {}),
        ...(parsedMeta?.layout ? { layout: parsedMeta.layout } : {}),
        ...(parsedMeta?.pageSize ? { pageSize: parsedMeta.pageSize } : {}),
        ...(row.page_count !== null ? { pages: row.page_count } : {}),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.3 record_attempt
// ---------------------------------------------------------------------------
const AttemptSourceSchema = z
  .object({
    document: handle('Optional study document handle (Z… or E…) this attempt was graded against.').optional(),
    file: handle('Optional library file handle (E…), e.g. scanned BOOX answers or past exam PDF.').optional(),
    exam: handle('Optional exam handle (S…); its pointTable supplies default maxPoints per question.').optional(),
    title: z.string().trim().min(1).max(200).optional().describe('Human-readable title when no document/exam is supplied.'),
  })
  .refine((s) => Boolean(s.document || s.file || s.exam || s.title), {
    message: 'source içinde document, file, exam veya title alanlarından en az biri zorunludur.',
  });

const AttemptItemInputSchema = z.object({
  questionId: z.string().trim().min(1).max(40).describe('Question id (e.g. "Q1", "S1", "1").'),
  topic: handle('Optional topic handle (K…); defaults from structured document when omitted.').optional(),
  pattern: z.string().trim().min(1).max(40).optional().describe('Optional pattern handle (O…); validated against topic_patterns.'),
  points: z.number().min(0).max(1000).describe('Points earned on this question (0 for blank or out_of_scope).'),
  maxPoints: z.number().positive().max(1000).optional().describe('Max points; defaults from structured document or exam.pointTable.'),
  status: z
    .enum(['correct', 'partial', 'wrong', 'blank', 'out_of_scope'])
    .describe('correct | partial | wrong | blank (not an error; never suggested for mistake book) | out_of_scope (deducted from inScopeMax).'),
  followThrough: z.boolean().optional().default(false).describe('true: downstream error carried from an earlier step.'),
  tags: z
    .array(MistakeTagSchema)
    .max(5)
    .optional()
    .describe('Error tags: C (kavram), M (yöntem), S (işaret/birim), T (zaman/dikkatsizlik), A (cebir/hesap). Ignored on blank/out_of_scope.'),
  note: z.string().trim().max(1000).optional().describe('Short grading note for this question.'),
});

const recordAttempt = tool({
  name: 'record_attempt',
  description:
    `Record a structured mock-exam, worksheet or past-exam attempt (permanent handle A<8hex>) and let ${APP_NAME} compute all ` +
    'totals (got, max, inScopeMax, byTag, byTopic, byPattern). `out_of_scope` items are deducted from `inScopeMax`; `blank` ' +
    'items earn 0 and are NOT counted as errors or suggested for the mistake book. When `source.exam` (S…) is given, its ' +
    'pointTable supplies default `maxPoints`; when `task` (T…) is given, the score is also recorded on that task via the 1.1 ' +
    'check-in path (never pass a group parent). Logs one `quiz_finished` change event.',
  input: z.object({
    source: AttemptSourceSchema,
    task: handle('Optional task handle (T…) to record the computed score on (single task/step, never a group parent).').optional(),
    day: dayField('Day the attempt happened (daysAhead <= 0 or YYYY-MM-DD, default today).').optional(),
    note: z.string().trim().max(2000).optional().describe('Optional overall summary note for the attempt.'),
    items: z.array(AttemptItemInputSchema).min(1).max(60),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Deneme sonucu kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      `📊 Deneme sonucu: ${args.source.title ?? args.source.document ?? args.source.exam ?? args.source.file ?? 'Deneme'}`,
      'Deneme sonucu kaydedildi',
      args.source.title ?? '',
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    const { handles, user, service, userId, snapshot } = ctx;
    const attemptedOn = resolveDayParam(args.day, today, { minDays: -90, maxDays: 0, field: 'day' });

    let sourceMessageId: string | null = null;
    let sourceDocAttachmentId: string | null = null;
    let sourceFileId: string | null = null;
    let examId: string | null = null;
    let docTitle: string | null = null;
    let fileTitle: string | null = null;
    let examTitle: string | null = null;
    let courseId: string | null = null;

    let docQuestions: DefaultQuestionSource[] = [];
    let pointTable: { label: string; points: number }[] = [];

    if (args.source.document) {
      const parsedDoc = parsePermanentCode(args.source.document);
      if (parsedDoc?.prefix === 'Z') {
        sourceMessageId = handles.idOf(args.source.document, 'Z');
        if (!sourceMessageId) throw new McpToolError('NOT_FOUND', `${args.source.document} bulunamadı.`);
        const { data: msg, error } = await user
          .from('assistant_messages')
          .select('canvas_artifact')
          .eq('id', sourceMessageId)
          .maybeSingle();
        if (error) throw dbError('load source canvas document', error);
        const artifact = CanvasArtifactSchema.safeParse(msg?.canvas_artifact).data;
        if (artifact?.kind === 'material') {
          docTitle = artifact.title;
          docQuestions = (artifact.questions ?? []).map((q) => ({
            id: q.id,
            points: q.points,
            topicId: q.topicId,
            pattern: q.pattern ?? null,
          }));
        } else if (artifact?.kind === 'quiz') {
          docTitle = artifact.title;
          docQuestions = artifact.questions.map((q, idx) => ({
            id: q.id || `q${idx + 1}`,
            points: 1,
            topicId: q.topicId,
            pattern: q.pattern ?? null,
          }));
        }
      } else if (parsedDoc?.prefix === 'E') {
        sourceDocAttachmentId = handles.idOf(args.source.document, 'E');
        if (!sourceDocAttachmentId) throw new McpToolError('NOT_FOUND', `${args.source.document} bulunamadı.`);
        const { data: att, error } = await user
          .from('attachments')
          .select('id, title, course_id, topic_id, structured_doc')
          .eq('id', sourceDocAttachmentId)
          .is('mas_project_id', null)
          .maybeSingle();
        if (error) throw dbError('load source attachment document', error);
        if (!att) throw new McpToolError('NOT_FOUND', `${args.source.document} bulunamadı.`);
        const parsedMeta = StoredStructuredDocSchema.safeParse(att.structured_doc).data;
        docTitle = parsedMeta?.title ?? att.title;
        if (att.course_id) courseId = att.course_id;
        docQuestions = (parsedMeta?.questions ?? []).map((q) => ({
          id: q.id,
          points: q.points,
          topicId: q.topicId,
          pattern: q.pattern ?? null,
        }));
      } else {
        throw new McpToolError('INVALID_PARAMS', `source.document Z… veya E… olmalıdır ("${args.source.document}").`);
      }
    }

    if (args.source.file) {
      sourceFileId = handles.idOf(args.source.file, 'E');
      if (!sourceFileId) throw new McpToolError('NOT_FOUND', `${args.source.file} bulunamadı.`);
      const { data: fileRow, error } = await user
        .from('attachments')
        .select('id, title, course_id')
        .eq('id', sourceFileId)
        .is('mas_project_id', null)
        .maybeSingle();
      if (error) throw dbError('load source file', error);
      if (!fileRow) throw new McpToolError('NOT_FOUND', `${args.source.file} bulunamadı.`);
      fileTitle = fileRow.title;
      courseId ??= fileRow.course_id;
    }

    if (args.source.exam) {
      examId = handles.idOf(args.source.exam, 'S');
      if (!examId) throw new McpToolError('NOT_FOUND', `${args.source.exam} bulunamadı.`);
      const { data: examRow, error } = await user
        .from('exams')
        .select('id, title, course_id, point_table')
        .eq('id', examId)
        .maybeSingle();
      if (error) throw dbError('load source exam', error);
      if (!examRow) throw new McpToolError('NOT_FOUND', `${args.source.exam} bulunamadı.`);
      examTitle = examRow.title;
      courseId = examRow.course_id;
      if (Array.isArray(examRow.point_table)) {
        for (const entry of examRow.point_table) {
          const parsedEntry = ExamPointTableEntrySchema.safeParse(entry);
          if (parsedEntry.success) {
            pointTable.push({ label: parsedEntry.data.label, points: parsedEntry.data.points });
          }
        }
      }
    }

    let taskId: string | null = null;
    let existingTaskStatus: string | null = null;
    let existingTaskTopicId: string | null = null;
    if (args.task) {
      taskId = handles.idOf(args.task, 'T');
      if (!taskId) throw new McpToolError('NOT_FOUND', `${args.task} görevi bulunamadı.`);
      const [taskRes, childRes] = await Promise.all([
        user.from('tasks').select('id, title, status, topic_id').eq('id', taskId).maybeSingle(),
        user.from('tasks').select('id, parent_task_id, title').eq('parent_task_id', taskId),
      ]);
      if (taskRes.error) throw dbError('load attempt task', taskRes.error);
      if (childRes.error) throw dbError('load attempt child tasks', childRes.error);
      if (!taskRes.data) throw new McpToolError('NOT_FOUND', `${args.task} görevi bulunamadı.`);
      const groups = findGroupTaskIds([taskId], childRes.data ?? []);
      if (groups.has(taskId)) {
        throw new McpToolError(
          'TASK_IS_GROUP',
          `${args.task} bir grup kartı; deneme sonucunu tek tek adımlarından birine bağla.`,
          {
            details: {
              task: args.task,
              steps: (childRes.data ?? []).map((c) => ({ task: handles.of('T', c.id), title: c.title })),
            },
          },
        );
      }
      existingTaskStatus = taskRes.data.status;
      existingTaskTopicId = taskRes.data.topic_id;
    }

    const calcItems: AttemptCalcItem[] = [];
    const itemPatternIds: (string | null)[] = [];
    for (let i = 0; i < args.items.length; i++) {
      const raw = args.items[i]!;
      const defaults = matchDefaultQuestion(raw.questionId, i, docQuestions, pointTable);
      const maxPoints = raw.maxPoints ?? defaults.maxPoints;
      if (maxPoints === null || maxPoints <= 0) {
        throw new McpToolError(
          'INVALID_PARAMS',
          `items[${i}] (${raw.questionId}): maxPoints zorunludur (exam.pointTable veya yapılandırılmış belgede eşleşme bulunamadı).`,
          { details: { index: i, questionId: raw.questionId } },
        );
      }
      const topicId = raw.topic ? handles.idOf(raw.topic, 'K') : defaults.topicId;
      if (raw.topic && !topicId) {
        throw new McpToolError('NOT_FOUND', `items[${i}].topic (${raw.topic}) bulunamadı.`);
      }
      const rawPattern = raw.pattern ?? defaults.pattern ?? null;
      const patternId = rawPattern ? resolvePermanentId(handles, rawPattern, 'O') : null;
      if (raw.pattern && !patternId) {
        throw new McpToolError('NOT_FOUND', `items[${i}].pattern (${raw.pattern}) bulunamadı.`);
      }
      const normalizedPattern = patternId ? codeOf('O', patternId) : rawPattern;
      if (raw.status !== 'out_of_scope' && raw.status !== 'blank' && raw.points > maxPoints) {
        throw new McpToolError(
          'INVALID_PARAMS',
          `items[${i}] (${raw.questionId}): alınan puan (${raw.points}) maksimum puandan (${maxPoints}) büyük olamaz.`,
          { details: { index: i, questionId: raw.questionId, points: raw.points, maxPoints } },
        );
      }
      const effectivePoints = raw.status === 'blank' || raw.status === 'out_of_scope' ? 0 : roundPoints(raw.points);
      const effectiveTags: MistakeTag[] =
        raw.status === 'blank' || raw.status === 'out_of_scope' ? [] : [...new Set(raw.tags ?? [])];

      itemPatternIds.push(patternId);
      calcItems.push({
        questionId: raw.questionId,
        topicId,
        patternCode: normalizedPattern,
        points: effectivePoints,
        maxPoints: roundPoints(maxPoints),
        status: raw.status,
        followThrough: raw.followThrough ?? false,
        tags: effectiveTags,
        note: raw.note ?? null,
      });
    }

    // Resolve course_id from topics if still unknown.
    if (!courseId) {
      const topicCourseMap = new Map(snapshot.context.topics.map((t) => [t.id, t.courseId]));
      const candidateTopicId = calcItems.find((item) => item.topicId)?.topicId ?? existingTaskTopicId;
      if (candidateTopicId) {
        courseId = topicCourseMap.get(candidateTopicId) ?? null;
        if (!courseId) {
          const { data: topicRow } = await user.from('topics').select('course_id').eq('id', candidateTopicId).maybeSingle();
          courseId = topicRow?.course_id ?? null;
        }
      }
    }

    const totals = computeAttemptTotals(calcItems);
    const title = (args.source.title ?? docTitle ?? examTitle ?? fileTitle ?? 'Deneme').replace(/\s+/g, ' ').trim().slice(0, 200);
    const sourceKind =
      sourceMessageId || sourceDocAttachmentId
        ? 'document'
        : sourceFileId
          ? 'file'
          : examId
            ? 'exam'
            : 'manual';
    const summaryPayload: Record<string, unknown> = {
      blankCount: totals.blankCount,
      outOfScopeCount: totals.outOfScopeCount,
      byTag: totals.byTag,
      ...(courseId ? { courseId } : {}),
      ...(args.note ? { note: args.note } : {}),
      ...(sourceDocAttachmentId && sourceFileId && sourceFileId !== sourceDocAttachmentId ? { sourceFileId } : {}),
    };

    const { data: insertedAttempt, error: attemptErr } = await user
      .from('study_attempts')
      .insert({
        user_id: userId,
        source_kind: sourceKind,
        source_message_id: sourceMessageId,
        source_attachment_id: sourceDocAttachmentId ?? sourceFileId,
        exam_id: examId,
        task_id: taskId,
        title,
        attempted_on: attemptedOn,
        points_got: totals.got,
        points_max: totals.max,
        points_in_scope_max: totals.inScopeMax,
        summary: summaryPayload as Json,
        actor: deps.session.actorKind,
      })
      .select('id')
      .single();
    if (attemptErr || !insertedAttempt) {
      throw dbError('insert study attempt', attemptErr);
    }
    const attemptId = insertedAttempt.id;

    const itemRows = calcItems.map((item, idx) => ({
      user_id: userId,
      attempt_id: attemptId,
      position: idx,
      question: item.questionId,
      part: null,
      topic_id: item.topicId ?? null,
      pattern_id: itemPatternIds[idx] ?? null,
      pattern_code: item.patternCode ?? null,
      points: item.points,
      max_points: item.maxPoints,
      status: item.status,
      follow_through: item.followThrough ?? false,
      tags: [...(item.tags ?? [])],
      note: item.note ?? null,
    }));
    const { error: itemsErr } = await user.from('study_attempt_items').insert(itemRows);
    if (itemsErr) {
      await service.from('study_attempts').delete().eq('id', attemptId).eq('user_id', userId);
      throw dbError('insert study attempt items', itemsErr);
    }

    let taskDailyLogId: string | null = null;
    let taskWarnings: string[] = [];
    if (taskId) {
      const daysAgoRaw = diffInDays(attemptedOn, today);
      const problemsSolved = totals.inScopeMax > 0 ? Math.max(1, Math.round(totals.inScopeMax)) : null;
      const correctCount =
        problemsSolved !== null ? Math.min(problemsSolved, Math.max(0, Math.round(totals.got))) : null;
      const outcome: TaskOutcome = {
        taskId,
        outcome: 'completed',
        problemsSolved,
        correctCount,
        daysAgo: daysAgoRaw > 0 ? daysAgoRaw : null,
        correctsEarlierReport: existingTaskStatus === 'completed' || existingTaskStatus === 'failed',
        confidence: null,
        weakConcept: null,
        weakResolved: false,
        weakDetail: null,
        weakConcrete: false,
      };
      const proposal: CheckinProposal = {
        ...EMPTY_CHECKIN_PROPOSAL,
        outcomes: [outcome],
      };
      const applied = await applyRun(
        { service, user, userId, model: `🔌 ${deps.connection.name}`, actor: deps.session.actorKind },
        today,
        proposal,
        `Deneme: ${title}`.slice(0, 120),
      );
      taskDailyLogId = applied.dailyLogId;
      taskWarnings = applied.plan.notes;
      for (const family of ['tasks', 'checkins', 'capacity', 'topics'] as const) ctx.invalidate.add(family);
    }

    const attemptHandle = codeOf('A', attemptId);
    if (handles instanceof PermanentHandles) handles.rememberPermanent('A', attemptId);

    const scoreLabel = `${totals.got}/${totals.inScopeMax}${totals.percent !== null ? ` (%${totals.percent})` : ''}`;
    await logChangeEvent(service, {
      userId,
      actor: deps.session.actorKind,
      kind: 'quiz_finished',
      summary: `Deneme kaydedildi: ${title} (${scoreLabel})`,
      rowRefs: [
        { prefix: 'A', id: attemptId },
        ...(taskId ? [{ prefix: 'T', id: taskId }] : []),
        ...(examId ? [{ prefix: 'S', id: examId }] : []),
      ],
      meta: {
        got: totals.got,
        max: totals.max,
        inScopeMax: totals.inScopeMax,
        blankCount: totals.blankCount,
        outOfScopeCount: totals.outOfScopeCount,
      },
    });

    const uniquePatternIds = [...new Set(itemPatternIds.filter((id): id is string => id !== null))];
    const patternTitleByCode = new Map<string, string>();
    if (uniquePatternIds.length > 0) {
      const { data: patRows } = await user
        .from('topic_patterns')
        .select('id, title')
        .in('id', uniquePatternIds);
      for (const row of patRows ?? []) {
        patternTitleByCode.set(codeOf('O', row.id), row.title);
      }
    }

    const patternCorrectByCode = new Map<string, { correct: number; total: number }>();
    for (const item of calcItems) {
      if (!item.patternCode) continue;
      if (item.status === 'out_of_scope' || item.status === 'blank') continue;
      const cur = patternCorrectByCode.get(item.patternCode) ?? { correct: 0, total: 0 };
      cur.total += 1;
      if (item.status === 'correct') cur.correct += 1;
      patternCorrectByCode.set(item.patternCode, cur);
    }

    const byPatternStructured = totals.byPattern.map((entry) => {
      const counts = patternCorrectByCode.get(entry.patternCode) ?? { correct: 0, total: 0 };
      const pTitle = patternTitleByCode.get(entry.patternCode);
      return {
        ...entry,
        pattern: entry.patternCode,
        ...(pTitle ? { title: pTitle } : {}),
        correct: counts.correct,
        total: counts.total,
      };
    });

    const tagParts = MISTAKE_TAGS.filter((t) => totals.byTag[t] > 0).map(
      (t) => `${t} (${MISTAKE_TAG_LABELS[t]}): ${totals.byTag[t]}`,
    );
    const patternParts = byPatternStructured.map(
      (p) => `[${p.pattern}]${p.title ? ` ${p.title}` : ''}: ${p.correct}/${p.total} (${p.got}/${p.inScopeMax}p)`,
    );
    const lines = [
      `[${attemptHandle}] "${title}" (${attemptedOn}) kaydedildi: **${scoreLabel}**` +
        (totals.outOfScopeCount > 0 ? ` (ham maksimum ${totals.max}, ${totals.outOfScopeCount} kapsam dışı soru düşüldü)` : '') +
        (totals.blankCount > 0 ? ` · ${totals.blankCount} boş (hata sayılmaz)` : '') +
        '.',
      ...(tagParts.length > 0 ? [`Hata etiketleri: ${tagParts.join(', ')}`] : []),
      ...(patternParts.length > 0 ? [`Örüntü bazında: ${patternParts.join('; ')}`] : []),
      ...(taskId && args.task ? [`Görev [${args.task}] sonucu da işlendi.`] : []),
      ...taskWarnings.map((w) => `Uyarı: ${w}`),
    ];

    const byTopicStructured = totals.byTopic.map((entry) => ({
      topic: handles.of('K', entry.topicId),
      got: entry.got,
      max: entry.max,
      inScopeMax: entry.inScopeMax,
      count: entry.count,
      blankCount: entry.blankCount,
      outOfScopeCount: entry.outOfScopeCount,
    }));

    return {
      text: lines.join('\n'),
      summary: `Deneme [${attemptHandle}] kaydedildi: ${title} — ${scoreLabel}.`,
      label: `📊 ${title}: ${scoreLabel}`,
      structured: {
        attempt: attemptHandle,
        title,
        attemptedOn,
        totals: {
          got: totals.got,
          max: totals.max,
          inScopeMax: totals.inScopeMax,
          percent: totals.percent,
          blankCount: totals.blankCount,
          outOfScopeCount: totals.outOfScopeCount,
        },
        byTag: totals.byTag,
        byTopic: byTopicStructured,
        byPattern: byPatternStructured,
        mistakeCandidates: totals.mistakeCandidates.map((m) => ({
          questionId: m.questionId,
          ...(m.topicId ? { topic: handles.of('K', m.topicId) } : {}),
          tags: m.tags,
          ...(m.note ? { note: m.note } : {}),
        })),
        ...(taskId && args.task ? { task: args.task, taskDailyLogId } : {}),
        ...(taskWarnings.length > 0 ? { warnings: taskWarnings } : {}),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.4 list_mistakes
// ---------------------------------------------------------------------------
const listMistakes = tool({
  name: 'list_mistakes',
  description:
    'List entries in the student\'s mistake book (H…) filtered by status ("open" | "resolved" | "all", default "open"), ' +
    'course (D…), topic (K…), error tag (C | M | S | T | A), and/or minimum occurrence count (`minOccurrences`). ' +
    'Returns each entry\'s tags, occurrences, reopenedCount, lastSeenAt, correction and full evidence `history[]` (with T… / A… refs).',
  input: z.object({
    status: z.enum(['open', 'resolved', 'all']).default('open').describe('open (default) | resolved | all.'),
    course: handle('Optional course handle (D…) filter.').optional(),
    topic: handle('Optional topic handle (K…) filter.').optional(),
    tag: MistakeTagSchema.optional().describe('Filter to mistakes carrying this tag: C | M | S | T | A.'),
    minOccurrences: z.number().int().min(1).max(100).optional().describe('Only return entries seen at least N times.'),
  }),
  annotations: { title: 'Hata defterini listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Hata defterini listeledi'),
  async run(scope, args) {
    const { handles, user, snapshot } = scope.ctx;
    const topicId = args.topic ? handles.idOf(args.topic, 'K') : null;
    const courseId = args.course ? handles.idOf(args.course, 'D') : null;
    if (args.topic && !topicId) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);
    if (args.course && !courseId) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    let filterTopicIds: string[] | null = null;
    if (topicId) {
      filterTopicIds = [topicId];
    } else if (courseId) {
      const { data: courseTopics, error: topicErr } = await user
        .from('topics')
        .select('id')
        .eq('course_id', courseId);
      if (topicErr) throw dbError('load course topics', topicErr);
      filterTopicIds = (courseTopics ?? []).map((t) => t.id);
      if (filterTopicIds.length === 0) {
        return { text: 'Bu derste eşleşen hata kaydı yok.', structured: { mistakes: [] } };
      }
    }

    let query = user
      .from('topic_mistakes')
      .select('id, topic_id, task_id, body, concept, correction, tags, occurrences, reopened_count, last_seen_at, resolved_at, created_at')
      .order('last_seen_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);

    if (args.status === 'open') query = query.is('resolved_at', null);
    else if (args.status === 'resolved') query = query.not('resolved_at', 'is', null);
    if (filterTopicIds) query = query.in('topic_id', filterTopicIds);
    if (args.tag) query = query.contains('tags', [args.tag]);
    if (args.minOccurrences !== undefined) query = query.gte('occurrences', args.minOccurrences);

    const { data: rows, error } = await query;
    if (error) throw dbError('list mistakes', error);
    const mistakeRows = rows ?? [];
    if (mistakeRows.length === 0) {
      return { text: 'Filtrelere uyan hata kaydı yok.', structured: { mistakes: [] } };
    }

    const mistakeIds = mistakeRows.map((r) => r.id);
    const { data: evRows, error: evErr } = await user
      .from('mistake_evidences')
      .select('id, mistake_id, task_id, attempt_id, note, happened_on, created_at')
      .in('mistake_id', mistakeIds)
      .order('happened_on', { ascending: false })
      .order('created_at', { ascending: false });
    if (evErr) throw dbError('load mistake evidences', evErr);

    const evByMistake = new Map<
      string,
      {
        id: string;
        note: string;
        happenedOn: string;
        createdAt: string;
        task?: string;
        attempt?: string;
      }[]
    >();
    for (const ev of evRows ?? []) {
      const list = evByMistake.get(ev.mistake_id) ?? [];
      list.push({
        id: ev.id,
        note: ev.note,
        happenedOn: ev.happened_on,
        createdAt: ev.created_at,
        ...(ev.task_id ? { task: handles.of('T', ev.task_id) } : {}),
        ...(ev.attempt_id ? { attempt: codeOf('A', ev.attempt_id) } : {}),
      });
      evByMistake.set(ev.mistake_id, list);
    }

    const topicTitleMap = new Map(snapshot.context.topics.map((t) => [t.id, t.title]));
    const missingTopicIds = [...new Set(mistakeRows.map((r) => r.topic_id))].filter((id) => !topicTitleMap.has(id));
    if (missingTopicIds.length > 0) {
      const { data: extraTopics } = await user.from('topics').select('id, title').in('id', missingTopicIds);
      for (const t of extraTopics ?? []) topicTitleMap.set(t.id, t.title);
    }

    const mistakes = mistakeRows.map((row) => {
      const h = handles.of('H', row.id);
      const k = handles.of('K', row.topic_id);
      const history = evByMistake.get(row.id) ?? [];
      return {
        mistake: h,
        topic: k,
        topicTitle: topicTitleMap.get(row.topic_id) ?? '',
        body: row.body,
        correction: row.correction,
        tags: row.tags as MistakeTag[],
        occurrences: row.occurrences,
        reopenedCount: row.reopened_count,
        lastSeenAt: row.last_seen_at,
        resolvedAt: row.resolved_at,
        createdAt: row.created_at,
        history,
      };
    });

    const lines = mistakes.map((m) => {
      const badges = [
        m.tags.length > 0 ? `[${m.tags.join(',')}]` : null,
        m.occurrences > 1 ? `×${m.occurrences}` : null,
        m.reopenedCount > 0 ? `Geri döndü (${m.reopenedCount})` : null,
        m.resolvedAt ? 'kapalı' : 'açık',
      ]
        .filter(Boolean)
        .join(' · ');
      const corr = m.correction ? ` → Doğrusu: ${m.correction}` : '';
      const hist = m.history.length > 0 ? ` (${m.history.length} kanıt)` : '';
      return `- [${m.mistake}] (${m.topic} ${m.topicTitle}) ${badges ? `(${badges}) ` : ''}${m.body}${corr}${hist}`;
    });

    return {
      text: [`${mistakes.length} hata kaydı:`, ...lines].join('\n'),
      structured: { mistakes },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.6 scan_file
// ---------------------------------------------------------------------------
const scanFile = tool({
  name: 'scan_file',
  description:
    `Run OCR / handwriting transcription on an image or PDF in the student's library (E…) using ${APP_NAME}'s existing ` +
    'file-text pipeline. Images and short PDFs (≤ 6 pages) are transcribed immediately (status: "done"); longer PDFs ' +
    '(> 6 pages) are queued in the background (status: "queued"). Cached transcripts return immediately without re-scanning.',
  input: z.object({
    file: handle('Library file handle (E…) to scan.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Dosyayı tara (OCR)', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, `${args.file} taranıyor`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { handles, user, service, userId, env, settings } = scope.ctx;
    const attachmentId = handles.idOf(args.file, 'E');
    if (!attachmentId) throw new McpToolError('NOT_FOUND', `${args.file} bulunamadı.`);

    const { data: row, error } = await user
      .from('attachments')
      .select('id, title, kind, storage_path, mime_type, content_sha256, page_count')
      .eq('id', attachmentId)
      .is('mas_project_id', null)
      .maybeSingle();
    if (error) throw dbError('load attachment for scan', error);
    if (!row) throw new McpToolError('NOT_FOUND', `${args.file} kütüphanede bulunamadı.`);

    const mimeType = row.mime_type ?? '';
    const isImage = isImageMime(mimeType);
    const isPdf = mimeType === 'application/pdf';
    if (row.kind !== 'file' || !row.storage_path || (!isImage && !isPdf)) {
      throw new McpToolError('INVALID_PARAMS', 'Yalnızca görsel (PNG/JPEG/WebP) veya PDF dosyaları taranabilir.', {
        details: { file: args.file, mimeType: row.mime_type },
      });
    }

    const { data: blob, error: dlErr } = await service.storage.from(LIBRARY_BUCKET).download(row.storage_path);
    if (dlErr || !blob) {
      throw new HttpError('internal', 'Dosya depodan indirilemedi.', { cause: dlErr });
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sha = await sha256Hex(bytes);

    let pages = 1;
    if (isPdf) {
      try {
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
        pages = doc.getPageCount();
      } catch {
        pages = row.page_count ?? 1;
      }
    }

    const textStore = new FileTextStore(service, userId);
    const kept = await textStore.get(sha);
    if (kept.ocr) {
      await service
        .from('attachments')
        .update({ content_sha256: sha, no_handwriting: false, ...(isPdf ? { page_count: pages } : {}) })
        .eq('id', attachmentId)
        .eq('user_id', userId);
      scope.ctx.invalidate.add('attachments');
      return {
        text: `[${args.file}] "${row.title}" zaten taranmış (${pages} sayfa, ${kept.ocr.body.length} karakter); read_file ile okuyabilirsin.`,
        label: `${row.title} zaten taranmış`,
        structured: {
          status: 'done',
          file: args.file,
          pages,
          method: 'ocr',
          cached: true,
          chars: kept.ocr.body.length,
        },
      };
    }

    // A new scan is paid OCR: the same limit as the web's "Tara" (file-text › scan).
    await enforceRateLimit(service, userId, 'file_scan');

    if (isImage || pages <= MAX_SYNC_SCAN_PAGES) {
      const reading = await readStoredFile(
        textStore,
        { bytes, mimeType, filename: row.title },
        {
          noHandwriting: false,
          allowOcr: true,
          llm: () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort),
        },
      );
      await service
        .from('attachments')
        .update({
          content_sha256: reading.sha256,
          no_handwriting: false,
          ...(isPdf ? { page_count: reading.pages ?? pages } : {}),
        })
        .eq('id', attachmentId)
        .eq('user_id', userId);
      scope.ctx.invalidate.add('attachments');

      if (reading.method === 'none') {
        throw new McpToolError(
          'INTERNAL_ERROR',
          `Dosya taranamadı${reading.note ? `: ${reading.note}` : '.'}`,
          { retryable: true, details: { file: args.file, pages } },
        );
      }
      return {
        text: `[${args.file}] "${row.title}" tarandı (${reading.pages ?? pages} sayfa, ${reading.text.length} karakter).${reading.note ? ` Not: ${reading.note}` : ''}`,
        label: `${row.title} tarandı (${reading.pages ?? pages} sayfa)`,
        structured: {
          status: 'done',
          file: args.file,
          pages: reading.pages ?? pages,
          method: reading.method,
          cached: !reading.scannedNow,
          chars: reading.text.length,
          ...(reading.note ? { note: reading.note } : {}),
        },
      };
    }

    // Long PDF (> 6 pages): queue background OCR transcription.
    await service
      .from('attachments')
      .update({ content_sha256: sha, no_handwriting: false, page_count: pages })
      .eq('id', attachmentId)
      .eq('user_id', userId);
    const bytesCopy = new Uint8Array(bytes);
    runInBackground(
      readStoredFile(
        textStore,
        { bytes: bytesCopy, mimeType, filename: row.title },
        {
          noHandwriting: false,
          allowOcr: true,
          llm: () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort),
        },
      ).catch((err) => {
        console.warn(
          JSON.stringify({
            event: 'scan_file_bg_ocr_failed',
            attachmentId,
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }),
    );
    scope.ctx.invalidate.add('attachments');
    return {
      text: `[${args.file}] "${row.title}" (${pages} sayfa) uzun olduğu için arka planda tarama kuyruğuna alındı; kısa süre sonra read_file ile okuyabilirsin.`,
      label: `${row.title} tarama kuyruğunda (${pages} sayfa)`,
      structured: {
        status: 'queued',
        file: args.file,
        pages,
      },
    };
  },
});

export const ASSESSMENT_TOOLS: readonly ToolDef[] = [
  readDocument,
  recordAttempt,
  listMistakes,
  scanFile,
] as ToolDef[];
