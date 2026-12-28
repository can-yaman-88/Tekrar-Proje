// What the canvas does with a document, on the server.
//
//   save_artifact  the document as a PDF in the attachments bucket, kept on
//                  the topic (and task) the student picks — counted against
//                  the same space (1 GB), listed on the task and topic screens,
//                  cached offline like any other attachment.
//   quiz_result    a canvas quiz, scored here from the student's answers and
//                  recorded where the task screen would record it; every
//                  question answered wrong becomes a card (Kartlar).
//   update_artifact  the student's own edits to a document, from its page.
//   preview_artifact the document as the PDF save_artifact would keep, not kept.
//   auto save     Settings' "Sınavları otomatik PDF olarak kaydet": an exam the
//                 assistant wrote, kept by itself when its answer ends — through
//                 save_artifact, as a request of its own (turn.ts).
import { PDFDocument } from 'pdf-lib';
import { logChangeEvent } from '../_shared/change-events.ts';
import {
  type ArtifactChanges,
  type AssistantInvalidation,
  type AssistantPreviewArtifactResponse,
  type AssistantQuizCardsResponse,
  type AssistantQuizMistakesResponse,
  type AssistantQuizResultResponse,
  type AssistantSaveArtifactResponse,
  AssistantSaveArtifactResponseSchema,
  type AssistantUpdateArtifactResponse,
  type BooxPageSize,
  BooxPageSizeSchema,
  type CanvasArtifact,
  CanvasArtifactSchema,
  EMPTY_CHECKIN_PROPOSAL,
  type MaterialArtifact,
  type MaterialLanguage,
  type PdfLayout,
  type QuizAnswer,
  type QuizArtifact,
  STUDY_MATERIAL_LABELS,
  STUDY_MATERIAL_LABELS_EN,
  type StructuredQuestion,
} from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { HttpError } from '../_shared/errors.ts';
import { requireModule } from '../_shared/preferences.ts';
import { FileTextStore, sha256Hex, toBase64 } from '../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { cleanEngineeringCard, draftsFor, type QuizSource, quizPrompt, writeEngineeringCards } from '../_shared/cards/engineering.ts';
import type { EngineeringCardsDraft } from '../_shared/contracts/cards.contract.ts';
import type { TablesInsert } from '../_shared/database.types.ts';
import { runInBackground } from '../_shared/http.ts';
import type { LlmProvider } from '../_shared/llm/provider.ts';
import { type PdfStructuredQuestion, renderPdf } from './outside/pdf.ts';
import { RELAY_FROM_HEADER, type RelayLink, WORKER_ID } from './relay.ts';
import { applyRun, type DailyLogActor, type TaskOutcome } from './tools/checkin-engine.ts';
import { SCORABLE_TASK_TYPES } from './tools/materials.ts';

const KEPT_BUCKET = 'attachments';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface ArtifactDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  /** The student's model, for the quiz's twin cards. */
  llm?: () => LlmProvider;
}

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

