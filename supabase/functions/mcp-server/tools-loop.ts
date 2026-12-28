// Faz 3b MCP tools (3.8 Course Rubric, 4.1 Topic Briefing, 4.4 Open-Book Exam Pack):
//   - 3.8 set_course_rubric   — versioned instructor criteria (courses.rubric_md + course_rubric_versions)
//   - 4.1 set_topic_briefing  — pre-concept briefing Markdown + exact 3 pre-questions
//   - 4.1 get_topic_briefing  — read topic briefing + student's optional pre-question answers
//   - 4.4 compile_exam_pack   — two-pass TOC + page-numbered open-book exam PDF (standard | print)
import { z } from 'zod';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { foldTr } from '../_shared/domain/note-links.ts';
import {
  compileExamPackTopic,
  EXAM_PACK_INCLUDES,
  type ExamPackInclude,
  type ExamPackTopicData,
  type PatternRecord,
} from '../_shared/domain/patterns.ts';
import { bySyllabusOrder } from '../_shared/domain/syllabus-order.ts';
import { HttpError } from '../_shared/errors.ts';
import { FileTextStore, sha256Hex } from '../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import { documentDate } from '../assistant-chat/artifacts.ts';
import { renderExamPackPdf } from '../assistant-chat/outside/pdf.ts';
import { McpToolError } from './errors.ts';
import { codeOf } from './permanent-handles.ts';
import type { CallScope } from './run.ts';
import { basePlan, handle, handles, requestIdField, tool, type ToolDef } from './tool-def.ts';

const LIBRARY_BUCKET = 'attachments';
const MAX_PDF_BYTES = 20 * 1024 * 1024;

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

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

function cleanFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[çÇ]/g, 'C')
    .replace(/[ğĞ]/g, 'G')
    .replace(/[ıİ]/g, 'I')
    .replace(/[öÖ]/g, 'O')
    .replace(/[şŞ]/g, 'S')
    .replace(/[üÜ]/g, 'U')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// ---------------------------------------------------------------------------
