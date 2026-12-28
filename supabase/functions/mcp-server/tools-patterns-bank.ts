// Faz 3b MCP tools (3.5 Patterns & 3.7 Past Exam Question Bank):
//   - 3.5 manage_patterns       — create / update / archive / unarchive topic patterns (O<8hex>)
//   - 3.5 list_patterns         — list patterns filtered by course, topic or chapter
//   - 3.5 export_pattern_sheet  — render formulas / steps (no formulas/examples) / both PDFs into library
//   - 3.7 tag_files             — batch-tag library files with role, course, term, examKind (K7 ItemResult[])
//   - 3.7 index_questions       — LLM-free indexing of Claude-read past exam questions into past_exam_*
//   - 3.7 list_past_questions   — query indexed past exam questions by topic, pattern or course
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { FileRoleSchema } from '../_shared/contracts/enums.contract.ts';
import type { TablesUpdate } from '../_shared/database.types.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { foldTr } from '../_shared/domain/note-links.ts';
import {
  buildPatternSheetFileName,
  type PatternRecord,
  type PatternSheetVariant,
  renderPatternSheetMarkdown,
} from '../_shared/domain/patterns.ts';
import { HttpError } from '../_shared/errors.ts';
import { FileTextStore, sha256Hex } from '../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import { documentDate } from '../assistant-chat/artifacts.ts';
import { renderPdf } from '../assistant-chat/outside/pdf.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import { codeOf, PermanentHandles, resolvePermanentId } from './permanent-handles.ts';
import type { CallScope } from './run.ts';
import { basePlan, handle, handles, requestIdField, tool, type ToolDef } from './tool-def.ts';
import { categoryForRole } from './tools-docs.ts';

const LIBRARY_BUCKET = 'attachments';
const MAX_PDF_BYTES = 20 * 1024 * 1024;

export const EXAM_KINDS = ['quiz', 'midterm', 'final', 'lab', 'lab_exam', 'makeup', 'other'] as const;
export const PAST_QUESTION_KINDS = [
  'multiple_choice',
  'open',
  'calculation',
  'proof',
  'short_answer',
  'other',
] as const;

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const normChapter = (value: string): string => foldTr(value).replace(/[^a-z0-9]/g, '');