/** "16 Eki 2026" */
export function turkishDate(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "16 Eki 2026" or "16 Oct 2026": the date in the document's own language. */
export function documentDate(date: Date, language: MaterialLanguage): string {
  return language === 'en' ? `${date.getUTCDate()} ${MONTHS_EN[date.getUTCMonth()]} ${date.getUTCFullYear()}` : turkishDate(date);
}

/** The words a document's own pages use, in its language. */
const WORDS = {
  tr: { research: 'Araştırma raporu', sources: 'Kaynaklar', topics: 'Konular', order: 'Sıra', mixed: 'Karışık tekrar seti', quiz: 'Mini sınav', questions: 'Sorular', key: 'Cevap anahtarı', topic: 'Konu' },
  en: { research: 'Research report', sources: 'Sources', topics: 'Topics', order: 'Order', mixed: 'Mixed review set', quiz: 'Quiz', questions: 'Questions', key: 'Answer key', topic: 'Topic' },
} as const;

/** What a document was written in; the Feynman check is the student's own chat and stays Turkish. */
export function artifactLanguage(artifact: CanvasArtifact): MaterialLanguage {
  return artifact.kind === 'feynman_review' ? 'tr' : artifact.language;
}

const LETTER = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Any canvas document as Markdown: what the PDF is set from, and what "Markdown indir" hands out. */
export function artifactMarkdown(artifact: CanvasArtifact, topicTitle: (id: string) => string): { title: string; label: string; markdown: string } {
  const words = WORDS[artifactLanguage(artifact)];
  switch (artifact.kind) {
    case 'material':
      return {
        title: artifact.title,
        label: (artifact.language === 'en' ? STUDY_MATERIAL_LABELS_EN : STUDY_MATERIAL_LABELS)[artifact.materialKind],
        markdown: artifact.markdown,
      };
    case 'research_report':
      return {
        title: artifact.question.length > 120 ? `${artifact.question.slice(0, 119)}…` : artifact.question,
        label: words.research,
        markdown: [
          artifact.markdown,
          '',
          `## ${words.sources}`,
          ...artifact.sources.map((source) => `- [${source.ref}] ${source.title} — ${source.site} (${source.url})`),
        ].join('\n'),
      };
    case 'quiz': {
      const questions = artifact.questions.flatMap((question, index) => [
        `${index + 1}. ${question.letter ? `**(${question.letter})** ` : ''}${question.prompt.replace(/\n+/g, ' ')}`,
        ...question.choices.map((choice, choiceIndex) => `   - ${LETTER[choiceIndex]}) ${choice.replace(/\n+/g, ' ')}`),
      ]);
      const key = artifact.questions.map((question, index) => {
        const right = question.answerIndex !== null ? `${LETTER[question.answerIndex]}) ` : '';
        return `${index + 1}. ${right}${question.answer.replace(/\n+/g, ' ')}${question.explanation ? ` — ${question.explanation.replace(/\n+/g, ' ')}` : ''}`;
      });
      const parts = artifact.parts.length
        ? [
            `**${words.topics}:** ${artifact.parts.map((part) => `${part.letter} = ${part.title}`).join(', ')}`,
            `**${words.order}:** ${artifact.sequence.join(' ')}`,
            '',
          ]
        : [];
      return {
        title: artifact.title,
        label: artifact.mode === 'mixed_set' ? words.mixed : words.quiz,
        markdown: [...parts, `## ${words.questions}`, ...questions, '', `## ${words.key}`, ...key].join('\n'),
      };
    }
    case 'feynman_review':
      return {
        title: `${topicTitle(artifact.topicId)} — Feynman kontrolü`,
        label: 'Feynman kontrolü',
        markdown: [
          `**Kapsama:** %${artifact.coverage}`,
          '',
          '## Doğru anlatılanlar',
          ...(artifact.covered.length ? artifact.covered.map((item) => `- ${item}`) : ['- —']),
          '',
          '## Eksikler',
          ...(artifact.missing.length ? artifact.missing.map((item) => `- ${item.major ? '**Temel:** ' : ''}${item.point} — ${item.why}`) : ['- —']),
          '',
          '## Yanlışlar',
          ...(artifact.misconceptions.length ? artifact.misconceptions.map((item) => `- "${item.claim}" → ${item.correction}`) : ['- —']),
          ...(artifact.closedSinceLast?.length
            ? ['', '## Öncekinden kapanan eksikler', ...artifact.closedSinceLast.map((item) => `- ${item}`)]
            : []),
          ...(artifact.stillMissing?.length
            ? ['', '## Hâlâ eksik kalanlar', ...artifact.stillMissing.map((item) => `- ${item}`)]
            : []),
          ...(artifact.preQuestionCheck?.length
            ? [
                '',
                '## Ön soru kontrolü',
                ...artifact.preQuestionCheck.map((item) => `- **${item.question}** (${item.verdict}): ${item.note}`),
              ]
            : []),
          '',
          '## Sonraki adım',
          artifact.nextStep,
        ].join('\n'),
      };
  }
}

async function loadArtifact(user: TypedClient, messageId: string): Promise<CanvasArtifact> {
  const { data, error } = await user.from('assistant_messages').select('id, canvas_artifact').eq('id', messageId).maybeSingle();
  if (error) throw dbError('load canvas', error);
  if (!data) throw new HttpError('not_found', 'Mesaj bulunamadı.');
  const parsed = CanvasArtifactSchema.safeParse(data.canvas_artifact);
  if (!parsed.success) throw new HttpError('not_found', 'Bu mesajın tuvalde bir belgesi yok.');
  return parsed.data;
}

async function storeArtifact(service: TypedClient, userId: string, messageId: string, artifact: CanvasArtifact): Promise<void> {
  const { error } = await service
    .from('assistant_messages')
    .update({ canvas_artifact: artifact as unknown as Json })
    .eq('id', messageId)
    .eq('user_id', userId);
  if (error) throw dbError('save canvas', error);
}

/** What the library calls a document the assistant wrote. */
export function categoryOfArtifact(artifact: CanvasArtifact): string {
  if (artifact.kind === 'quiz') return 'exam';
  if (artifact.kind === 'research_report') return 'reading';
  if (artifact.kind !== 'material') return 'other';
  switch (artifact.materialKind) {
    case 'mock_exam':
    case 'quiz':
    case 'mixed_set':
      return 'exam';
    case 'summary':
    case 'formula_sheet':
      return 'summary';
    case 'worksheet':
      return 'homework';
  }
}

/**
 * The student's edits laid over a document. A research report's title is its
 * question; it has no kind and no task, so those are left as they are.
 */
export function applyArtifactChanges(artifact: CanvasArtifact, changes: ArtifactChanges): CanvasArtifact {
  switch (artifact.kind) {
    case 'material':
      return {
        ...artifact,
        ...(changes.title !== undefined ? { title: changes.title } : {}),
        ...(changes.markdown !== undefined ? { markdown: changes.markdown } : {}),
        ...(changes.materialKind !== undefined ? { materialKind: changes.materialKind } : {}),
        ...(changes.language !== undefined ? { language: changes.language } : {}),
        ...(changes.topicIds !== undefined ? { topicIds: [...new Set(changes.topicIds)] } : {}),
        ...(changes.taskId !== undefined ? { taskId: changes.taskId } : {}),
      };
    case 'research_report':
      return {
        ...artifact,
        ...(changes.title !== undefined ? { question: changes.title } : {}),
        ...(changes.markdown !== undefined ? { markdown: changes.markdown } : {}),
        ...(changes.language !== undefined ? { language: changes.language } : {}),
        ...(changes.topicIds !== undefined ? { topicIds: [...new Set(changes.topicIds)] } : {}),
      };
    default:
      throw new HttpError('bad_request', 'Bu belge sayfasında düzenlenemez; yalnızca çalışma belgeleri ve araştırma raporları düzenlenir.');
  }
}

/** Reads the student's preferred BOOX PDF page size (`profiles.boox_page_size`), defaulting to A4. */
export async function readBooxPageSize(service: TypedClient, userId: string): Promise<BooxPageSize> {
  const { data, error } = await service.from('profiles').select('boox_page_size').eq('id', userId).maybeSingle();
  if (error) return 'A4';
  const parsed = BooxPageSizeSchema.safeParse(data?.boox_page_size);
  return parsed.success ? parsed.data : 'A4';
}

/** Converts a MaterialArtifact or QuizArtifact's questions into PDF-ready structured questions. */
function pdfQuestionsOf(artifact: CanvasArtifact): PdfStructuredQuestion[] | undefined {
  if (artifact.kind === 'material' && artifact.questions && artifact.questions.length > 0) {
    return artifact.questions.map((q) => ({
      id: q.id,
      points: q.points,
      prompt: q.prompt,
      answer: q.answer,
      ...(q.rubric ? { rubric: q.rubric } : {}),
    }));
  }
  if (artifact.kind === 'quiz' && artifact.questions.length > 0) {
    return artifact.questions.map((q, index) => {
      const choicesText = q.choices.length
        ? `\n\n${q.choices.map((c, ci) => `- ${LETTER[ci] ?? String(ci + 1)}) ${c}`).join('\n')}`
        : '';
      const rightPrefix = q.answerIndex !== null ? `${LETTER[q.answerIndex] ?? ''}) ` : '';
      const explanation = q.explanation ? `\n\n${q.explanation}` : '';
      return {
        id: q.id || `Q${index + 1}`,
        points: 1,
        prompt: `${q.letter ? `**(${q.letter})** ` : ''}${q.prompt}${choicesText}`,
        answer: `${rightPrefix}${q.answer}${explanation}`.trim(),
      };
    });
  }
  return undefined;
}