// 3.8 set_course_rubric
// ---------------------------------------------------------------------------
const setCourseRubric = tool({
  name: 'set_course_rubric',
  description:
    'Save or update the instructor\'s grading and solution criteria ("hoca kriterleri") in Markdown for a course (D…). ' +
    'Every write appends an immutable version in `course_rubric_versions` (v1, v2, …) and updates `courses.rubric_md`. ' +
    'The rubric is automatically returned in `get_state` whenever the course is mentioned in `about` and in `read_telemetry(view:"course")`.',
  input: z.object({
    course: handle('Course handle (D…).'),
    markdown: z.string().trim().min(1).max(40_000).describe('Instructor criteria / rubric in Markdown.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Hoca kriterlerini kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`📋 Hoca kriterleri: ${args.course}`, `Hoca kriterleri güncellendi (${args.course})`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const courseId = known.idOf(args.course, 'D');
    if (!courseId) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    const { data: course, error: courseErr } = await user
      .from('courses')
      .select('id, name, code')
      .eq('id', courseId)
      .maybeSingle();
    if (courseErr) throw dbError('load course for rubric', courseErr);
    if (!course) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    const { data: latestRows, error: verErr } = await user
      .from('course_rubric_versions')
      .select('version')
      .eq('course_id', courseId)
      .order('version', { ascending: false })
      .limit(1);
    if (verErr) throw dbError('load course rubric version', verErr);

    const nextVersion = (latestRows?.[0]?.version ?? 0) + 1;
    const now = new Date().toISOString();

    const { error: insVerErr } = await service.from('course_rubric_versions').insert({
      user_id: userId,
      course_id: courseId,
      version: nextVersion,
      markdown: args.markdown,
      actor: scope.deps.session.actorKind,
    });
    if (insVerErr) throw dbError('insert course rubric version', insVerErr);

    const { error: updErr } = await service
      .from('courses')
      .update({ rubric_md: args.markdown, rubric_updated_at: now })
      .eq('id', courseId)
      .eq('user_id', userId);
    if (updErr) throw dbError('update course rubric', updErr);

    const label = course.code ? `${course.code} · ${course.name}` : course.name;
    return {
      text: `[${args.course}] ${label} için hoca kriterleri kaydedildi (sürüm v${nextVersion}).`,
      summary: `${label} hoca kriterleri güncellendi (v${nextVersion}).`,
      structured: {
        course: args.course,
        version: nextVersion,
        updatedAt: now,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 4.1 set_topic_briefing & get_topic_briefing
// ---------------------------------------------------------------------------
export const TopicBriefingInputSchema = z.object({
  topic: handle('Topic handle (K…).'),
  markdown: z.string().trim().min(1).max(40_000).describe('Pre-concept study briefing in Markdown (scope, key questions, traps).'),
  preQuestions: z
    .array(z.string().trim().min(2).max(400))
    .length(3, 'Brifing tam olarak 3 ön soru içermelidir.')
    .describe('Exactly 3 pre-study questions the student should be able to answer by the Feynman step.'),
  resetAnswers: z.boolean().optional().default(false).describe('Reset any saved student pre-question answers (default false).'),
  requestId: requestIdField(),
});

const setTopicBriefing = tool({
  name: 'set_topic_briefing',
  description:
    'Save or update a topic\'s pre-concept study briefing (K…): Markdown overview + EXACTLY 3 pre-questions (`preQuestions`). ' +
    'Shown on the topic page before the Concept step and on the topic\'s Feynman task with optional answer boxes. ' +
    'Also fed into `feynman_review` briefs automatically.',
  input: TopicBriefingInputSchema,
  annotations: { title: 'Konu brifingi kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`🧭 Konu brifingi: ${args.topic}`, `Konu brifingi kaydedildi (${args.topic})`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const topicId = known.idOf(args.topic, 'K');
    if (!topicId) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);

    const { data: topic, error: topicErr } = await user
      .from('topics')
      .select('id, title')
      .eq('id', topicId)
      .maybeSingle();
    if (topicErr) throw dbError('load topic for briefing', topicErr);
    if (!topic) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);

    const { data: existing, error: existErr } = await user
      .from('topic_briefings')
      .select('answers')
      .eq('topic_id', topicId)
      .maybeSingle();
    if (existErr) throw dbError('load existing topic briefing', existErr);

    const answers =
      !args.resetAnswers && existing && existing.answers.length === 3
        ? existing.answers
        : ['', '', ''];

    const { data: saved, error: upsertErr } = await service
      .from('topic_briefings')
      .upsert(
        {
          topic_id: topicId,
          user_id: userId,
          markdown: args.markdown,
          pre_questions: args.preQuestions,
          answers,
        },
        { onConflict: 'topic_id' },
      )
      .select('updated_at')
      .single();
    if (upsertErr || !saved) throw dbError('upsert topic briefing', upsertErr);

    scope.ctx.invalidate.add('topics');
    return {
      text: `[${args.topic}] "${topic.title}" brifingi kaydedildi (3 ön soru).`,
      summary: `[${args.topic}] ${topic.title} brifingi güncellendi.`,
      structured: {
        topic: args.topic,
        preQuestions: args.preQuestions,
        answers,
        updatedAt: saved.updated_at,
      },
    };
  },
});

const getTopicBriefing = tool({
  name: 'get_topic_briefing',
  description:
    'Read a topic\'s saved pre-concept briefing (K…): Markdown body, its 3 pre-questions, the student\'s optional saved answers, and `updatedAt`.',
  input: z.object({
    topic: handle('Topic handle (K…).'),
  }),
  annotations: { title: 'Konu brifingini oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.topic} brifingi okundu`),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    const topicId = known.idOf(args.topic, 'K');
    if (!topicId) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);

    const { data: row, error } = await user
      .from('topic_briefings')
      .select('markdown, pre_questions, answers, updated_at')
      .eq('topic_id', topicId)
      .maybeSingle();
    if (error) throw dbError('read topic briefing', error);
    if (!row) {
      return {
        text: `[${args.topic}] için kayıtlı bir brifing yok.`,
        structured: { topic: args.topic, briefing: null },
      };
    }

    const qLines = row.pre_questions.map((q, idx) => {
      const ans = row.answers[idx]?.trim();
      return `${idx + 1}. ${q}${ans ? `\n   _Öğrenci cevabı:_ ${ans}` : ''}`;
    });
    const text = [
      `# Brifing · [${args.topic}] (güncelleme: ${row.updated_at.slice(0, 10)})`,
      '',
      row.markdown,
      '',
      '## Ön Sorular',
      ...qLines,
    ].join('\n');

    return {
      text,
      structured: {
        topic: args.topic,
        markdown: row.markdown,
        preQuestions: row.pre_questions,
        answers: row.answers,
        updatedAt: row.updated_at,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 4.4 compile_exam_pack
// ---------------------------------------------------------------------------
const compileExamPack = tool({
  name: 'compile_exam_pack',
  description:
    'Compile a printable open-book exam pack PDF for an exam (S…) from its scoped topics (`exam_topics`, or custom `topics`). ' +
    'Produces a two-pass PDF with a real page-numbered Table of Contents on page 1 and each topic starting on a fresh page. ' +
    'Includes selected sections (`briefings`, `concept_notes`, `feynman_notes`, `pattern_sheets`, `formula_sheets`, ' +
    '`mistake_corrections` — strictly ONLY "Doğrusu" correction lines, never raw mistakes). Missing sections are reported in ' +
    '`sections[].missing` without failing compilation. Saved in the library under the exam\'s course (role: study_material, ' +
    'category: summary → syncs to Notlar/<COURSE>/Notlar/). Supports `layout: "standard" | "print"` (monochrome ink-saving).',
  input: z.object({
    exam: handle('Exam handle (S…) to compile the open-book pack for.'),
    include: z
      .array(z.enum(EXAM_PACK_INCLUDES))
      .min(1)
      .max(EXAM_PACK_INCLUDES.length)
      .optional()
      .describe('Sections to include (default: all 6).'),
    order: z.enum(['syllabus', 'custom']).default('syllabus').describe('syllabus (default) or custom (uses `topics` order).'),
    topics: handles('Optional topic handles (K…) for custom ordering or narrowing scope.', 40),
    layout: z.enum(['standard', 'print']).default('standard').describe('standard (default) or print (monochrome, ink-saving).'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Sınav paketi derle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`📚 Sınav paketi: ${args.exam} (${args.layout})`, `Sınav paketi derlendi (${args.exam})`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const examId = known.idOf(args.exam, 'S');
    if (!examId) throw new McpToolError('NOT_FOUND', `${args.exam} sınavı bulunamadı.`);

    const [examRes, examTopicsRes] = await Promise.all([
      user.from('exams').select('id, course_id, title, exam_date').eq('id', examId).maybeSingle(),
      user.from('exam_topics').select('topic_id').eq('exam_id', examId),
    ]);
    if (examRes.error) throw dbError('load exam for pack', examRes.error);
    if (examTopicsRes.error) throw dbError('load exam_topics for pack', examTopicsRes.error);
    const exam = examRes.data;
    if (!exam) throw new McpToolError('NOT_FOUND', `${args.exam} sınavı bulunamadı.`);

    const { data: course, error: courseErr } = await user
      .from('courses')
      .select('id, code, name')
      .eq('id', exam.course_id)
      .maybeSingle();
    if (courseErr) throw dbError('load course for pack', courseErr);
    if (!course) throw new McpToolError('NOT_FOUND', 'Sınavın dersi bulunamadı.');

    let rawTopicIds: string[];
    if (args.order === 'custom') {
      if (!args.topics || args.topics.length === 0) {
        throw new McpToolError('INVALID_PARAMS', 'order:"custom" seçildiğinde `topics` listesi zorunludur.');
      }
      rawTopicIds = [];
      for (const h of args.topics) {
        const id = known.idOf(h, 'K');
        if (!id) throw new McpToolError('NOT_FOUND', `${h} konusu bulunamadı.`);
        if (!rawTopicIds.includes(id)) rawTopicIds.push(id);
      }
    } else if (args.topics && args.topics.length > 0) {
      rawTopicIds = [];
      for (const h of args.topics) {
        const id = known.idOf(h, 'K');
        if (!id) throw new McpToolError('NOT_FOUND', `${h} konusu bulunamadı.`);
        if (!rawTopicIds.includes(id)) rawTopicIds.push(id);
      }
    } else {
      rawTopicIds = [...new Set((examTopicsRes.data ?? []).map((row) => row.topic_id))];
      if (rawTopicIds.length === 0) {
        throw new McpToolError(
          'INVALID_PARAMS',
          'Sınavın kapsamı (exam_topics) boş; önce set_exam_scope ile konuları bağla veya topics parametresini ver.',
        );
      }
    }

    const [topicsRes, briefingsRes, notesRes, patternsRes, attsRes, mistakesRes] = await Promise.all([
      user
        .from('topics')
        .select('id, course_id, title, chapter, week_number, position')
        .in('id', rawTopicIds),
      user
        .from('topic_briefings')
        .select('topic_id, markdown, pre_questions')
        .in('topic_id', rawTopicIds),
      user
        .from('notes')
        .select('id, topic_id, title, body, kind, tags')
        .in('topic_id', rawTopicIds)
        .is('archived_at', null)
        .is('mas_project_id', null)
        .order('updated_at', { ascending: false })
        .limit(200),
      user
        .from('topic_patterns')
        .select('id, topic_id, title, steps, formulas, traps, position')
        .in('topic_id', rawTopicIds)
        .is('archived_at', null)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(300),
      user
        .from('attachments')
        .select('id, topic_id, title, category, file_role, content_sha256, structured_doc')
        .in('topic_id', rawTopicIds)
        .is('mas_project_id', null)
        .limit(200),
      // Strictly select ONLY `correction` ("Doğrusu") — never the raw mistake body.
      user
        .from('topic_mistakes')
        .select('topic_id, correction')
        .in('topic_id', rawTopicIds)
        .not('correction', 'is', null)
        .order('created_at', { ascending: true })
        .limit(300),
    ]);
    if (topicsRes.error) throw dbError('load topics for pack', topicsRes.error);
    if (briefingsRes.error) throw dbError('load briefings for pack', briefingsRes.error);
    if (notesRes.error) throw dbError('load notes for pack', notesRes.error);
    if (patternsRes.error) throw dbError('load patterns for pack', patternsRes.error);
    if (attsRes.error) throw dbError('load attachments for pack', attsRes.error);
    if (mistakesRes.error) throw dbError('load mistake corrections for pack', mistakesRes.error);

    const topicById = new Map((topicsRes.data ?? []).map((t) => [t.id, t]));
    const orderedTopics =
      args.order === 'custom'
        ? rawTopicIds.flatMap((id) => {
            const t = topicById.get(id);
            return t ? [t] : [];
          })
        : [...topicById.values()]
            .map((t) => ({ row: t, weekNumber: t.week_number, position: t.position, title: t.title }))
            .sort(bySyllabusOrder)
            .map((x) => x.row);

    if (orderedTopics.length === 0) {
      throw new McpToolError('NOT_FOUND', 'Sınav paketi için geçerli konu bulunamadı.');
    }

    const includes: ExamPackInclude[] = args.include ? [...new Set(args.include)] : [...EXAM_PACK_INCLUDES];
    const briefingByTopic = new Map(
      (briefingsRes.data ?? []).map((b) => [b.topic_id, { markdown: b.markdown, preQuestions: b.pre_questions }]),
    );

    const conceptNotesByTopic = new Map<string, { title: string; body: string }[]>();
    const feynmanNotesByTopic = new Map<string, { title: string; body: string }[]>();
    const formulaNotesByTopic = new Map<string, { title: string; body: string }[]>();
    for (const n of notesRes.data ?? []) {
      if (!n.topic_id || !n.body.trim()) continue;
      if (n.kind === 'concept') {
        const list = conceptNotesByTopic.get(n.topic_id) ?? [];
        list.push({ title: n.title, body: n.body });
        conceptNotesByTopic.set(n.topic_id, list);
      } else if (n.kind === 'feynman') {
        const list = feynmanNotesByTopic.get(n.topic_id) ?? [];
        list.push({ title: n.title, body: n.body });
        feynmanNotesByTopic.set(n.topic_id, list);
      } else if (
        foldTr(n.title).includes('formul') ||
        (n.tags ?? []).some((tag) => foldTr(tag).includes('formul'))
      ) {
        const list = formulaNotesByTopic.get(n.topic_id) ?? [];
        list.push({ title: n.title, body: n.body });
        formulaNotesByTopic.set(n.topic_id, list);
      }
    }

    const patternsByTopic = new Map<string, PatternRecord[]>();
    for (const p of patternsRes.data ?? []) {
      const t = topicById.get(p.topic_id);
      const list = patternsByTopic.get(p.topic_id) ?? [];
      list.push({
        id: p.id,
        handle: codeOf('O', p.id),
        topicId: p.topic_id,
        topicTitle: t?.title ?? '',
        chapter: t?.chapter ?? null,
        title: p.title,
        steps: p.steps,
        formulas: p.formulas,
        traps: p.traps,
        position: p.position,
      });
      patternsByTopic.set(p.topic_id, list);
    }

    const formulaSheetsByTopic = new Map<string, { title: string; body: string }[]>();
    for (const [tid, list] of formulaNotesByTopic) {
      formulaSheetsByTopic.set(tid, [...list]);
    }

    const textStore = new FileTextStore(service, userId);
    const formulaAtts = (attsRes.data ?? []).filter((att) => {
      if (!att.topic_id || !att.content_sha256) return false;
      const docKind =
        att.structured_doc && typeof att.structured_doc === 'object' && !Array.isArray(att.structured_doc)
          ? (att.structured_doc as { kind?: unknown }).kind
          : null;
      if (docKind === 'formula_sheet') return true;
      const folded = foldTr(att.title);
      if (folded.includes('oruntu_')) return false;
      return folded.includes('formul');
    });

    await Promise.all(
      formulaAtts.map(async (att) => {
        if (!att.topic_id || !att.content_sha256) return;
        const kept = await textStore.get(att.content_sha256);
        const body = kept.text?.body ?? kept.ocr?.body ?? '';
        if (!body.trim()) return;
        const list = formulaSheetsByTopic.get(att.topic_id) ?? [];
        list.push({ title: att.title, body });
        formulaSheetsByTopic.set(att.topic_id, list);
      }),
    );

    const correctionsByTopic = new Map<string, string[]>();
    for (const m of mistakesRes.data ?? []) {
      if (!m.correction || !m.correction.trim()) continue;
      const list = correctionsByTopic.get(m.topic_id) ?? [];
      list.push(m.correction.trim());
      correctionsByTopic.set(m.topic_id, list);
    }

    const compiled = orderedTopics.map((t) => {
      const data: ExamPackTopicData = {
        topicId: t.id,
        topicHandle: known.of('K', t.id),
        title: t.title,
        chapter: t.chapter,
        weekNumber: t.week_number,
        briefing: briefingByTopic.get(t.id) ?? null,
        conceptNotes: conceptNotesByTopic.get(t.id) ?? [],
        feynmanNotes: feynmanNotesByTopic.get(t.id) ?? [],
        patterns: patternsByTopic.get(t.id) ?? [],
        formulaSheets: formulaSheetsByTopic.get(t.id) ?? [],
        mistakeCorrections: correctionsByTopic.get(t.id) ?? [],
      };
      return compileExamPackTopic(data, includes);
    });

    const courseLabel = course.code ? `${course.code} · ${course.name}` : course.name;
    const packTitle = `${courseLabel} — ${exam.title} · Sınav Paketi`;
    const packSubtitle = [
      APP_NAME,
      args.layout === 'print' ? 'Açık kitap sınav paketi (baskı)' : 'Açık kitap sınav paketi',
      exam.exam_date,
      documentDate(new Date(), 'tr'),
    ]
      .filter(Boolean)
      .join(' · ');

    let rendered: Awaited<ReturnType<typeof renderExamPackPdf>>;
    try {
      rendered = await renderExamPackPdf({
        title: packTitle,
        subtitle: packSubtitle,
        language: 'tr',
        layout: args.layout,
        pageSize: 'A4',
        sections: compiled.map((c) => ({
          title: c.title,
          subtitle: c.subtitle,
          markdown: c.markdown,
        })),
      });
    } catch (err) {
      throw new McpToolError(
        'RENDER_FAILED',
        `Sınav paketi PDF olarak derlenemedi: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    if (rendered.bytes.byteLength > MAX_PDF_BYTES) {
      throw new McpToolError('FILE_TOO_LARGE', 'Oluşturulan sınav paketi 20 MB sınırını aşıyor.');
    }
    await ensureQuota(scope, rendered.bytes.byteLength);

    const courseSeg = cleanFileSegment((course.code ?? '').replace(/\s+/g, '') || course.name).slice(0, 24);
    const examSeg = cleanFileSegment(exam.title).slice(0, 56);
    const suffix = args.layout === 'print' ? 'Sinav_Paketi_Baski' : 'Sinav_Paketi';
    const fileName = `${[courseSeg, examSeg, suffix].filter(Boolean).join('_').slice(0, 120)}.pdf`;

    const id = crypto.randomUUID();
    const storagePath = `${userId}/${id}.pdf`;
    const sha = await sha256Hex(rendered.bytes);

    const { error: upErr } = await service.storage
      .from(LIBRARY_BUCKET)
      .upload(storagePath, rendered.bytes, { contentType: 'application/pdf', upsert: false });
    if (upErr) throw new HttpError('internal', 'Storage error during upload exam pack.', { cause: upErr });

    const { error: dbErr } = await service.from('attachments').insert({
      id,
      user_id: userId,
      course_id: exam.course_id,
      topic_id: null,
      task_id: null,
      exam_id: exam.id,
      kind: 'file',
      title: fileName.slice(0, 200),
      storage_path: storagePath,
      mime_type: 'application/pdf',
      size_bytes: rendered.bytes.byteLength,
      origin: 'mcp',
      category: 'summary',
      file_role: 'study_material',
      no_handwriting: true,
      content_sha256: sha,
      page_count: rendered.pages,
    });
    if (dbErr) {
      await service.storage.from(LIBRARY_BUCKET).remove([storagePath]);
      throw dbError('insert exam pack attachment', dbErr);
    }

    const fullMarkdown = [
      `# ${packTitle}`,
      '',
      '## İçindekiler',
      ...rendered.toc.map((entry, idx) => `${idx + 1}. ${entry.title} — s. ${entry.page}`),
      '',
      ...compiled.flatMap((c, idx) => [`# ${idx + 1}. ${c.title}`, '', c.markdown, '']),
    ].join('\n');
    await textStore.put(sha, 'text', fullMarkdown, { pages: rendered.pages });

    scope.ctx.invalidate.add('attachments');
    const fileHandle = known.of('E', id);
    const sectionsOut = compiled.map((c, idx) => ({
      topic: c.topicHandle,
      title: c.title,
      page: rendered.toc[idx]?.page ?? 1,
      included: c.included,
      missing: c.missing,
    }));

    const lines = [
      `[${fileHandle}] ${fileName} derlendi (${rendered.pages} sayfa, ${args.layout}, ${sectionsOut.length} konu).`,
      '',
      'İçindekiler:',
      ...sectionsOut.map(
        (s) =>
          `- s. ${s.page} · [${s.topic}] ${s.title}` +
          (s.missing.length > 0 ? ` (eksik: ${s.missing.join(', ')})` : ''),
      ),
    ];

    return {
      text: lines.join('\n'),
      summary: `Sınav paketi [${fileHandle}] ${fileName} (${rendered.pages} sayfa) oluşturuldu.`,
      label: `📚 ${fileName} (${rendered.pages} sayfa)`,
      structured: {
        file: fileHandle,
        fileName,
        exam: args.exam,
        layout: args.layout,
        pages: rendered.pages,
        toc: rendered.toc,
        sections: sectionsOut,
      },
    };
  },
});

export const LOOP_TOOLS: readonly ToolDef[] = [
  setCourseRubric,
  setTopicBriefing,
  getTopicBriefing,
  compileExamPack,
] as ToolDef[];