function chapterMatches(topicChapter: string | null, query: string): boolean {
  if (!topicChapter) return false;
  const a = normChapter(topicChapter);
  const b = normChapter(query);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const numA = /^(?:ch|chapter|bolum|unite|kisim|b)?0*(\d+)$/.exec(a)?.[1];
  const numB = /^(?:ch|chapter|bolum|unite|kisim|b)?0*(\d+)$/.exec(b)?.[1];
  return Boolean(numA && numB && numA === numB);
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
// 3.5 manage_patterns
// ---------------------------------------------------------------------------
const PatternCreateItemSchema = z.object({
  topic: handle('Topic handle (K…) the pattern belongs to.'),
  title: z.string().trim().min(1).max(200).describe('Pattern name (e.g. "Euler-Cauchy denklemi").'),
  steps: z.array(z.string().trim().min(1).max(600)).min(1).max(30).describe('Ordered solution steps (no formulas required).'),
  formulas: z.array(z.string().trim().min(1).max(600)).max(30).optional().default([]).describe('Optional LaTeX formulas used in this pattern.'),
  traps: z.array(z.string().trim().min(1).max(600)).max(30).optional().default([]).describe('Common mistakes / traps to watch out for.'),
  order: z.number().int().min(0).max(1000).optional().describe('Optional display order within the topic.'),
});

const PatternUpdateItemSchema = z.object({
  pattern: handle('Existing pattern handle (O…) to update.'),
  topic: handle('Optional new topic handle (K…).').optional(),
  title: z.string().trim().min(1).max(200).optional(),
  steps: z.array(z.string().trim().min(1).max(600)).min(1).max(30).optional(),
  formulas: z.array(z.string().trim().min(1).max(600)).max(30).optional(),
  traps: z.array(z.string().trim().min(1).max(600)).max(30).optional(),
  order: z.number().int().min(0).max(1000).optional(),
});

const managePatterns = tool({
  name: 'manage_patterns',
  description:
    'Create, update, archive or unarchive problem-solving patterns (permanent handle O<8hex>) attached to study topics (K…). ' +
    'Each pattern stores ordered `steps[]`, optional `formulas[]`, and `traps[]`. Used by pattern sheets (`export_pattern_sheet`), ' +
    'tagged quiz/material questions, `record_attempt`, and `read_telemetry(view:"patterns")`. Returns per-item results (K7).',
  input: z.object({
    create: z.array(PatternCreateItemSchema).max(50).optional().describe('New patterns to create.'),
    update: z.array(PatternUpdateItemSchema).max(50).optional().describe('Existing patterns (O…) to update.'),
    archive: handles('Pattern handles (O…) to archive.', 50),
    unarchive: handles('Archived pattern handles (O…) to restore.', 50),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Örüntüleri düzenle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      `🧩 Örüntüler: +${args.create?.length ?? 0} · ~${args.update?.length ?? 0} · arşiv ${args.archive?.length ?? 0}`,
      'Örüntüler güncellendi',
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, userId, handles: known } = scope.ctx;
    const toCreate = args.create ?? [];
    const toUpdate = args.update ?? [];
    const toArchive = args.archive ?? [];
    const toUnarchive = args.unarchive ?? [];

    if (toCreate.length + toUpdate.length + toArchive.length + toUnarchive.length === 0) {
      throw new McpToolError('INVALID_PARAMS', 'En az bir işlem ver: create, update, archive veya unarchive.');
    }

    const results: ItemResult[] = [];
    const created: { pattern: string; topic: string; title: string }[] = [];
    const updated: { pattern: string; title: string }[] = [];
    const archived: string[] = [];
    const unarchived: string[] = [];
    let itemIdx = 0;

    // 1. Create
    if (toCreate.length > 0) {
      const topicIds = [...new Set(toCreate.map((c) => known.idOf(c.topic, 'K')).filter((id): id is string => id !== null))];
      const nextPos = new Map<string, number>();
      if (topicIds.length > 0) {
        const { data: existingPos, error: posErr } = await user
          .from('topic_patterns')
          .select('topic_id, position')
          .in('topic_id', topicIds);
        if (posErr) throw dbError('load pattern positions', posErr);
        for (const row of existingPos ?? []) {
          const cur = nextPos.get(row.topic_id) ?? 0;
          if (row.position + 1 > cur) nextPos.set(row.topic_id, row.position + 1);
        }
      }

      for (const item of toCreate) {
        const idx = itemIdx++;
        const topicId = known.idOf(item.topic, 'K');
        if (!topicId) {
          results.push({ index: idx, input: item.title, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
          continue;
        }
        const position = item.order ?? (nextPos.get(topicId) ?? 0);
        nextPos.set(topicId, Math.max(nextPos.get(topicId) ?? 0, position + 1));

        const { data: row, error } = await user
          .from('topic_patterns')
          .insert({
            user_id: userId,
            topic_id: topicId,
            title: item.title,
            steps: item.steps,
            formulas: item.formulas ?? [],
            traps: item.traps ?? [],
            position,
          })
          .select('id, title')
          .single();
        if (error || !row) {
          if (error?.code === '23514' || error?.code === '23503') {
            results.push({ index: idx, input: item.title, status: 'rejected', reason: error.message });
            continue;
          }
          throw dbError('insert topic pattern', error);
        }
        const patternHandle = codeOf('O', row.id);
        if (known instanceof PermanentHandles) known.rememberPermanent('O', row.id);
        created.push({ pattern: patternHandle, topic: known.of('K', topicId), title: row.title });
        results.push({ index: idx, input: item.title, status: 'applied', handle: patternHandle });
      }
    }

    // 2. Update
    for (const item of toUpdate) {
      const idx = itemIdx++;
      const patternId = resolvePermanentId(known, item.pattern, 'O');
      if (!patternId) {
        results.push({ index: idx, input: item.pattern, status: 'rejected', reason: `${item.pattern} örüntüsü bulunamadı.` });
        continue;
      }
      const patch: TablesUpdate<'topic_patterns'> = {};
      if (item.topic !== undefined) {
        const topicId = known.idOf(item.topic, 'K');
        if (!topicId) {
          results.push({ index: idx, input: item.pattern, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
          continue;
        }
        patch.topic_id = topicId;
      }
      if (item.title !== undefined) patch.title = item.title;
      if (item.steps !== undefined) patch.steps = item.steps;
      if (item.formulas !== undefined) patch.formulas = item.formulas;
      if (item.traps !== undefined) patch.traps = item.traps;
      if (item.order !== undefined) patch.position = item.order;

      if (Object.keys(patch).length === 0) {
        results.push({ index: idx, input: item.pattern, status: 'skipped', reason: 'Değişecek alan verilmedi.', handle: codeOf('O', patternId) });
        continue;
      }
      const { data: row, error } = await user
        .from('topic_patterns')
        .update(patch)
        .eq('id', patternId)
        .select('id, title')
        .maybeSingle();
      if (error) {
        if (error.code === '23514' || error.code === '23503') {
          results.push({ index: idx, input: item.pattern, status: 'rejected', reason: error.message });
          continue;
        }
        throw dbError('update topic pattern', error);
      }
      if (!row) {
        results.push({ index: idx, input: item.pattern, status: 'rejected', reason: 'Örüntü bulunamadı.' });
        continue;
      }
      const patternHandle = codeOf('O', row.id);
      updated.push({ pattern: patternHandle, title: row.title });
      results.push({ index: idx, input: item.pattern, status: 'applied', handle: patternHandle });
    }

    // 3. Archive
    for (const raw of toArchive) {
      const idx = itemIdx++;
      const patternId = resolvePermanentId(known, raw, 'O');
      if (!patternId) {
        results.push({ index: idx, input: raw, status: 'rejected', reason: `${raw} örüntüsü bulunamadı.` });
        continue;
      }
      const { data: row, error } = await user
        .from('topic_patterns')
        .update({ archived_at: new Date().toISOString() })
        .eq('id', patternId)
        .is('archived_at', null)
        .select('id')
        .maybeSingle();
      if (error) throw dbError('archive topic pattern', error);
      const patternHandle = codeOf('O', patternId);
      if (!row) {
        results.push({ index: idx, input: raw, status: 'skipped', reason: 'Zaten arşivlenmiş.', handle: patternHandle });
      } else {
        archived.push(patternHandle);
        results.push({ index: idx, input: raw, status: 'applied', handle: patternHandle });
      }
    }

    // 4. Unarchive
    for (const raw of toUnarchive) {
      const idx = itemIdx++;
      const patternId = resolvePermanentId(known, raw, 'O');
      if (!patternId) {
        results.push({ index: idx, input: raw, status: 'rejected', reason: `${raw} örüntüsü bulunamadı.` });
        continue;
      }
      const { data: row, error } = await user
        .from('topic_patterns')
        .update({ archived_at: null })
        .eq('id', patternId)
        .not('archived_at', 'is', null)
        .select('id')
        .maybeSingle();
      if (error) throw dbError('unarchive topic pattern', error);
      const patternHandle = codeOf('O', patternId);
      if (!row) {
        results.push({ index: idx, input: raw, status: 'skipped', reason: 'Zaten etkin.', handle: patternHandle });
      } else {
        unarchived.push(patternHandle);
        results.push({ index: idx, input: raw, status: 'applied', handle: patternHandle });
      }
    }

    const lines = [
      `Örüntü işlemleri: ${created.length} eklendi, ${updated.length} güncellendi, ${archived.length} arşivlendi${
        unarchived.length > 0 ? `, ${unarchived.length} geri alındı` : ''
      }.`,
      formatItemResults(results),
    ].filter(Boolean);

    return {
      text: lines.join('\n'),
      summary: lines[0]!,
      structured: { created, updated, archived, unarchived, results },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.5 list_patterns
// ---------------------------------------------------------------------------
const listPatterns = tool({
  name: 'list_patterns',
  description:
    'List problem-solving patterns (O<8hex>) filtered by course (D…), topic (K…), and/or chapter string. ' +
    'Returns each pattern\'s ordered steps, formulas, traps, topic handle and order.',
  input: z.object({
    course: handle('Optional course handle (D…) filter.').optional(),
    topic: handle('Optional topic handle (K…) filter.').optional(),
    chapter: z.string().trim().min(1).max(80).optional().describe('Optional chapter filter (e.g. "Ch6", "Chapter 6").'),
    includeArchived: z.boolean().default(false).describe('Include archived patterns (default false).'),
  }),
  annotations: { title: 'Örüntüleri listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Örüntüler listelendi'),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    const courseId = args.course ? known.idOf(args.course, 'D') : null;
    const topicId = args.topic ? known.idOf(args.topic, 'K') : null;
    if (args.course && !courseId) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);
    if (args.topic && !topicId) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);

    let topicQuery = user
      .from('topics')
      .select('id, course_id, title, chapter, week_number, position')
      .order('week_number', { ascending: true, nullsFirst: false })
      .order('position', { ascending: true });
    if (topicId) topicQuery = topicQuery.eq('id', topicId);
    else if (courseId) topicQuery = topicQuery.eq('course_id', courseId);

    const { data: topicRows, error: topicErr } = await topicQuery;
    if (topicErr) throw dbError('load topics for patterns', topicErr);

    const matchingTopics = (topicRows ?? []).filter((t) =>
      args.chapter ? chapterMatches(t.chapter, args.chapter) : true,
    );
    if (matchingTopics.length === 0) {
      return { text: 'Filtrelere uyan örüntü bulunamadı.', structured: { patterns: [] } };
    }

    const topicMap = new Map(matchingTopics.map((t, index) => [t.id, { row: t, sortIdx: index }]));
    let patQuery = user
      .from('topic_patterns')
      .select('id, topic_id, title, steps, formulas, traps, position, archived_at')
      .in('topic_id', matchingTopics.map((t) => t.id))
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });
    if (!args.includeArchived) patQuery = patQuery.is('archived_at', null);

    const { data: patRows, error: patErr } = await patQuery;
    if (patErr) throw dbError('list topic patterns', patErr);
    const rows = [...(patRows ?? [])].sort((a, b) => {
      const ta = topicMap.get(a.topic_id)?.sortIdx ?? 0;
      const tb = topicMap.get(b.topic_id)?.sortIdx ?? 0;
      return ta - tb || a.position - b.position;
    });
    if (rows.length === 0) {
      return { text: 'Bu kapsamda kayıtlı örüntü yok.', structured: { patterns: [] } };
    }

    const structuredPatterns = rows.map((row) => {
      const pHandle = codeOf('O', row.id);
      if (known instanceof PermanentHandles) known.rememberPermanent('O', row.id);
      const t = topicMap.get(row.topic_id)?.row;
      return {
        pattern: pHandle,
        topic: known.of('K', row.topic_id),
        topicTitle: t?.title ?? '',
        chapter: t?.chapter ?? null,
        title: row.title,
        steps: row.steps,
        formulas: row.formulas,
        traps: row.traps,
        order: row.position,
        archived: row.archived_at !== null,
      };
    });

    const lines = [
      `${structuredPatterns.length} örüntü:`,
      ...structuredPatterns.map((p) => {
        const chap = p.chapter ? ` (${p.chapter})` : '';
        const meta = `${p.steps.length} adım` +
          (p.formulas.length > 0 ? ` · ${p.formulas.length} formül` : '') +
          (p.traps.length > 0 ? ` · ${p.traps.length} tuzak` : '') +
          (p.archived ? ' · arşiv' : '');
        return `- [${p.pattern}] **${p.title}** · [${p.topic}] ${p.topicTitle}${chap} (${meta})`;
      }),
    ];
    return { text: lines.join('\n'), structured: { patterns: structuredPatterns } };
  },
});

// ---------------------------------------------------------------------------
// 3.5 export_pattern_sheet
// ---------------------------------------------------------------------------
const exportPatternSheet = tool({
  name: 'export_pattern_sheet',
  description:
    'Compile a course\'s (or chapter\'s / selected topics\') problem-solving patterns into printable A4 PDF(s) saved in the ' +
    'student\'s library (role: study_material, category: summary → synced to Notlar/<COURSE>/Notlar/). ' +
    'Supports `variant: "formulas"` (`<COURSE>_<CHAPTER>_Oruntu_Formullu.pdf`), `variant: "steps"` ' +
    '(`<COURSE>_<CHAPTER>_Oruntu_Adimlar.pdf` — strictly situation → step sequence with NO formulas and NO worked examples), ' +
    'or `"both"` (generates both PDFs).',
  input: z.object({
    course: handle('Course handle (D…) whose patterns are compiled.'),
    topics: handles('Optional topic handles (K…) within the course to narrow scope.', 40),
    chapter: z.string().trim().min(1).max(80).optional().describe('Optional chapter label/filter (e.g. "Ch6").'),
    variant: z.enum(['formulas', 'steps', 'both']).describe('"formulas" | "steps" (no formulas/examples) | "both".'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Örüntü kâğıdı üret', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      `📑 Örüntü kâğıdı (${args.variant})`,
      `Örüntü kâğıdı üretildi (${args.variant})`,
      args.chapter ?? '',
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const courseId = known.idOf(args.course, 'D');
    if (!courseId) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    const { data: course, error: courseErr } = await user
      .from('courses')
      .select('id, code, name')
      .eq('id', courseId)
      .maybeSingle();
    if (courseErr) throw dbError('load course for pattern sheet', courseErr);
    if (!course) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    const requestedTopicIds = (args.topics ?? []).map((h) => {
      const id = known.idOf(h, 'K');
      if (!id) throw new McpToolError('NOT_FOUND', `${h} konusu bulunamadı.`);
      return id;
    });

    let topicQuery = user
      .from('topics')
      .select('id, course_id, title, chapter, week_number, position')
      .eq('course_id', courseId)
      .order('week_number', { ascending: true, nullsFirst: false })
      .order('position', { ascending: true });
    if (requestedTopicIds.length > 0) {
      topicQuery = topicQuery.in('id', requestedTopicIds);
    }

    const { data: topicRows, error: topicErr } = await topicQuery;
    if (topicErr) throw dbError('load topics for pattern sheet', topicErr);

    const topics = (topicRows ?? []).filter((t) =>
      requestedTopicIds.length > 0 || !args.chapter ? true : chapterMatches(t.chapter, args.chapter),
    );
    if (topics.length === 0) {
      throw new McpToolError('NOT_FOUND', 'Bu ders/bölüm kapsamına uyan konu bulunamadı.');
    }

    const topicOrder = new Map(topics.map((t, idx) => [t.id, { row: t, idx }]));
    const { data: patRows, error: patErr } = await user
      .from('topic_patterns')
      .select('id, topic_id, title, steps, formulas, traps, position')
      .in('topic_id', topics.map((t) => t.id))
      .is('archived_at', null)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });
    if (patErr) throw dbError('load patterns for sheet', patErr);

    const orderedPatterns = [...(patRows ?? [])].sort((a, b) => {
      const ta = topicOrder.get(a.topic_id)?.idx ?? 0;
      const tb = topicOrder.get(b.topic_id)?.idx ?? 0;
      return ta - tb || a.position - b.position;
    });
    if (orderedPatterns.length === 0) {
      throw new McpToolError('NOT_FOUND', 'Seçilen kapsamda etkin örüntü bulunamadı; önce manage_patterns ile örüntü ekle.');
    }

    const sheetEntries: PatternRecord[] = orderedPatterns.map((p) => {
      const t = topicOrder.get(p.topic_id)?.row;
      return {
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
      };
    });

    const resolvedChapter =
      args.chapter ??
      (topics.every((t) => t.chapter && t.chapter === topics[0]!.chapter) ? topics[0]!.chapter : null);
    const singleTopicId = topics.length === 1 ? topics[0]!.id : null;
    const singleTopicTitle = topics.length === 1 ? topics[0]!.title : null;
    const variants: PatternSheetVariant[] = args.variant === 'both' ? ['formulas', 'steps'] : [args.variant];
    const courseLabel = course.code ? `${course.code} · ${course.name}` : course.name;
    const scopeLabel = resolvedChapter ?? singleTopicTitle ?? course.name;

    // Render all requested PDFs BEFORE uploading or inserting anything.
    const prepared: {
      variant: PatternSheetVariant;
      fileName: string;
      markdown: string;
      bytes: Uint8Array;
      pages: number;
    }[] = [];

    for (const variant of variants) {
      const baseName = buildPatternSheetFileName({
        courseCode: course.code,
        courseName: course.name,
        chapter: resolvedChapter,
        topicTitle: singleTopicTitle,
        variant,
      });
      const fileName = `${baseName}.pdf`;
      const docTitle =
        variant === 'formulas'
          ? `${courseLabel} — ${scopeLabel} · Örüntü Kâğıdı (Formüllü)`
          : `${courseLabel} — ${scopeLabel} · Örüntü Kâğıdı (Adımlar)`;
      const markdown = renderPatternSheetMarkdown(sheetEntries, variant, {
        courseLabel,
        scopeLabel,
      });
      const subtitle = [
        APP_NAME,
        variant === 'formulas' ? 'Örüntü kâğıdı (formüllü)' : 'Örüntü kâğıdı (adımlar)',
        scopeLabel,
        documentDate(new Date(), 'tr'),
      ]
        .filter(Boolean)
        .join(' · ');

      let bytes: Uint8Array;
      let pages: number;
      try {
        bytes = await renderPdf({
          title: docTitle,
          subtitle,
          markdown,
          language: 'tr',
          layout: 'standard',
          pageSize: 'A4',
        });
        const loaded = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
        pages = loaded.getPageCount();
      } catch (err) {
        throw new McpToolError(
          'RENDER_FAILED',
          `Örüntü kâğıdı PDF olarak derlenemedi: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        );
      }
      if (bytes.byteLength > MAX_PDF_BYTES) {
        throw new McpToolError('FILE_TOO_LARGE', `${fileName} 20 MB sınırını aşıyor.`);
      }
      prepared.push({ variant, fileName, markdown, bytes, pages });
    }

    const totalBytes = prepared.reduce((sum, item) => sum + item.bytes.byteLength, 0);
    await ensureQuota(scope, totalBytes);

    const textStore = new FileTextStore(service, userId);
    const createdFiles: string[] = [];
    const details: {
      file: string;
      fileName: string;
      variant: PatternSheetVariant;
      pages: number;
      sizeBytes: number;
      patternCount: number;
    }[] = [];
    const uploadedPaths: string[] = [];
    const insertedIds: string[] = [];

    try {
      for (const item of prepared) {
        const id = crypto.randomUUID();
        const path = `${userId}/${id}.pdf`;
        const sha = await sha256Hex(item.bytes);

        const { error: upErr } = await service.storage
          .from(LIBRARY_BUCKET)
          .upload(path, item.bytes, { contentType: 'application/pdf', upsert: false });
        if (upErr) throw new HttpError('internal', 'Storage error during upload pattern sheet.', { cause: upErr });
        uploadedPaths.push(path);

        const { error: dbErr } = await service.from('attachments').insert({
          id,
          user_id: userId,
          course_id: courseId,
          topic_id: singleTopicId,
          task_id: null,
          exam_id: null,
          kind: 'file',
          title: item.fileName.slice(0, 200),
          storage_path: path,
          mime_type: 'application/pdf',
          size_bytes: item.bytes.byteLength,
          origin: 'mcp',
          category: 'summary',
          file_role: 'study_material',
          no_handwriting: true,
          content_sha256: sha,
          page_count: item.pages,
        });
        if (dbErr) throw dbError('insert pattern sheet attachment', dbErr);
        insertedIds.push(id);

        await textStore.put(sha, 'text', item.markdown, { pages: item.pages });
        const fileHandle = known.of('E', id);
        createdFiles.push(fileHandle);
        details.push({
          file: fileHandle,
          fileName: item.fileName,
          variant: item.variant,
          pages: item.pages,
          sizeBytes: item.bytes.byteLength,
          patternCount: sheetEntries.length,
        });
      }
    } catch (err) {
      if (insertedIds.length > 0) {
        await service.from('attachments').delete().in('id', insertedIds).eq('user_id', userId);
      }
      if (uploadedPaths.length > 0) {
        await service.storage.from(LIBRARY_BUCKET).remove(uploadedPaths);
      }
      throw err;
    }

    scope.ctx.invalidate.add('attachments');
    const lines = [
      `Örüntü kâğıdı oluşturuldu (${sheetEntries.length} örüntü):`,
      ...details.map((d) => `- [${d.file}] ${d.fileName} (${d.variant === 'formulas' ? 'formüllü' : 'adımlar'}, ${d.pages} sayfa)`),
    ];

    return {
      text: lines.join('\n'),
      summary: `Örüntü kâğıdı üretildi: ${details.map((d) => `[${d.file}] ${d.fileName}`).join(', ')}`,
      label: `📑 ${details.map((d) => d.fileName).join(' · ')}`,
      structured: { files: createdFiles, details },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.7 tag_files
// ---------------------------------------------------------------------------
const TagFileItemSchema = z.object({
  file: handle('Library file handle (E…) to tag.'),
  role: FileRoleSchema.describe('Semantic file role: lecture | recitation | past_exam | answer_key | homework | study_material | student_work | other.'),
  course: handle('Optional course handle (D…) to attach the file to.').optional(),
  term: z.string().trim().min(1).max(60).optional().describe('Optional academic term label (e.g. "2024-Fall", "2025-Bahar").'),
  examKind: z.enum(EXAM_KINDS).optional().describe('Optional exam kind when role is past_exam / answer_key.'),
});

const tagFiles = tool({
  name: 'tag_files',
  description:
    'Batch-tag library files (E…) with semantic role (`past_exam`, `answer_key`, `lecture`, `recitation`, `homework`, ' +
    '`study_material`, `student_work`, `other`), optional course (D…), term (e.g. "2024-Fall") and examKind. ' +
    'Updates `attachments.category` to stay aligned with `role`. Returns per-item K7 results.',
  input: z.object({
    files: z.array(TagFileItemSchema).min(1).max(50).describe('Files to tag.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Dosyaları etiketle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`🏷️ Dosya etiketleme (${args.files.length} dosya)`, `${args.files.length} dosya etiketlendi`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const results: ItemResult[] = [];
    const tagged: { file: string; role: string; course?: string; term?: string; examKind?: string }[] = [];

    for (let i = 0; i < args.files.length; i++) {
      const item = args.files[i]!;
      const fileId = known.idOf(item.file, 'E');
      if (!fileId) {
        results.push({ index: i, input: item.file, status: 'rejected', reason: `${item.file} dosyası bulunamadı.` });
        continue;
      }
      const { data: existing, error: loadErr } = await user
        .from('attachments')
        .select('id, title, topic_id, course_id')
        .eq('id', fileId)
        .is('mas_project_id', null)
        .maybeSingle();
      if (loadErr) throw dbError('load attachment for tagging', loadErr);
      if (!existing) {
        results.push({ index: i, input: item.file, status: 'rejected', reason: `${item.file} kütüphanede bulunamadı.` });
        continue;
      }

      let targetCourseId: string | null = null;
      if (item.course) {
        targetCourseId = known.idOf(item.course, 'D');
        if (!targetCourseId) {
          results.push({ index: i, input: item.file, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
          continue;
        }
        if (existing.topic_id && existing.course_id && existing.course_id !== targetCourseId) {
          results.push({
            index: i,
            input: item.file,
            status: 'rejected',
            reason: 'Dosya başka bir dersin konusuna bağlı; önce konusunu değiştir veya aynı dersi ver.',
          });
          continue;
        }
      }

      const patch: TablesUpdate<'attachments'> = {
        file_role: item.role,
        category: categoryForRole(item.role),
        ...(targetCourseId && !existing.topic_id ? { course_id: targetCourseId } : {}),
        ...(item.term !== undefined ? { term: item.term } : {}),
        ...(item.examKind !== undefined ? { exam_kind: item.examKind } : {}),
      };

      const { error: updErr } = await service
        .from('attachments')
        .update(patch)
        .eq('id', fileId)
        .eq('user_id', userId)
        .is('mas_project_id', null);
      if (updErr) {
        if (updErr.code === '23514' || updErr.code === 'P0001') {
          results.push({ index: i, input: item.file, status: 'rejected', reason: updErr.message });
          continue;
        }
        throw dbError('tag attachment', updErr);
      }

      const fileHandle = known.of('E', fileId);
      tagged.push({
        file: fileHandle,
        role: item.role,
        ...(targetCourseId ? { course: known.of('D', targetCourseId) } : {}),
        ...(item.term !== undefined ? { term: item.term } : {}),
        ...(item.examKind !== undefined ? { examKind: item.examKind } : {}),
      });
      results.push({ index: i, input: item.file, status: 'applied', handle: fileHandle });
    }

    scope.ctx.invalidate.add('attachments');
    const lines = [`${tagged.length}/${args.files.length} dosya etiketlendi.`, formatItemResults(results)].filter(Boolean);
    return {
      text: lines.join('\n'),
      summary: lines[0]!,
      structured: { tagged, results },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.7 index_questions
// ---------------------------------------------------------------------------
const IndexQuestionItemSchema = z.object({
  number: z.string().trim().min(1).max(12).describe('Question number on the exam paper (e.g. "1", "2b", "Q3").'),
  topic: handle('Topic handle (K…) this question belongs to.'),
  pattern: handle('Optional pattern handle (O…) matching this question.').optional(),
  points: z.number().min(0).max(1000).optional().describe('Optional point weight.'),
  kind: z.enum(PAST_QUESTION_KINDS).optional().default('other').describe('Question kind: multiple_choice | open | calculation | proof | short_answer | other.'),
  summary: z.string().trim().min(1).max(600).describe('Short summary of what the question asks (1–2 lines).'),
  body: z.string().trim().min(1).max(8000).optional().describe('Optional full question text (defaults to summary when omitted).'),
  page: z.number().int().min(1).max(999).optional().describe('Optional 1-based page number in the PDF.'),
  concepts: z.array(z.string().trim().min(1).max(80)).max(8).optional().default([]).describe('Optional concept tags (max 8).'),
});

const indexQuestions = tool({
  name: 'index_questions',
  description:
    `Index past-exam questions directly into ${APP_NAME}'s \`past_exam_papers\` and \`past_exam_questions\` tables WITHOUT any LLM call ` +
    '(Claude reads the exam PDF via `read_file` and submits structured question entries here). Each question links to a topic (K…) ' +
    'and optionally a pattern (O…), returning permanent `Q<8hex>` handles and per-item K7 results.',
  input: z.object({
    file: handle('Library attachment handle (E…) of the past exam paper.'),
    label: z.string().trim().min(1).max(120).optional().describe('Optional display label (e.g. "2024 Güz Vize 1").'),
    term: z.string().trim().min(1).max(60).optional().describe('Optional term label (e.g. "2024-Fall").'),
    examKind: z.enum(EXAM_KINDS).optional().describe('Optional exam kind: quiz | midterm | final | lab | lab_exam | makeup | other.'),
    examYear: z.number().int().min(1990).max(2100).optional().describe('Optional 4-digit exam year.'),
    replace: z.boolean().default(true).describe('true (default): replace any previously indexed questions on this file; false: append.'),
    questions: z.array(IndexQuestionItemSchema).min(1).max(80).describe('Questions extracted from the paper (max 80).'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Geçmiş sınav sorularını dizinle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      `🗂️ Soru bankası dizinleme: ${args.file} (${args.questions.length} soru)`,
      `${args.file} soruları dizinlendi (${args.questions.length} soru)`,
      args.label ?? '',
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const fileId = known.idOf(args.file, 'E');
    if (!fileId) throw new McpToolError('NOT_FOUND', `${args.file} dosyası bulunamadı.`);

    const { data: att, error: attErr } = await user
      .from('attachments')
      .select('id, title, term, exam_kind')
      .eq('id', fileId)
      .is('mas_project_id', null)
      .maybeSingle();
    if (attErr) throw dbError('load attachment for index_questions', attErr);
    if (!att) throw new McpToolError('NOT_FOUND', `${args.file} kütüphanede bulunamadı.`);

    const resolvedTerm = args.term ?? att.term ?? null;
    const resolvedExamKind = args.examKind ?? att.exam_kind ?? null;
    const resolvedLabel = (args.label ?? att.title).slice(0, 120);
    const now = new Date().toISOString();

    // Upsert parent paper row first (LLM-free: method = null, status = 'done'; server-side write after RLS check).
    const { error: paperErr } = await service
      .from('past_exam_papers')
      .upsert(
        {
          attachment_id: fileId,
          user_id: userId,
          label: resolvedLabel,
          exam_kind: resolvedExamKind,
          exam_year: args.examYear ?? null,
          term: resolvedTerm,
          status: 'done',
          method: null,
          question_count: 0,
          analyzed_at: now,
        },
        { onConflict: 'attachment_id' },
      );
    if (paperErr) throw dbError('upsert past_exam_papers', paperErr);

    let startPosition = 0;
    if (args.replace) {
      const { error: delErr } = await service
        .from('past_exam_questions')
        .delete()
        .eq('attachment_id', fileId)
        .eq('user_id', userId);
      if (delErr) throw dbError('clear previous past_exam_questions', delErr);
    } else {
      const { data: existingQs, error: posErr } = await user
        .from('past_exam_questions')
        .select('position')
        .eq('attachment_id', fileId)
        .order('position', { ascending: false })
        .limit(1);
      if (posErr) throw dbError('read max past_exam_question position', posErr);
      startPosition = existingQs && existingQs.length > 0 ? existingQs[0]!.position + 1 : 0;
    }

    const results: ItemResult[] = [];
    const indexed: {
      question: string;
      number: string;
      topic: string;
      pattern?: string;
      points?: number;
      summary: string;
    }[] = [];

    for (let i = 0; i < args.questions.length; i++) {
      const q = args.questions[i]!;
      const topicId = known.idOf(q.topic, 'K');
      if (!topicId) {
        results.push({ index: i, input: `Soru ${q.number}`, status: 'rejected', reason: `${q.topic} konusu bulunamadı.` });
        continue;
      }
      let patternId: string | null = null;
      if (q.pattern) {
        patternId = resolvePermanentId(known, q.pattern, 'O');
        if (!patternId) {
          results.push({ index: i, input: `Soru ${q.number}`, status: 'rejected', reason: `${q.pattern} örüntüsü bulunamadı.` });
          continue;
        }
      }

      const position = startPosition + indexed.length;
      if (position > 199) {
        results.push({ index: i, input: `Soru ${q.number}`, status: 'rejected', reason: 'Sınav kâğıdı konum sınırı aşıldı.' });
        continue;
      }

      const body = (q.body?.trim() || q.summary.trim()).slice(0, 8000);
      const { data: row, error: insErr } = await service
        .from('past_exam_questions')
        .insert({
          user_id: userId,
          attachment_id: fileId,
          position,
          number: q.number,
          body,
          summary: q.summary,
          points: q.points ?? null,
          kind: q.kind ?? 'other',
          topic_id: topicId,
          pattern_id: patternId,
          concepts: q.concepts ?? [],
          page: q.page ?? null,
        })
        .select('id')
        .single();
      if (insErr || !row) {
        if (insErr?.code === '23514' || insErr?.code === '23503') {
          results.push({ index: i, input: `Soru ${q.number}`, status: 'rejected', reason: insErr.message });
          continue;
        }
        throw dbError('insert past_exam_question', insErr);
      }

      const qHandle = known.of('Q', row.id);
      const pHandle = patternId ? codeOf('O', patternId) : undefined;
      indexed.push({
        question: qHandle,
        number: q.number,
        topic: known.of('K', topicId),
        ...(pHandle ? { pattern: pHandle } : {}),
        ...(q.points !== undefined ? { points: q.points } : {}),
        summary: q.summary,
      });
      results.push({ index: i, input: `Soru ${q.number}`, status: 'applied', handle: qHandle });
    }

    const { count: totalCount } = await service
      .from('past_exam_questions')
      .select('id', { count: 'exact', head: true })
      .eq('attachment_id', fileId)
      .eq('user_id', userId);

    await service
      .from('past_exam_papers')
      .update({ question_count: totalCount ?? indexed.length, analyzed_at: now })
      .eq('attachment_id', fileId)
      .eq('user_id', userId);

    const lines = [
      `[${args.file}] "${resolvedLabel}" için ${indexed.length}/${args.questions.length} soru dizinlendi (toplam ${totalCount ?? indexed.length} soru).`,
      formatItemResults(results),
    ].filter(Boolean);

    return {
      text: lines.join('\n'),
      summary: `[${args.file}] için ${indexed.length} geçmiş sınav sorusu dizinlendi.`,
      structured: {
        file: args.file,
        label: resolvedLabel,
        ...(resolvedTerm ? { term: resolvedTerm } : {}),
        ...(resolvedExamKind ? { examKind: resolvedExamKind } : {}),
        questions: indexed,
        results,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 3.7 list_past_questions
// ---------------------------------------------------------------------------
const listPastQuestions = tool({
  name: 'list_past_questions',
  description:
    'Query indexed past-exam questions (Q<8hex>) filtered by topic (K…), pattern (O…), and/or course (D…). ' +
    'Returns question number, summary, body, points, kind, source paper/file handle (E…), term, examKind, topic and pattern.',
  input: z.object({
    topic: handle('Optional topic handle (K…) filter.').optional(),
    pattern: handle('Optional pattern handle (O…) filter.').optional(),
    course: handle('Optional course handle (D…) filter.').optional(),
    limit: z.number().int().min(1).max(200).default(50).describe('Maximum questions to return (default 50, max 200).'),
  }),
  annotations: { title: 'Geçmiş sınav sorularını listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Geçmiş sınav soruları listelendi'),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    const topicId = args.topic ? known.idOf(args.topic, 'K') : null;
    const patternId = args.pattern ? resolvePermanentId(known, args.pattern, 'O') : null;
    const courseId = args.course ? known.idOf(args.course, 'D') : null;
    if (args.topic && !topicId) throw new McpToolError('NOT_FOUND', `${args.topic} konusu bulunamadı.`);
    if (args.pattern && !patternId) throw new McpToolError('NOT_FOUND', `${args.pattern} örüntüsü bulunamadı.`);
    if (args.course && !courseId) throw new McpToolError('NOT_FOUND', `${args.course} dersi bulunamadı.`);

    let attachmentIdsForCourse: string[] | null = null;
    if (courseId) {
      const { data: atts, error: attErr } = await user
        .from('attachments')
        .select('id')
        .eq('course_id', courseId)
        .is('mas_project_id', null);
      if (attErr) throw dbError('load course attachments for past questions', attErr);
      attachmentIdsForCourse = (atts ?? []).map((a) => a.id);
      if (attachmentIdsForCourse.length === 0) {
        return { text: 'Bu ders için dizinlenmiş geçmiş sınav sorusu yok.', structured: { questions: [] } };
      }
    }

    let query = user
      .from('past_exam_questions')
      .select(
        'id, attachment_id, position, number, body, summary, points, kind, topic_id, pattern_id, page, concepts, paper:past_exam_papers!past_exam_questions_paper_fk(label, exam_kind, exam_year, term, attachment:attachments!past_exam_papers_attachment_fk(title, course_id, term, exam_kind))',
      )
      .order('created_at', { ascending: false })
      .order('position', { ascending: true })
      .limit(args.limit);

    if (topicId) query = query.eq('topic_id', topicId);
    if (patternId) query = query.eq('pattern_id', patternId);
    if (attachmentIdsForCourse) query = query.in('attachment_id', attachmentIdsForCourse);

    const { data: rows, error } = await query;
    if (error) throw dbError('list past exam questions', error);
    const items = rows ?? [];
    if (items.length === 0) {
      return { text: 'Filtrelere uyan geçmiş sınav sorusu bulunamadı.', structured: { questions: [] } };
    }

    const patternIds = [...new Set(items.map((r) => r.pattern_id).filter((id): id is string => id !== null))];
    const patternTitles = new Map<string, string>();
    if (patternIds.length > 0) {
      const { data: pats } = await user.from('topic_patterns').select('id, title').in('id', patternIds);
      for (const p of pats ?? []) patternTitles.set(p.id, p.title);
    }

    const structuredQuestions = items.map((row) => {
      const qHandle = known.of('Q', row.id);
      const fileHandle = known.of('E', row.attachment_id);
      const topicHandle = row.topic_id ? known.of('K', row.topic_id) : null;
      const patHandle = row.pattern_id ? codeOf('O', row.pattern_id) : null;
      if (row.pattern_id && known instanceof PermanentHandles) known.rememberPermanent('O', row.pattern_id);
      const paper = row.paper;
      const att = paper?.attachment;
      const paperLabel = paper?.label ?? att?.title ?? 'Sınav';
      const term = paper?.term ?? att?.term ?? null;
      const examKind = paper?.exam_kind ?? att?.exam_kind ?? null;
      const summary = row.summary ?? (row.body.length > 220 ? `${row.body.slice(0, 219)}…` : row.body);
      return {
        question: qHandle,
        file: fileHandle,
        paper: paperLabel,
        ...(term ? { term } : {}),
        ...(examKind ? { examKind } : {}),
        ...(paper?.exam_year ? { examYear: paper.exam_year } : {}),
        number: row.number,
        summary,
        body: row.body,
        points: row.points === null ? null : Number(row.points),
        kind: row.kind,
        ...(row.page !== null ? { page: row.page } : {}),
        ...(topicHandle ? { topic: topicHandle } : {}),
        ...(patHandle ? { pattern: patHandle, patternTitle: patternTitles.get(row.pattern_id!) ?? null } : {}),
      };
    });

    const lines = [
      `${structuredQuestions.length} geçmiş sınav sorusu:`,
      ...structuredQuestions.map((q) => {
        const meta = [
          q.paper,
          `Soru ${q.number}`,
          q.points !== null ? `${q.points}p` : null,
          q.term ?? null,
          q.topic ? `[${q.topic}]` : null,
          q.pattern ? `[${q.pattern}]${q.patternTitle ? ` ${q.patternTitle}` : ''}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return `- [${q.question}] (${meta}) — ${q.summary}`;
      }),
    ];

    return { text: lines.join('\n'), structured: { questions: structuredQuestions } };
  },
});

export const PATTERNS_BANK_TOOLS: readonly ToolDef[] = [
  managePatterns,
  listPatterns,
  exportPatternSheet,
  tagFiles,
  indexQuestions,
  listPastQuestions,
] as ToolDef[];