/** Builds the structured_doc JSON stored on `attachments` so `read_document(E…)` returns structured questions (3.1). */
export function buildStructuredDocPayload(
  artifact: CanvasArtifact,
  meta: { layout: PdfLayout; pageSize: BooxPageSize },
): Record<string, unknown> | null {
  if (artifact.kind === 'material') {
    const questions: StructuredQuestion[] = artifact.questions ?? [];
    const pointTotal = questions.reduce((sum, q) => sum + q.points, 0);
    return {
      title: artifact.title,
      kind: artifact.materialKind,
      language: artifact.language,
      layout: meta.layout,
      pageSize: meta.pageSize,
      topicIds: artifact.topicIds,
      ...(questions.length > 0 ? { questions, pointTotal } : {}),
    };
  }
  if (artifact.kind === 'quiz') {
    const questions: StructuredQuestion[] = artifact.questions.map((q, index) => ({
      id: q.id || `q${index + 1}`,
      topicId: q.topicId,
      ...(q.pattern ? { pattern: q.pattern } : {}),
      ...(q.patternId ? { patternId: q.patternId } : {}),
      points: 1,
      prompt: q.choices.length
        ? `${q.prompt}\n${q.choices.map((c, ci) => `- ${LETTER[ci] ?? ci + 1}) ${c}`).join('\n')}`
        : q.prompt,
      answer: `${q.answerIndex !== null ? `${LETTER[q.answerIndex]}) ` : ''}${q.answer}${q.explanation ? ` — ${q.explanation}` : ''}`.trim(),
    }));
    return {
      title: artifact.title,
      kind: artifact.mode,
      language: artifact.language,
      layout: meta.layout,
      pageSize: meta.pageSize,
      topicIds: [...new Set(artifact.questions.map((q) => q.topicId))],
      questions,
      pointTotal: questions.length,
    };
  }
  return null;
}

/** The document set as a PDF (standard A4 or BOOX layout), its header naming the topic it is kept with. */
async function documentPdf(
  artifact: CanvasArtifact,
  topic: { id: string; title: string } | null,
  options: { layout?: PdfLayout; pageSize?: BooxPageSize } = {},
) {
  const language = artifactLanguage(artifact);
  const document = artifactMarkdown(artifact, (id) => (topic && id === topic.id ? topic.title : WORDS[language].topic));
  const layout: PdfLayout = options.layout ?? 'standard';
  const pageSize: BooxPageSize = options.pageSize ?? 'A4';
  const structuredQuestions =
    artifact.kind === 'material' && artifact.questions && artifact.questions.length > 0
      ? pdfQuestionsOf(artifact)
      : layout === 'boox' && artifact.kind === 'quiz'
        ? pdfQuestionsOf(artifact)
        : undefined;
  const bytes = await renderPdf({
    title: document.title,
    subtitle: [APP_NAME, document.label, topic?.title, documentDate(new Date(), language)].filter(Boolean).join(' · '),
    markdown: document.markdown,
    language,
    layout,
    pageSize,
    ...(structuredQuestions ? { questions: structuredQuestions } : {}),
  });
  return { document, bytes, layout, pageSize };
}

/** "Kaydet" on the document page: the edits checked (topics and task are the student's) and stored on the answer. */
export async function updateArtifact(
  deps: ArtifactDeps,
  body: { messageId: string; changes: ArtifactChanges },
): Promise<AssistantUpdateArtifactResponse> {
  const artifact = await loadArtifact(deps.user, body.messageId);
  const next = applyArtifactChanges(artifact, body.changes);
  const parsed = CanvasArtifactSchema.safeParse(next);
  if (!parsed.success) throw new HttpError('bad_request', 'Belge kaydedilemedi: bir alan sınırı aşıyor.');

  const topicIds = body.changes.topicIds ? [...new Set(body.changes.topicIds)] : [];
  if (topicIds.length > 0) {
    const { data, error } = await deps.user.from('topics').select('id').in('id', topicIds);
    if (error) throw dbError('load topics', error);
    if ((data ?? []).length !== topicIds.length) throw new HttpError('not_found', 'Seçilen konulardan biri bulunamadı.');
  }
  if (body.changes.taskId && artifact.kind === 'material') {
    const { data, error } = await deps.user.from('tasks').select('id').eq('id', body.changes.taskId).maybeSingle();
    if (error) throw dbError('load task', error);
    if (!data) throw new HttpError('not_found', 'Görev bulunamadı.');
  }

  await storeArtifact(deps.service, deps.userId, body.messageId, parsed.data);
  return { messageId: body.messageId, artifact: parsed.data, invalidate: [] };
}

/** "Önizle" on the document page: the PDF as it would be kept, with the unsaved edits — nothing written. */
export async function previewArtifact(
  deps: ArtifactDeps,
  body: { messageId: string; draft?: ArtifactChanges | undefined },
): Promise<AssistantPreviewArtifactResponse> {
  const stored = await loadArtifact(deps.user, body.messageId);
  const parsed = CanvasArtifactSchema.safeParse(body.draft ? applyArtifactChanges(stored, body.draft) : stored);
  if (!parsed.success) throw new HttpError('bad_request', 'Belge önizlenemedi: bir alan sınırı aşıyor.');
  const artifact = parsed.data;

  const topicId =
    artifact.kind === 'material' || artifact.kind === 'research_report'
      ? (artifact.topicIds[0] ?? null)
      : artifact.kind === 'feynman_review'
        ? artifact.topicId
        : (artifact.questions[0]?.topicId ?? null);
  let topic: { id: string; title: string } | null = null;
  if (topicId) {
    const { data, error } = await deps.user.from('topics').select('id, title').eq('id', topicId).maybeSingle();
    if (error) throw dbError('load topic', error);
    topic = data;
  }
  const { document, bytes } = await documentPdf(artifact, topic);
  if (bytes.byteLength > MAX_FILE_BYTES) throw new HttpError('bad_request', 'Belge 20 MB sınırını aşıyor.');
  return { title: document.title, pdfBase64: toBase64(bytes), bytes: bytes.byteLength };
}

export async function saveArtifact(
  deps: ArtifactDeps,
  body: { messageId: string; topicId: string; taskId: string | null; layout?: PdfLayout; pageSize?: BooxPageSize },
): Promise<AssistantSaveArtifactResponse & { pages?: number; layout?: PdfLayout; pageSize?: BooxPageSize }> {
  const artifact = await loadArtifact(deps.user, body.messageId);
  const { data: topic, error: topicError } = await deps.user.from('topics').select('id, title').eq('id', body.topicId).maybeSingle();
  if (topicError) throw dbError('load topic', topicError);
  if (!topic) throw new HttpError('not_found', 'Konu bulunamadı.');
  if (body.taskId !== null) {
    const { data: task, error: taskError } = await deps.user.from('tasks').select('id, topic_id').eq('id', body.taskId).maybeSingle();
    if (taskError) throw dbError('load task', taskError);
    if (!task) throw new HttpError('not_found', 'Görev bulunamadı.');
    if (task.topic_id !== topic.id) throw new HttpError('bad_request', 'Görev seçilen konuya ait değil.');
  }

  const layout: PdfLayout = body.layout ?? 'standard';
  const pageSize: BooxPageSize =
    body.pageSize ?? (layout === 'boox' ? await readBooxPageSize(deps.service, deps.userId) : 'A4');
  const { document, bytes } = await documentPdf(artifact, topic, { layout, pageSize });
  if (bytes.byteLength > MAX_FILE_BYTES) throw new HttpError('bad_request', 'Belge 20 MB sınırını aşıyor.');

  let pageCount: number | null = null;
  try {
    const loaded = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    pageCount = loaded.getPageCount();
  } catch {
    pageCount = null;
  }

  const { data: used, error: usageError } = await deps.service.rpc('attachment_bytes_used', { p_user: deps.userId });
  if (usageError) throw dbError('read attachment usage', usageError);
  if ((typeof used === 'number' ? used : 0) + bytes.byteLength > ATTACHMENT_QUOTA_BYTES) {
    throw new HttpError('bad_request', `Ek alanın (${ATTACHMENT_QUOTA_LABEL}) dolu; eski ekleri silerek yer açabilirsin.`);
  }

  const id = crypto.randomUUID();
  const path = `${deps.userId}/${id}.pdf`;
  const { error: uploadError } = await deps.service.storage
    .from(KEPT_BUCKET)
    .upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (uploadError) throw new HttpError('internal', 'Storage error during upload artifact.', { cause: uploadError });
  const title = document.title.replace(/\s+/g, ' ').trim().slice(0, 200) || document.label;
  const sha256 = await sha256Hex(bytes);
  const structuredDoc = buildStructuredDocPayload(artifact, { layout, pageSize });
  const { error: insertError } = await deps.service.from('attachments').insert({
    id,
    user_id: deps.userId,
    topic_id: topic.id,
    task_id: body.taskId,
    kind: 'file',
    title,
    storage_path: path,
    mime_type: 'application/pdf',
    size_bytes: bytes.byteLength,
    // Written by the assistant: typed, of a known kind, its text known.
    origin: 'assistant_doc',
    category: categoryOfArtifact(artifact),
    no_handwriting: true,
    content_sha256: sha256,
    ...(pageCount !== null ? { page_count: pageCount } : {}),
    ...(structuredDoc ? { structured_doc: structuredDoc as Json } : {}),
  });
  if (insertError) {
    await deps.service.storage.from(KEPT_BUCKET).remove([path]);
    // The table's own limits (30 a task, 200 a topic) speak the student's language.
    if (insertError.code === '23514' || insertError.code === 'P0001') throw new HttpError('bad_request', insertError.message);
    throw dbError('insert artifact attachment', insertError);
  }
  // Its text is the Markdown it was made from: searchable at once, read by the assistant for free.
  await new FileTextStore(deps.service, deps.userId).put(sha256, 'text', document.markdown, { pages: pageCount });
  if (artifact.kind === 'material' || artifact.kind === 'quiz') {
    await storeArtifact(deps.service, deps.userId, body.messageId, { ...artifact, savedAttachmentId: id });
  }
  return {
    attachmentId: id,
    title,
    invalidate: ['attachments'],
    ...(pageCount !== null ? { pages: pageCount } : {}),
    layout,
    pageSize,
  };
}

/** An exam: what "Sınavları otomatik PDF olarak kaydet" keeps — a mock exam, a mini quiz, a mixed set, as a document or on the canvas. */
export function isExamArtifact(artifact: CanvasArtifact): artifact is MaterialArtifact | QuizArtifact {
  if (artifact.kind === 'quiz') return true;
  return artifact.kind === 'material' && (artifact.materialKind === 'mock_exam' || artifact.materialKind === 'quiz' || artifact.materialKind === 'mixed_set');
}

/** Settings' "Sınavları otomatik PDF olarak kaydet" (profiles.auto_save_exams); off on a database without it. */
export async function autoSavesExams(service: TypedClient, userId: string): Promise<boolean> {
  const { data, error } = await service.from('profiles').select('auto_save_exams').eq('id', userId).maybeSingle();
  if (error) {
    console.warn(JSON.stringify({ event: 'auto_save_setting_unread', code: error.code, message: error.message }));
    return false;
  }
  return data?.auto_save_exams ?? false;
}

/**
 * Where an exam keeps itself: on its task (and the task's topic) when it has
 * one, else on its first topic. Null when it has no topic — an attachment
 * always belongs to one, so the student picks it on the canvas.
 */
export async function examSaveTarget(
  user: TypedClient,
  artifact: MaterialArtifact | QuizArtifact,
): Promise<{ topicId: string; taskId: string | null } | null> {
  if (artifact.taskId !== null) {
    const { data, error } = await user.from('tasks').select('id, topic_id').eq('id', artifact.taskId).maybeSingle();
    if (error) throw dbError('load task', error);
    if (data?.topic_id) return { topicId: data.topic_id, taskId: data.id };
  }
  const topicId = artifact.kind === 'material' ? artifact.topicIds[0] : artifact.questions[0]?.topicId;
  return topicId ? { topicId, taskId: null } : null;
}

/**
 * save_artifact as a request of its own, sent by the function to itself with
 * the student's JWT: setting the PDF takes that request's CPU time, never the
 * answer's. Throws with the reason the student reads.
 */
export async function saveArtifactByRequest(
  link: RelayLink,
  body: { messageId: string; topicId: string; taskId: string | null },
  timeoutMs: number,
): Promise<AssistantSaveArtifactResponse> {
  const response = await fetch(link.url, {
    method: 'POST',
    headers: {
      Authorization: link.authorization,
      apikey: link.apikey,
      'Content-Type': 'application/json',
      [RELAY_FROM_HEADER]: WORKER_ID,
    },
    body: JSON.stringify({ action: 'save_artifact', format: 'pdf', ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (json as { error?: { message?: unknown } } | null)?.error?.message;
    throw new Error(typeof message === 'string' && message.trim() ? message : `Kayıt isteği başarısız (HTTP ${response.status})`);
  }
  const parsed = AssistantSaveArtifactResponseSchema.safeParse(json);
  if (!parsed.success) throw new Error('Kayıt isteğinin cevabı okunamadı');
  return parsed.data;
}

/** The canvas answers, marked: a choice against the key, an open question by the student's own verdict. */
export function scoreQuiz(artifact: QuizArtifact, answers: readonly QuizAnswer[]): NonNullable<QuizArtifact['result']> {
  const given = new Map(answers.map((answer) => [answer.questionId, answer]));
  const marked = artifact.questions.map((question) => {
    const answer = given.get(question.id) ?? { questionId: question.id, choiceIndex: null, selfCorrect: null };
    const correct =
      question.answerIndex !== null && question.choices.length > 0
        ? answer.choiceIndex === question.answerIndex
        : answer.selfCorrect === true;
    return { question, answer: { ...answer, correct } };
  });
  const byTopic = new Map<string, { correct: number; total: number }>();
  const byPatternMap = new Map<string, { patternId: string | null; correct: number; total: number }>();
  for (const { question, answer } of marked) {
    const entry = byTopic.get(question.topicId) ?? { correct: 0, total: 0 };
    entry.total++;
    if (answer.correct) entry.correct++;
    byTopic.set(question.topicId, entry);
    if (question.pattern) {
      const pEntry = byPatternMap.get(question.pattern) ?? {
        patternId: question.patternId ?? null,
        correct: 0,
        total: 0,
      };
      pEntry.total++;
      if (answer.correct) pEntry.correct++;
      byPatternMap.set(question.pattern, pEntry);
    }
  }
  const byPattern = [...byPatternMap.entries()].map(([pattern, entry]) => ({
    pattern,
    ...(entry.patternId ? { patternId: entry.patternId } : {}),
    correct: entry.correct,
    total: entry.total,
  }));
  return {
    correct: marked.filter((item) => item.answer.correct).length,
    total: marked.length,
    byTopic: [...byTopic.entries()].map(([topicId, entry]) => ({ topicId, ...entry })),
    ...(byPattern.length > 0 ? { byPattern } : {}),
    finishedAt: new Date().toISOString(),
    answers: marked.map((item) => item.answer),
    recorded: 'none',
    dailyLogId: null,
  };
}

/** A wrong answer, as the card writer reads it. */
export interface QuizCardSource {
  questionId: string;
  topicId: string;
  source: QuizSource;
}

/**
 * The questions a finished quiz left wrong, as sources for their twin cards
 * (Q1, Q2…): the question, its options and key, and what the student
 * answered — so the twin can warn against the very distractor they took.
 */
export function quizCardSources(
  artifact: QuizArtifact,
  result: NonNullable<QuizArtifact['result']>,
  placeOf: (topicId: string) => string,
  skip: ReadonlySet<string> = new Set(),
): QuizCardSource[] {
  const given = new Map(result.answers.map((answer) => [answer.questionId, answer]));
  return artifact.questions
    .filter((question) => {
      const answer = given.get(question.id);
      return answer !== undefined ? !answer.correct : true;
    })
    .filter((question) => !skip.has(question.id))
    .map((question, index) => {
      const answer = given.get(question.id);
      const choice = answer?.choiceIndex ?? null;
      const right =
        question.answerIndex !== null && question.choices[question.answerIndex] !== undefined
          ? `${LETTER[question.answerIndex]}) ${question.choices[question.answerIndex]}${question.answer.trim() ? ` — ${question.answer.trim()}` : ''}`
          : question.answer.trim();
      const mine =
        question.choices.length === 0
          ? 'kendi çözümünü yanlış buldu'
          : choice === null
            ? 'boş bıraktı'
            : `${LETTER[choice]}) ${question.choices[choice] ?? ''}`;
      return {
        questionId: question.id,
        topicId: question.topicId,
        source: {
          ref: `Q${index + 1}`,
          place: placeOf(question.topicId),
          prompt: question.prompt,
          choices: question.choices,
          rightAnswer: right || '—',
          studentAnswer: mine,
          explanation: question.explanation,
        },
      };
    });
}

/**
 * The writer's twins, checked, as card rows: open-ended (options stripped,
 * never a question that leans on them), a quiz_variant or a first_step —
 * made once per question (source_key), the same key a card of the old kind
 * had. A question the writer wrote nothing usable for makes no card.
 */
export function quizCardRows(
  messageId: string,
  userId: string,
  sources: readonly QuizCardSource[],
  drafts: EngineeringCardsDraft['cards'],
  notAnswers: (topicId: string) => readonly string[],
): TablesInsert<'cards'>[] {
  return sources.flatMap((item) => {
    for (const draft of draftsFor(drafts, item.source.ref)) {
      const card = cleanEngineeringCard(draft, { allowed: ['quiz_variant', 'first_step'], notAnswers: notAnswers(item.topicId) });
      if (!card) continue;
      return [
        {
          user_id: userId,
          topic_id: item.topicId,
          kind: card.kind,
          card_type: card.cardType,
          front: card.front,
          back: card.back,
          extra: card.extra,
          source: 'quiz',
          source_key: `quiz:${messageId}:${item.questionId}`,
          message_id: messageId,
          status: 'active',
        },
      ];
    }
    return [];
  });
}

/** A topic's share of a mixed-set step: right answers scaled to the step's own count. */
export function scaledCorrect(correct: number, total: number, target: number | null): number | null {
  if (target === null || total === 0) return null;
  return Math.max(0, Math.min(target, Math.round((correct / total) * target)));
}

export async function recordQuizResult(
  deps: ArtifactDeps & { model: string; actor?: DailyLogActor },
  body: { messageId: string; answers: readonly QuizAnswer[]; today: IsoDate },
): Promise<AssistantQuizResultResponse> {
  const artifact = await loadArtifact(deps.user, body.messageId);
  if (artifact.kind !== 'quiz') throw new HttpError('bad_request', 'Bu belge bir sınav değil.');
  if (artifact.result !== null) throw new HttpError('conflict', 'Bu sınav zaten bitirildi.');
  const known = new Set(artifact.questions.map((question) => question.id));
  if (body.answers.some((answer) => !known.has(answer.questionId))) throw new HttpError('bad_request', 'Cevaplardan biri bu sınava ait değil.');

  const result = scoreQuiz(artifact, body.answers);
  const invalidate = new Set<AssistantInvalidation>(['threads']);
  let note: string | null = artifact.taskId === null ? 'Bir göreve bağlı değil; sonuç yalnızca burada görünür.' : null;

  if (artifact.taskId !== null) {
    const { data: task, error } = await deps.user
      .from('tasks')
      .select('id, type, status, target_count, title')
      .eq('id', artifact.taskId)
      .maybeSingle();
    if (error) throw dbError('load quiz task', error);
    const { data: steps, error: stepsError } = await deps.user
      .from('tasks')
      .select('id, topic_id, target_count')
      .eq('parent_task_id', artifact.taskId);
    if (stepsError) throw dbError('load mixed set steps', stepsError);

    if (!task) {
      note = 'Bağlı görev artık yok; sonuç yalnızca burada görünür.';
    } else if (steps.length > 0) {
      const results = steps.flatMap((step) => {
        const topic = result.byTopic.find((entry) => entry.topicId === step.topic_id);
        return topic ? [{ task_id: step.id, correct: scaledCorrect(topic.correct, topic.total, step.target_count) }] : [];
      });
      if (results.length === 0) {
        note = 'Setin adımlarıyla aynı konuda soru yoktu; sonuç sete işlenmedi.';
      } else {
        const { error: rpcError } = await deps.user.rpc('complete_mixed_set', {
          p_task_id: task.id,
          p_results: results as unknown as Json,
          p_on: body.today,
        });
        if (rpcError) throw new HttpError('bad_request', `Sonuç sete işlenemedi: ${rpcError.message}`.slice(0, 300));
        result.recorded = 'mixed_set';
        for (const key of ['tasks', 'topics', 'capacity'] as const) invalidate.add(key);
      }
    } else if (SCORABLE_TASK_TYPES.has(task.type)) {
      const outcome: TaskOutcome = {
        taskId: task.id,
        outcome: 'completed',
        problemsSolved: result.total,
        correctCount: result.correct,
        daysAgo: null,
        correctsEarlierReport: task.status === 'completed' || task.status === 'failed',
        confidence: null,
        weakConcept: null,
        weakResolved: false,
        weakDetail: null,
        weakConcrete: false,
      };
      const run = await applyRun(
        { ...deps, actor: deps.actor ?? 'student' },
        body.today,
        EMPTY_CHECKIN_PROPOSAL,
        `Tuvaldeki sınav: ${task.title} — ${result.correct}/${result.total} doğru`,
        [outcome],
      );
      result.recorded = 'quiz_task';
      result.dailyLogId = run.dailyLogId;
      for (const key of ['tasks', 'topics', 'checkins', 'capacity'] as const) invalidate.add(key);
    } else {
      note = 'Bağlı görev bir sınav görevi değil; sonuç yalnızca burada görünür.';
    }
  }

  const finished: QuizArtifact = { ...artifact, result };
  await storeArtifact(deps.service, deps.userId, body.messageId, finished);
  await logChangeEvent(deps.service, {
    userId: deps.userId,
    actor: deps.actor ?? 'student',
    kind: 'quiz_finished',
    summary: `Sınav tamamlandı: ${artifact.title} (${result.correct}/${result.total})`,
    rowRefs: [
      { prefix: 'Z', id: body.messageId },
      ...(artifact.taskId ? [{ prefix: 'T', id: artifact.taskId }] : []),
    ],
    meta: { correct: result.correct, total: result.total, recorded: result.recorded },
  });

  // What went wrong is worth remembering — when the student wants it so: a
  // twin card per question, written by the student's model after the score
  // is back (it takes a while), studied on Kartlar. Off ("Otomatik kart" on
  // Kartlar), the quiz offers "Yanlışları karta çevir" instead (addQuizCards).
  let cardsPending = 0;
  if (deps.llm && result.correct < result.total && (await autoCardsOn(deps.service, deps.userId))) {
    cardsPending = result.total - result.correct;
    runInBackground(
      insertQuizCards(deps, body.messageId, finished, result).catch((error) => {
        console.warn(JSON.stringify({ event: 'quiz_cards_failed', message: error instanceof Error ? error.message : String(error) }));
      }),
    );
  }
  return { messageId: body.messageId, artifact: finished, note, cardsAdded: 0, cardsPending, invalidate: [...invalidate] };
}

/**
 * Kartlar' "Otomatik kart" switch (profiles.cards_from_mistakes): new
 * mistake-book entries and a quiz's wrong answers become cards by
 * themselves only when it is on. Off by default, and off when unreadable.
 */
async function autoCardsOn(service: TypedClient, userId: string): Promise<boolean> {
  const { data, error } = await service.from('profiles').select('cards_from_mistakes, hidden_modules').eq('id', userId).maybeSingle();
  if (error) {
    console.warn(JSON.stringify({ event: 'auto_cards_read_failed', message: error.message }));
    return false;
  }
  // With Kartlar turned off nothing is written for it, whatever the switch says.
  return (data?.cards_from_mistakes ?? false) && isModuleOpen(data?.hidden_modules ?? [], 'cards');
}

/**
 * The quiz's wrong answers as twin cards — one writer call for all of them;
 * a question that is a card already is neither written nor made twice.
 */
async function insertQuizCards(
  deps: ArtifactDeps,
  messageId: string,
  artifact: QuizArtifact,
  result: NonNullable<QuizArtifact['result']>,
): Promise<number> {
  if (!deps.llm) throw new HttpError('internal', 'No model for the quiz cards.');
  const { data: existing, error: existingError } = await deps.user
    .from('cards')
    .select('source_key')
    .like('source_key', `quiz:${messageId}:%`);
  if (existingError) throw dbError('load quiz cards', existingError);
  const made = new Set((existing ?? []).map((row) => row.source_key?.split(':')[2] ?? ''));

  const topicIds = [...new Set(artifact.questions.map((question) => question.topicId))];
  const { data: topics, error: topicsError } = await deps.user
    .from('topics')
    .select('id, title, course:courses!topics_course_fk(name, code)')
    .in('id', topicIds);
  if (topicsError) throw dbError('load quiz topics', topicsError);
  const topicOf = new Map((topics ?? []).map((topic) => [topic.id, topic]));
  const placeOf = (topicId: string) => {
    const topic = topicOf.get(topicId);
    if (!topic) return artifact.title;
    const course = topic.course ? (topic.course.code ?? topic.course.name) : null;
    return [course, topic.title].filter(Boolean).join(' › ');
  };

  const sources = quizCardSources(artifact, result, placeOf, made);
  if (sources.length === 0) return 0;
  const draft = await writeEngineeringCards(deps.llm(), quizPrompt(sources.map((item) => item.source)));
  const cards = quizCardRows(messageId, deps.userId, sources, draft.cards, (topicId) => [topicOf.get(topicId)?.title ?? '']);
  if (cards.length === 0) return 0;
  const { data, error } = await deps.service
    .from('cards')
    .upsert(cards, { onConflict: 'user_id,source_key', ignoreDuplicates: true })
    .select('id');
  if (error) throw dbError('quiz cards', error);
  return data.length;
}

/** One line, at most `max` characters, cut at a word with "…". */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * A finished quiz's wrong answers as mistake-book rows: what was asked and
 * what was answered (the entry, ≤ 300), the key and why (its correction,
 * ≤ 600), labelled with the quiz's title. Concrete by construction — the very
 * thing the book is for.
 */
export function quizMistakes(artifact: QuizArtifact, result: NonNullable<QuizArtifact['result']>) {
  const given = new Map(result.answers.map((answer) => [answer.questionId, answer]));
  return artifact.questions.flatMap((question) => {
    const answer = given.get(question.id);
    if (!answer || answer.correct) return [];
    const mine =
      question.choices.length === 0
        ? 'yanlış çözdüm'
        : answer.choiceIndex === null
          ? 'boş bıraktım'
          : `cevabım ${LETTER[answer.choiceIndex]}) ${oneLine(question.choices[answer.choiceIndex] ?? '', 90)}`;
    const body = `${oneLine(question.prompt, 296 - mine.length - 3)} — ${mine}`;
    const right = question.answerIndex !== null ? `${LETTER[question.answerIndex]}) ` : '';
    const key = `${right}${oneLine(question.answer, 300)}`.trim() || right.trim();
    const why = question.explanation.trim() ? ` — ${oneLine(question.explanation, 560 - key.length)}` : '';
    return [
      {
        topic_id: question.topicId,
        body: oneLine(body, 300),
        concept: oneLine(artifact.title, 120) || null,
        correction: oneLine(`${key}${why}`, 600) || null,
        task_id: artifact.taskId,
      },
    ];
  });
}

/** "Yanlışları hata defterine yaz" under a finished canvas quiz: each wrong answer, an entry with its correction. */
export async function addQuizMistakes(deps: ArtifactDeps, messageId: string): Promise<AssistantQuizMistakesResponse> {
  await requireModule(deps.service, deps.userId, 'notebook');
  const artifact = await loadArtifact(deps.user, messageId);
  if (artifact.kind !== 'quiz') throw new HttpError('bad_request', 'Bu belge bir sınav değil.');
  if (artifact.result === null) throw new HttpError('conflict', 'Sınav henüz bitirilmedi.');
  const rows = quizMistakes(artifact, artifact.result).filter((row) => row.body.length >= 2);
  if (rows.length === 0) return { messageId, mistakesAdded: 0, invalidate: [] };

  // The same slip, still open, is not news (as apply_checkin_mistakes says too).
  const topicIds = [...new Set(rows.map((row) => row.topic_id))];
  const { data: open, error: openError } = await deps.user
    .from('topic_mistakes')
    .select('topic_id, body')
    .in('topic_id', topicIds)
    .is('resolved_at', null);
  if (openError) throw dbError('load open mistakes', openError);
  const known = new Set((open ?? []).map((row) => `${row.topic_id}|${row.body.toLocaleLowerCase('tr')}`));
  const fresh = rows.filter((row) => !known.has(`${row.topic_id}|${row.body.toLocaleLowerCase('tr')}`));
  if (fresh.length === 0) return { messageId, mistakesAdded: 0, invalidate: [] };

  const { data, error } = await deps.service
    .from('topic_mistakes')
    .insert(fresh.map((row) => ({ ...row, user_id: deps.userId })))
    .select('id');
  if (error) {
    if (error.code === '42703') throw new HttpError('bad_request', 'Bu özellik için veritabanı güncellemesi gerekiyor (supabase db push).');
    throw dbError('insert quiz mistakes', error);
  }
  const ids = data.map((row) => row.id);
  // With "Otomatik kart" on, an entry with its correction waits for the card
  // writer — but these questions get their cards as quiz twins
  // (insertQuizCards): the entries wait for nothing.
  const { error: cardError } = await deps.service
    .from('topic_mistakes')
    .update({ card_pending_since: null })
    .eq('user_id', deps.userId)
    .in('id', ids);
  if (cardError) console.warn(JSON.stringify({ event: 'quiz_mistake_cards_left', message: cardError.message }));
  return { messageId, mistakesAdded: ids.length, invalidate: ['mistakes', 'cards'] };
}

/** "Yanlışları karta çevir" under a finished canvas quiz: its wrong answers, as cards, on the student's word. */
export async function addQuizCards(deps: ArtifactDeps, messageId: string): Promise<AssistantQuizCardsResponse> {
  await requireModule(deps.service, deps.userId, 'cards');
  const artifact = await loadArtifact(deps.user, messageId);
  if (artifact.kind !== 'quiz') throw new HttpError('bad_request', 'Bu belge bir sınav değil.');
  if (artifact.result === null) throw new HttpError('conflict', 'Sınav henüz bitirilmedi.');
  const cardsAdded = await insertQuizCards(deps, messageId, artifact, artifact.result);
  return { messageId, cardsAdded, invalidate: cardsAdded > 0 ? ['cards'] : [] };
}
