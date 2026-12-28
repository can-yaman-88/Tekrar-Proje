// Faz 1b study tools for outside AIs:
//   - 1.2 manage_exams: create / update / delete exams with metadata, scope & shiftPrepWork
//   - 1.3 daily_note: read / create / edit daily notes for any date (past, today, future) + planCheck
//   - 2.10 manage_topics: create / update / merge / markNotCovered / delete with atomic undo_batches
//   - 2.10 manage_courses: archive / restore courses with atomic undo_batches
import { z } from 'zod';
import {
  type BatchProposal,
  type CheckinProposal,
  EMPTY_CHECKIN_PROPOSAL,
  type ProposalExamChange,
} from '../_shared/contracts/assistant.contract.ts';
import {
  type CheckinChange,
  ExamFormatSchema,
  ExamPointTableEntrySchema,
} from '../_shared/contracts/daily-checkin.contract.ts';
import { ExamKindSchema, type IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { APP, APP_NAME } from '../_shared/domain/app-name.ts';
import { foldTr } from '../_shared/domain/note-links.ts';
import { ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';
import {
  checkDailyNotePlan,
  composeDailyNoteWithTemplate,
  type DailyNoteTaskSnapshot,
  dailyNoteBody,
  extractDailyNoteTaskRefs,
  setMarkdownSection,
} from '../_shared/domain/daily-note.ts';
import { addDays, diffInDays } from '../_shared/domain/dates.ts';
import { HttpError } from '../_shared/errors.ts';
import { triggerCalendarSyncInBackground } from '../google-calendar-sync/sync.ts';
import { executeTaskChanges } from '../assistant-chat/tools/task-changes.ts';
import { formatTaskDiff, type TaskDiff } from '../assistant-chat/tools/task-diff.ts';
import type { CandidateTask } from '../daily-checkin/planner.ts';
import { isValidIsoDate, resolveDateChoice } from './dates.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import type { ThreadHandles } from '../assistant-chat/handles.ts';
import { createDbCodeResolver, PermanentHandles } from './permanent-handles.ts';
import type { CallOutcome, CallScope } from './run.ts';
import { basePlan, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

// ---------------------------------------------------------------------------
// 1.2 Pure helpers (exported for unit tests)
// ---------------------------------------------------------------------------

/**
 * Canonical dedup key for an exam: (courseId, examDate, title trimmed, its inner
 * spaces collapsed, lower case with Turkish letters folded — "MIDTERM 2",
 * "Midterm 2" and "VİZE 2" / "Vize 2" each meet).
 */
export function normalizeExamKey(courseId: string, examDate: IsoDate, title: string): string {
  return `${courseId}|${examDate}|${foldTr(title.trim().replace(/\s+/g, ' '))}`;
}

export interface ExamIdentity {
  id: string;
  courseId: string;
  examDate: IsoDate;
  title: string;
}

/** Finds an existing exam colliding on (courseId, examDate, lower(trim(title))). */
export function findDuplicateExam(
  existing: readonly ExamIdentity[],
  candidate: { courseId: string; examDate: IsoDate; title: string; excludeExamId?: string },
): ExamIdentity | null {
  const targetKey = normalizeExamKey(candidate.courseId, candidate.examDate, candidate.title);
  for (const row of existing) {
    if (candidate.excludeExamId && row.id === candidate.excludeExamId) continue;
    if (normalizeExamKey(row.courseId, row.examDate, row.title) === targetKey) return row;
  }
  return null;
}

export interface PlanExamPrepShiftInput {
  examId: string;
  examTitle: string;
  examTopicIds: readonly string[];
  newDate: IsoDate;
  today: IsoDate;
  tasks: readonly Pick<
    CandidateTask,
    'id' | 'topicId' | 'title' | 'type' | 'status' | 'dueDate' | 'source' | 'originExamId' | 'pinned'
  >[];
  shiftPrepWork: boolean;
  noNewTopicBeforeExam?: boolean;
  courseTopicIds?: ReadonlySet<string>;
  untouchedTopicIds?: ReadonlySet<string>;
}

export interface PlanExamPrepShiftResult {
  reschedules: { taskId: string; dueInDays: number }[];
  warnings: string[];
}

/**
 * Checks open exam-prep tasks against an exam's new date (1.2).
 * Always lists prep tasks falling on or after `newDate` in `warnings`; when
 * `shiftPrepWork` is true, produces reschedules moving unpinned prep tasks
 * onto days `< newDate` and `>= today`. Also re-evaluates `noNewTopicBeforeExam`.
 */
export function planExamPrepShift(input: PlanExamPrepShiftInput): PlanExamPrepShiftResult {
  const {
    examId,
    examTitle,
    examTopicIds,
    newDate,
    today,
    tasks,
    shiftPrepWork,
    noNewTopicBeforeExam,
    courseTopicIds,
    untouchedTopicIds,
  } = input;
  const scopeSet = new Set(examTopicIds);
  const reschedules: { taskId: string; dueInDays: number }[] = [];
  const warnings: string[] = [];

  const affected = tasks
    .filter((task) => {
      if (task.status !== 'pending' && task.status !== 'in_progress') return false;
      if (task.dueDate < newDate) return false;
      if (task.originExamId === examId) return true;
      if (!scopeSet.has(task.topicId)) return false;
      return task.source === 'exam_cram' || task.type === 'mock_exam' || task.type === 'spaced_review';
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));

  if (affected.length > 0) {
    if (!shiftPrepWork) {
      for (const task of affected) {
        warnings.push(
          `${examTitle}: "${task.title}" (${task.dueDate}) yeni sınav tarihine (${newDate}) veya sonrasına düşüyor; shiftPrepWork: true ile sınavdan önceye taşınabilir.`,
        );
      }
    } else if (newDate <= today) {
      for (const task of affected) {
        warnings.push(
          `${examTitle}: "${task.title}" (${task.dueDate}) taşınamadı çünkü yeni sınav tarihi (${newDate}) bugün veya geçmişte.`,
        );
      }
    } else {
      const latestPrepDay = addDays(newDate, -1);
      const span = Math.max(1, diffInDays(today, latestPrepDay) + 1);
      let movableIndex = 0;
      for (const task of affected) {
        if (task.pinned) {
          warnings.push(
            `${examTitle}: "${task.title}" (${task.dueDate}) sabitlenmiş olduğu için sınavdan önceye taşınmadı.`,
          );
          continue;
        }
        const backOffset = movableIndex % span;
        const targetDate = addDays(latestPrepDay, -backOffset);
        reschedules.push({ taskId: task.id, dueInDays: diffInDays(today, targetDate) });
        movableIndex++;
      }
    }
  }

  if (noNewTopicBeforeExam && courseTopicIds && untouchedTopicIds && newDate > today) {
    const eve = addDays(newDate, -1);
    for (const task of tasks) {
      if (task.status !== 'pending' && task.status !== 'in_progress') continue;
      if (task.dueDate !== eve) continue;
      if (!courseTopicIds.has(task.topicId) || !untouchedTopicIds.has(task.topicId)) continue;
      warnings.push(
        `${examTitle}: "${task.title}" yeni sınav tarihinden bir gün önceye (${eve}) denk geliyor (noNewTopicBeforeExam kuralı).`,
      );
    }
  }

  return { reschedules, warnings };
}

// ---------------------------------------------------------------------------
// 1.2 manage_exams
// ---------------------------------------------------------------------------
const ExamScopeInputSchema = z
  .object({
    topicIds: z.array(handle('Topic handle (K…).')).max(80).optional(),
    fromWeek: z.number().int().min(1).max(30).nullable().optional(),
    untilWeek: z.number().int().min(1).max(30).nullable().optional(),
  })
  .optional()
  .describe('Optional exam syllabus scope (same meaning as set_exam_scope).');

const ExamCreateItemSchema = z.object({
  course: handle('Course handle (D…).'),
  title: z.string().trim().min(1).max(120),
  kind: ExamKindSchema,
  date: z.string().trim().describe('Exam date YYYY-MM-DD.'),
  startTime: z.string().trim().optional().describe('Optional start time HH:MM.'),
  durationMinutes: z.number().int().min(5).max(600).optional(),
  location: z.string().trim().max(120).optional(),
  weightPercent: z.number().min(0).max(100).optional(),
  format: ExamFormatSchema.optional(),
  pointTable: z.array(ExamPointTableEntrySchema).max(60).optional(),
  scope: ExamScopeInputSchema,
});

const ExamUpdateItemSchema = z.object({
  exam: handle('Exam handle (S…).'),
  course: handle('New course handle (D…).').optional(),
  title: z.string().trim().min(1).max(120).optional(),
  kind: ExamKindSchema.optional(),
  date: z.string().trim().optional().describe('New exam date YYYY-MM-DD.'),
  startTime: z.string().trim().nullable().optional().describe('Start time HH:MM or null to clear.'),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  weightPercent: z.number().min(0).max(100).nullable().optional(),
  format: ExamFormatSchema.nullable().optional(),
  pointTable: z.array(ExamPointTableEntrySchema).max(60).nullable().optional(),
  scope: ExamScopeInputSchema,
});

function validateStartTime(value: string | null | undefined, field: string): string | null | undefined {
  if (value === undefined || value === null || value === '') return value === '' ? null : value;
  if (!TIME_RE.test(value)) {
    throw new McpToolError('INVALID_PARAMS', `${field}: geçersiz saat "${value}" (HH:MM beklenir).`, {
      details: { field, value },
    });
  }
  return value.length === 5 ? `${value}:00` : value;
}

function resolvePointTableTopics(
  entries: readonly z.infer<typeof ExamPointTableEntrySchema>[] | null | undefined,
  handles: ThreadHandles,
) {
  if (entries === undefined || entries === null) return entries;
  return entries.map((entry) => {
    const resolvedTopic = entry.topic ? (handles.idOf(entry.topic, 'K') ?? entry.topic) : (entry.topic ?? null);
    return { label: entry.label, points: entry.points, ...(resolvedTopic !== null ? { topic: resolvedTopic } : {}) };
  });
}

const manageExams = tool({
  name: 'manage_exams',
  description:
    "Create, update or delete exams (midterm, final, quiz, lab_exam, other) with full metadata: date (YYYY-MM-DD), startTime, " +
    'durationMinutes, location, format (openBook, allowedMaterials, calculator), pointTable and topic scope. Runs through ' +
    `${APP_NAME}'s undoable change-set flow (mode: apply | propose | dry_run). When an exam moves earlier, prep tasks falling on or ` +
    'after the new date are listed in warnings; pass shiftPrepWork=true to move unpinned prep tasks before the exam. Deleting an ' +
    'exam never deletes linked tasks (only unlinks origin_exam_id, listed in warnings) and is undoable via press_card_button undo. ' +
    'Duplicate (course, date, title) returns DUPLICATE_EXAM. Do NOT use this when you only need to set topic scope on an existing ' +
    'exam (set_exam_scope is simpler).',
  input: z.object({
    mode: z.enum(['apply', 'propose', 'dry_run']).default('apply'),
    create: z.array(ExamCreateItemSchema).max(20).optional(),
    update: z.array(ExamUpdateItemSchema).max(20).optional(),
    delete: z.array(handle('Exam handle (S…) to delete (only when explicitly requested by the student).')).max(20).optional(),
    shiftPrepWork: z
      .boolean()
      .default(false)
      .describe('When an exam date changes, automatically reschedule unpinned prep tasks falling on/after the new date to earlier days.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Sınavları yönet', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : '📅 Sınav güncellemesi',
      `Sınavlar: ${args.create?.length ?? 0} ekle, ${args.update?.length ?? 0} güncelle, ${args.delete?.length ?? 0} sil`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    const creates = args.create ?? [];
    const updates = args.update ?? [];
    const deletes = args.delete ?? [];
    if (creates.length + updates.length + deletes.length === 0) {
      throw new McpToolError('INVALID_PARAMS', 'En az bir create, update veya delete işlemi verilmelidir.');
    }

    // Load current exams for duplicate detection and date-change comparisons.
    const { data: existingExamsRaw, error: examLoadErr } = await ctx.user
      .from('exams')
      .select('id, course_id, title, exam_date, kind');
    if (examLoadErr) throw dbError('load exams', examLoadErr);
    const existingExams: ExamIdentity[] = existingExamsRaw.map((row) => ({
      id: row.id,
      courseId: row.course_id,
      examDate: row.exam_date as IsoDate,
      title: row.title,
    }));
    const examById = new Map(existingExams.map((e) => [e.id, e]));

    const examChanges: ProposalExamChange[] = [];
    const examScopes: NonNullable<CheckinProposal['examScopes']> = [];
    const results: ItemResult[] = [];
    const warnings: string[] = [];
    const createdExamMeta: { resultIndex: number; id: string; title: string }[] = [];
    const dateChangedUpdates: { examId: string; courseId: string; title: string; oldDate: IsoDate; newDate: IsoDate }[] = [];
    const deletedExamIds: string[] = [];

    // Track keys inside this batch too so duplicate creates in one request return DUPLICATE_EXAM.
    const batchPool: ExamIdentity[] = [...existingExams];

    // 1. Validate & prepare creates
    for (let i = 0; i < creates.length; i++) {
      const item = creates[i]!;
      const courseId = ctx.handles.idOf(item.course, 'D');
      if (!courseId) {
        results.push({ index: i, input: `create[${i}] ${item.title}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
        continue;
      }
      if (!isValidIsoDate(item.date)) {
        throw new McpToolError('INVALID_PARAMS', `create[${i}].date: geçersiz tarih "${item.date}" (YYYY-MM-DD beklenir).`, {
          details: { field: `create[${i}].date`, value: item.date },
        });
      }
      const startTime = validateStartTime(item.startTime, `create[${i}].startTime`);
      const dup = findDuplicateExam(batchPool, { courseId, examDate: item.date, title: item.title });
      if (dup) {
        throw new McpToolError(
          'DUPLICATE_EXAM',
          `Aynı ders ve tarihte "${dup.title}" sınavı zaten var (${item.date}). Yeni sınav eklemek yerine update kullanın.`,
          { details: { existingExamId: dup.id, course: item.course, date: item.date, title: item.title } },
        );
      }
      const examId = crypto.randomUUID();
      batchPool.push({ id: examId, courseId, examDate: item.date, title: item.title });
      examChanges.push({
        action: 'insert',
        examId,
        courseId,
        kind: item.kind,
        title: item.title,
        examDate: item.date,
        ...(startTime !== undefined ? { startTime } : {}),
        ...(item.durationMinutes !== undefined ? { durationMinutes: item.durationMinutes } : {}),
        ...(item.location !== undefined ? { location: item.location } : {}),
        ...(item.weightPercent !== undefined ? { weightPercent: item.weightPercent } : {}),
        ...(item.format !== undefined ? { format: item.format } : {}),
        ...(item.pointTable !== undefined ? { pointTable: resolvePointTableTopics(item.pointTable, ctx.handles) } : {}),
      });
      if (item.scope) {
        const topicIds = (item.scope.topicIds ?? [])
          .map((h) => ctx.handles.idOf(h, 'K'))
          .filter((id): id is string => id !== null);
        examScopes.push({
          examId,
          topicIds,
          fromWeek: item.scope.fromWeek ?? null,
          untilWeek: item.scope.untilWeek ?? null,
          replace: true,
        });
      }
      createdExamMeta.push({ resultIndex: results.length, id: examId, title: item.title });
      results.push({ index: i, input: `create[${i}] ${item.title}`, status: 'applied' });
    }

    // 2. Validate & prepare updates
    for (let i = 0; i < updates.length; i++) {
      const item = updates[i]!;
      const examId = ctx.handles.idOf(item.exam, 'S');
      const existing = examId ? examById.get(examId) : undefined;
      if (!examId || !existing) {
        results.push({ index: i, input: `update[${i}] ${item.exam}`, status: 'rejected', reason: `${item.exam} sınavı bulunamadı.` });
        continue;
      }
      const nextCourseId = item.course ? ctx.handles.idOf(item.course, 'D') : existing.courseId;
      if (!nextCourseId) {
        results.push({ index: i, input: `update[${i}] ${item.exam}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
        continue;
      }
      if (item.date !== undefined && !isValidIsoDate(item.date)) {
        throw new McpToolError('INVALID_PARAMS', `update[${i}].date: geçersiz tarih "${item.date}" (YYYY-MM-DD beklenir).`, {
          details: { field: `update[${i}].date`, value: item.date },
        });
      }
      const nextDate: IsoDate = (item.date as IsoDate | undefined) ?? existing.examDate;
      const nextTitle = item.title ?? existing.title;
      const startTime = validateStartTime(item.startTime, `update[${i}].startTime`);

      const dup = findDuplicateExam(batchPool, {
        courseId: nextCourseId,
        examDate: nextDate,
        title: nextTitle,
        excludeExamId: examId,
      });
      if (dup) {
        throw new McpToolError(
          'DUPLICATE_EXAM',
          `Aynı ders ve tarihte "${dup.title}" sınavı zaten var (${nextDate}).`,
          { details: { existingExamId: dup.id, exam: item.exam, date: nextDate, title: nextTitle } },
        );
      }

      const hasFieldChange =
        item.course !== undefined ||
        item.title !== undefined ||
        item.kind !== undefined ||
        item.date !== undefined ||
        item.startTime !== undefined ||
        item.durationMinutes !== undefined ||
        item.location !== undefined ||
        item.weightPercent !== undefined ||
        item.format !== undefined ||
        item.pointTable !== undefined;

      if (hasFieldChange) {
        examChanges.push({
          action: 'update',
          examId,
          ...(item.course !== undefined ? { courseId: nextCourseId } : {}),
          ...(item.kind !== undefined ? { kind: item.kind } : {}),
          ...(item.title !== undefined ? { title: item.title } : {}),
          ...(item.date !== undefined ? { examDate: nextDate } : {}),
          ...(startTime !== undefined ? { startTime } : {}),
          ...(item.durationMinutes !== undefined ? { durationMinutes: item.durationMinutes } : {}),
          ...(item.location !== undefined ? { location: item.location } : {}),
          ...(item.weightPercent !== undefined ? { weightPercent: item.weightPercent } : {}),
          ...(item.format !== undefined ? { format: item.format } : {}),
          ...(item.pointTable !== undefined ? { pointTable: resolvePointTableTopics(item.pointTable, ctx.handles) } : {}),
        });
        if (nextDate !== existing.examDate) {
          dateChangedUpdates.push({ examId, courseId: nextCourseId, title: nextTitle, oldDate: existing.examDate, newDate: nextDate });
        }
      }
      if (item.scope) {
        const topicIds = (item.scope.topicIds ?? [])
          .map((h) => ctx.handles.idOf(h, 'K'))
          .filter((id): id is string => id !== null);
        examScopes.push({
          examId,
          topicIds,
          fromWeek: item.scope.fromWeek ?? null,
          untilWeek: item.scope.untilWeek ?? null,
          replace: true,
        });
      }
      if (!hasFieldChange && !item.scope) {
        results.push({ index: i, input: `update[${i}] ${item.exam}`, status: 'skipped', handle: item.exam, reason: 'Değişiklik alanı verilmedi.' });
        continue;
      }
      results.push({ index: i, input: `update[${i}] ${item.exam}`, status: 'applied', handle: item.exam });
    }

    // 3. Validate & prepare deletes
    for (let i = 0; i < deletes.length; i++) {
      const examHandle = deletes[i]!;
      const examId = ctx.handles.idOf(examHandle, 'S');
      if (!examId || !examById.has(examId)) {
        results.push({ index: i, input: `delete[${i}] ${examHandle}`, status: 'rejected', reason: `${examHandle} sınavı bulunamadı.` });
        continue;
      }
      deletedExamIds.push(examId);
      examChanges.push({ action: 'delete', examId });
      results.push({ index: i, input: `delete[${i}] ${examHandle}`, status: 'applied', handle: examHandle });
    }

    // 4. Inspect linked prep tasks for date-changed exams (shiftPrepWork / warnings) and deleted exams (unlink warning).
    const taskReschedules: CheckinProposal['taskReschedules'] = [];
    if (dateChangedUpdates.length > 0) {
      const updatedExamIds = dateChangedUpdates.map((u) => u.examId);
      const updatedCourseIds = [...new Set(dateChangedUpdates.map((u) => u.courseId))];
      const [examTopicsRes, courseTopicsRes, directivesRes] = await Promise.all([
        ctx.user.from('exam_topics').select('exam_id, topic_id').in('exam_id', updatedExamIds),
        ctx.user.from('topics').select('id, course_id, loop_preserved_steps, loop_skipped_steps').in('course_id', updatedCourseIds),
        ctx.user.from('plan_standing_directives').select('directives'),
      ]);
      if (examTopicsRes.error) throw dbError('load exam topics for prep shift', examTopicsRes.error);
      if (courseTopicsRes.error) throw dbError('load course topics for prep shift', courseTopicsRes.error);
      if (directivesRes.error) throw dbError('load directives for prep shift', directivesRes.error);

      const noNewTopicBeforeExam = (directivesRes.data ?? []).some((row) => {
        const dir = row.directives as { noNewTopicBeforeExam?: unknown } | null;
        return dir?.noNewTopicBeforeExam === true;
      });
      const topicIdsByCourse = new Map<string, Set<string>>();
      const allTopicIds: string[] = [];
      for (const row of courseTopicsRes.data ?? []) {
        allTopicIds.push(row.id);
        let set = topicIdsByCourse.get(row.course_id);
        if (!set) {
          set = new Set();
          topicIdsByCourse.set(row.course_id, set);
        }
        set.add(row.id);
      }
      const examTopicMap = new Map<string, string[]>();
      for (const row of examTopicsRes.data ?? []) {
        examTopicMap.set(row.exam_id, [...(examTopicMap.get(row.exam_id) ?? []), row.topic_id]);
      }

      const candidateTasks: Pick<
        CandidateTask,
        'id' | 'topicId' | 'title' | 'type' | 'status' | 'dueDate' | 'source' | 'originExamId' | 'pinned'
      >[] = [];
      const seenTaskIds = new Set<string>();
      const [byExamTasks, byTopicTasks] = await Promise.all([
        ctx.user
          .from('tasks')
          .select('id, topic_id, title, type, status, due_date, source, origin_exam_id, pinned')
          .in('origin_exam_id', updatedExamIds)
          .in('status', ['pending', 'in_progress']),
        allTopicIds.length > 0
          ? ctx.user
              .from('tasks')
              .select('id, topic_id, title, type, status, due_date, source, origin_exam_id, pinned')
              .in('topic_id', allTopicIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (byExamTasks.error) throw dbError('load exam-linked tasks', byExamTasks.error);
      if (byTopicTasks.error) throw dbError('load course tasks', byTopicTasks.error);

      const touchedTopics = new Set<string>();
      for (const row of courseTopicsRes.data ?? []) {
        if ((row.loop_preserved_steps?.length ?? 0) > 0 || (row.loop_skipped_steps?.length ?? 0) > 0) {
          touchedTopics.add(row.id);
        }
      }
      for (const row of [...(byExamTasks.data ?? []), ...(byTopicTasks.data ?? [])]) {
        if (row.status === 'completed') touchedTopics.add(row.topic_id);
        if (seenTaskIds.has(row.id)) continue;
        seenTaskIds.add(row.id);
        candidateTasks.push({
          id: row.id,
          topicId: row.topic_id,
          title: row.title,
          type: row.type,
          status: row.status,
          dueDate: row.due_date as IsoDate,
          source: row.source,
          originExamId: row.origin_exam_id,
          pinned: row.pinned,
        });
      }
      const untouchedTopics = new Set(allTopicIds.filter((id) => !touchedTopics.has(id)));

      for (const upd of dateChangedUpdates) {
        const shift = planExamPrepShift({
          examId: upd.examId,
          examTitle: upd.title,
          examTopicIds: examTopicMap.get(upd.examId) ?? [],
          newDate: upd.newDate,
          today,
          tasks: candidateTasks,
          shiftPrepWork: args.shiftPrepWork,
          noNewTopicBeforeExam,
          courseTopicIds: topicIdsByCourse.get(upd.courseId),
          untouchedTopicIds: untouchedTopics,
        });
        for (const r of shift.reschedules) {
          if (!taskReschedules.some((existing) => existing.taskId === r.taskId)) {
            taskReschedules.push(r);
          }
        }
        warnings.push(...shift.warnings);
      }
    }

    if (deletedExamIds.length > 0) {
      const { data: linkedTasks, error: linkErr } = await ctx.user
        .from('tasks')
        .select('id, title, due_date, origin_exam_id')
        .in('origin_exam_id', deletedExamIds);
      if (linkErr) throw dbError('load tasks linked to deleted exams', linkErr);
      for (const t of linkedTasks ?? []) {
        const examTitle = (t.origin_exam_id ? examById.get(t.origin_exam_id)?.title : null) ?? 'Sınav';
        const h = ctx.handles.of('T', t.id);
        warnings.push(`${examTitle} silinince [${h}] "${t.title}" (${t.due_date}) görevi silinmedi, yalnızca sınav bağı koparıldı.`);
      }
    }

    if (examChanges.length === 0 && examScopes.length === 0 && taskReschedules.length === 0) {
      const reason = results.find((r) => r.status !== 'applied' && r.reason)?.reason ?? 'Uygulanacak geçerli sınav değişikliği bulunamadı.';
      if (args.mode === 'dry_run') {
        return {
          text: `Önizleme (dry_run): ${reason}`,
          structured: { mode: args.mode, card: null, results, diff: [], warnings },
        };
      }
      throw new McpToolError('EMPTY_PLAN', reason, { details: { results, warnings } });
    }

    const labelParts: string[] = [];
    if (creates.length > 0) labelParts.push(`${creates.length} sınav ekle`);
    if (updates.length > 0) labelParts.push(`${updates.length} sınav güncelle`);
    if (deletes.length > 0) labelParts.push(`${deletes.length} sınav sil`);
    const label = `Sınav: ${labelParts.join(', ')}`;

    const proposal: CheckinProposal = {
      ...EMPTY_CHECKIN_PROPOSAL,
      examChanges,
      ...(examScopes.length > 0 ? { examScopes } : {}),
      ...(taskReschedules.length > 0 ? { taskReschedules } : {}),
    };

    const executed = await executeTaskChanges(ctx, {
      mode: args.mode,
      label,
      changes: proposal,
      model: `🔌 ${deps.connection.name}`,
      actor: deps.session.actorKind,
    });
    if (args.mode === 'apply' && !executed.empty) {
      // DB trigger already sets google_calendar_links.dirty_at; also sync right away in background.
      triggerCalendarSyncInBackground({ service: ctx.service, env: deps.env, userId: ctx.userId, log: deps.log });
    }

    if (executed.empty && args.mode !== 'dry_run') {
      const why = executed.warnings[0] ?? 'Sınav değişikliği uygulanamadı.';
      throw new McpToolError('EMPTY_PLAN', why, { details: { results, warnings: [...warnings, ...executed.warnings] } });
    }

    const handleView = args.mode === 'apply' ? ctx.handles : ctx.handles.clone();
    for (const meta of createdExamMeta) {
      const h = handleView.of('S', meta.id);
      if (results[meta.resultIndex]) {
        results[meta.resultIndex] = { ...results[meta.resultIndex]!, handle: h };
      }
    }

    const allWarnings = [...warnings, ...executed.warnings];
    const cardRef = executed.cardId && scope.answerId ? `${scope.answerId}:${executed.cardId}` : executed.cardId ?? null;
    const head =
      args.mode === 'dry_run'
        ? `Sınav önizlemesi (dry_run, hiçbir şey yazılmadı):`
        : args.mode === 'propose'
          ? `Sınav öneri kartı gösterildi, henüz uygulanmadı:`
          : `Sınav değişiklikleri uygulandı; karttaki "Geri al" hepsini geri alır:`;
    const text = [
      head,
      ...executed.run.lines.map((l) => `- ${l.text}`),
      executed.diff.length > 0 ? formatTaskDiff(executed.diff) : '',
      formatItemResults(results),
      ...allWarnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      text,
      ...(args.mode === 'dry_run'
        ? {}
        : {
            summary: args.mode === 'apply' ? `${label} — uygulandı; kartta Geri al var.` : `${label} — öneri; kartta Uygula ile yapılır.`,
          }),
      structured: {
        mode: args.mode,
        card: cardRef,
        ...(executed.dailyLogId ? { dailyLogId: executed.dailyLogId } : {}),
        results,
        diff: executed.diff,
        warnings: allWarnings,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 1.3 daily_note
// ---------------------------------------------------------------------------
const dailyNote = tool({
  name: 'daily_note',
  description:
    "Read, create or update the student's daily note for ANY date (past, today, or future — no 7-day limit). Provide either " +
    '`date` (YYYY-MM-DD) or `daysAhead` (integer offset from CALENDAR), never both (AMBIGUOUS_DATE). Actions: `get` (read-only), ' +
    '`create` (initializes from the student daily template if missing with markdown/Plan at the top; updates existing without ' +
    'creating a duplicate), `replace` (replaces full body), `append` (adds to the end), `set_section` (replaces only one ' +
    '`## Heading`; missing "Plan" is prepended at the top, other missing headings are appended). Every edit goes through ' +
    'write_note_body so earlier text stays under Sürümler. When checkPlan is true (default), [T…] and [[task:…]] references are ' +
    'checked against live task dates/statuses (moved / done / removed). Use this instead of create_note / update_note for daily notes.',
  input: z.object({
    date: z.string().optional().describe('Calendar date YYYY-MM-DD (K11). Do not pass together with daysAhead.'),
    daysAhead: z.number().int().min(-365).max(365).optional().describe('Day offset from CALENDAR (0 = today). Do not pass together with date.'),
    action: z.enum(['get', 'create', 'replace', 'append', 'set_section']),
    markdown: z.string().max(100_000).optional().describe('Markdown content for create / replace / append.'),
    section: z.string().trim().min(1).max(120).optional().describe('Heading title for set_section (e.g. "Plan", "Yarın için").'),
    sectionMarkdown: z.string().max(50_000).optional().describe('New body under `section` for set_section.'),
    checkPlan: z.boolean().default(true).describe('Check [T…] / [[task:…]] links in the note against live tasks (default true).'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Günlük not', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  readOnlyArgs: (args) => args.action === 'get',
  plan: (args) => ({
    ...basePlan(
      args.action === 'get' ? null : `📔 Günlük not (${args.date ?? (args.daysAhead !== undefined ? `gün ${args.daysAhead}` : 'tarih')})`,
      `Günlük not: ${args.action}`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, today } = scope;
    const targetDate = resolveDateChoice({ date: args.date, daysAhead: args.daysAhead }, today, {
      minDays: -365,
      maxDays: 365,
      field: 'date/daysAhead',
    });
    if (targetDate === null) {
      throw new McpToolError('INVALID_PARAMS', 'Tarih (date: YYYY-MM-DD) veya gün farkı (daysAhead) zorunludur.', {
        details: { field: 'date/daysAhead' },
      });
    }

    if (args.action === 'replace' && args.markdown === undefined) {
      throw new McpToolError('INVALID_PARAMS', 'replace için markdown zorunludur.');
    }
    if (args.action === 'append' && (!args.markdown || !args.markdown.trim())) {
      throw new McpToolError('INVALID_PARAMS', 'append için boş olmayan markdown zorunludur.');
    }
    if (args.action === 'set_section' && (!args.section || args.sectionMarkdown === undefined)) {
      throw new McpToolError('INVALID_PARAMS', 'set_section için section ve sectionMarkdown zorunludur.');
    }

    const { data: existing, error: fetchErr } = await ctx.user
      .from('notes')
      .select('id, title, body, daily_date, archived_at')
      .eq('kind', 'daily')
      .eq('daily_date', targetDate)
      .is('mas_project_id', null)
      .maybeSingle();
    if (fetchErr) throw dbError('load daily note', fetchErr);

    const runPlanCheck = async (body: string) => {
      if (!args.checkPlan) return [];
      const refs = extractDailyNoteTaskRefs(body);
      if (refs.length === 0) return [];
      if (ctx.handles instanceof PermanentHandles) {
        const handleRefs = refs.filter((ref): ref is { kind: 'handle'; handle: string } => ref.kind === 'handle').map((ref) => ref.handle);
        if (handleRefs.length > 0) {
          await ctx.handles.resolveBestEffort(handleRefs, createDbCodeResolver(ctx.service, ctx.user, ctx.userId));
        }
      }
      const taskIds = new Set<string>();
      for (const ref of refs) {
        if (ref.kind === 'uuid') taskIds.add(ref.taskId);
        else {
          const id = ctx.handles.idOf(ref.handle, 'T');
          if (id) taskIds.add(id);
        }
      }
      const tasksById = new Map<string, DailyNoteTaskSnapshot>();
      if (taskIds.size > 0) {
        const { data: taskRows, error: tErr } = await ctx.user
          .from('tasks')
          .select('id, due_date, status')
          .in('id', [...taskIds]);
        if (tErr) throw dbError('load tasks for planCheck', tErr);
        for (const row of taskRows ?? []) {
          tasksById.set(row.id, { id: row.id, dueDate: row.due_date as IsoDate, status: row.status as DailyNoteTaskSnapshot['status'] });
        }
      }
      return checkDailyNotePlan({
        noteDate: targetDate,
        body,
        resolveHandle: (h) => ctx.handles.idOf(h, 'T'),
        tasksById,
        formatHandle: (id) => ctx.handles.of('T', id),
      });
    };

    if (args.action === 'get') {
      if (!existing) {
        return {
          text: `${targetDate} için günlük not henüz yok.`,
          structured: { note: null, date: targetDate, created: false, markdown: null, planCheck: [] },
        };
      }
      const noteHandle = ctx.handles.of('N', existing.id);
      const planCheck = await runPlanCheck(existing.body);
      const warnLines = planCheck.map((w) =>
        w.status === 'moved'
          ? `- Uyarı: [${w.task}] bu notta (${w.noteDate}) geçiyor ama ${APP.at} ${w.taskDay} gününe planlı.`
          : w.status === 'done'
            ? `- Uyarı: [${w.task}] zaten tamamlanmış.`
            : `- Uyarı: [${w.task}] silinmiş veya bulunamadı.`,
      );
      return {
        text: [
          `[${noteHandle}] ${existing.title} (${targetDate}):`,
          existing.body,
          ...(warnLines.length > 0 ? ['', 'Plan kontrolü:', ...warnLines] : []),
        ].join('\n'),
        structured: {
          note: noteHandle,
          date: targetDate,
          created: false,
          markdown: existing.body,
          planCheck,
        },
      };
    }

    // Write path: create | replace | append | set_section
    let noteId: string;
    let finalBody: string;
    let created = false;

    if (!existing) {
      if (args.action === 'create') {
        finalBody = composeDailyNoteWithTemplate(args.markdown ?? '');
      } else if (args.action === 'replace') {
        finalBody = args.markdown ?? dailyNoteBody();
      } else if (args.action === 'append') {
        finalBody = `${dailyNoteBody().trimEnd()}\n\n${args.markdown!.trim()}\n`;
      } else {
        finalBody = setMarkdownSection(dailyNoteBody(), args.section!, args.sectionMarkdown!);
      }
      const { data: ensuredId, error: ensureErr } = await ctx.user.rpc('ensure_daily_note', {
        p_date: targetDate,
        p_body: finalBody,
      });
      if (ensureErr || typeof ensuredId !== 'string') throw dbError('ensure daily note', ensureErr);
      noteId = ensuredId;
      created = true;
    } else {
      noteId = existing.id;
      if (existing.archived_at !== null) {
        await ctx.user.from('notes').update({ archived_at: null }).eq('id', existing.id);
      }
      if (args.action === 'create') {
        const md = (args.markdown ?? '').trim();
        if (!md) {
          finalBody = existing.body;
        } else if (/^##\s+plan\s*$/im.test(md)) {
          const stripped = md.replace(/^##\s+plan\s*\n?/i, '').trim();
          finalBody = setMarkdownSection(existing.body, 'Plan', stripped);
        } else {
          finalBody = setMarkdownSection(existing.body, 'Plan', md);
        }
      } else if (args.action === 'replace') {
        finalBody = args.markdown!;
      } else if (args.action === 'append') {
        finalBody = `${existing.body.trimEnd()}\n\n${args.markdown!.trim()}\n`;
      } else {
        finalBody = setMarkdownSection(existing.body, args.section!, args.sectionMarkdown!);
      }
      if (finalBody !== existing.body) {
        const { error: writeErr } = await ctx.user.rpc('write_note_body', {
          p_note_id: noteId,
          p_body: finalBody,
          p_reason: 'assistant',
        });
        if (writeErr) throw dbError('write daily note', writeErr);
      }
    }

    const noteHandle = ctx.handles.of('N', noteId);
    const planCheck = await runPlanCheck(finalBody);
    const warnLines = planCheck.map((w) =>
      w.status === 'moved'
        ? `- Uyarı: [${w.task}] bu notta (${w.noteDate}) geçiyor ama ${APP.at} ${w.taskDay} gününe planlı.`
        : w.status === 'done'
          ? `- Uyarı: [${w.task}] zaten tamamlanmış.`
          : `- Uyarı: [${w.task}] silinmiş veya bulunamadı.`,
    );
    const statusLine = created
      ? `[${noteHandle}] ${targetDate} günlük notu oluşturuldu.`
      : `[${noteHandle}] ${targetDate} günlük notu güncellendi (önceki metin Sürümler'de).`;
    return {
      text: [statusLine, ...(warnLines.length > 0 ? ['', 'Plan kontrolü:', ...warnLines] : [])].join('\n'),
      summary: statusLine,
      structured: {
        note: noteHandle,
        date: targetDate,
        created,
        markdown: finalBody,
        planCheck,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 2.10 manage_topics & manage_courses (atomic undo_batches)
// ---------------------------------------------------------------------------
function extractBatchId(value: unknown): string | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const id = (value as { batch_id?: unknown }).batch_id;
    if (typeof id === 'string') return id;
  }
  return null;
}

const LOOP_STEP_NAMES = ['concept_note', 'feynman', 'quiz', 'advanced_problems'] as const;
type LoopStepName = (typeof LOOP_STEP_NAMES)[number];

const LOOP_STEP_TR: Record<LoopStepName, string> = {
  concept_note: 'konsept',
  feynman: 'Feynman',
  quiz: 'sınav',
  advanced_problems: 'zor sorular',
};
/** A step by the name the student's own study style gives it. */
const loopStepName = (step: LoopStepName, style: StudyStyle): string =>
  style === ORIGINAL_STYLE ? LOOP_STEP_TR[step] : STUDY_STYLE[style].steps[step].label;

/**
 * manage_topics resetLoop: take steps off topics.loop_preserved_steps and
 * loop_skipped_steps (reset_topic_loop_steps), as one undoable batch. Only
 * apply and dry_run: the proposal card applies manage_topics ops, which do not
 * carry this one.
 */
async function resetTopicLoops(
  scope: CallScope,
  mode: 'apply' | 'propose' | 'dry_run',
  resets: readonly { topic: string; steps: LoopStepName[] }[],
): Promise<CallOutcome> {
  const { ctx, deps } = scope;
  if (mode === 'propose') {
    throw new McpToolError('INVALID_PARAMS', 'resetLoop öneri kartıyla çalışmaz; mode "dry_run" ile önizle, "apply" ile uygula.');
  }
  const topicsRes = await ctx.user.from('topics').select('id, title, loop_preserved_steps, loop_skipped_steps');
  if (topicsRes.error) throw dbError('load topics', topicsRes.error);
  const topicById = new Map(topicsRes.data.map((t) => [t.id, t]));

  const results: ItemResult[] = [];
  const items: { topic_id: string; steps: LoopStepName[] }[] = [];
  const lines: CheckinChange[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < resets.length; i++) {
    const item = resets[i]!;
    const topicId = ctx.handles.idOf(item.topic, 'K');
    const topic = topicId ? topicById.get(topicId) : undefined;
    const input = `resetLoop[${i}] ${item.topic}`;
    if (!topicId || !topic) {
      results.push({ index: i, input, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
      continue;
    }
    if (seen.has(topicId)) {
      results.push({ index: i, input, status: 'skipped', reason: `${topic.title} bu çağrıda zaten var.` });
      continue;
    }
    seen.add(topicId);
    const steps = [...new Set(item.steps)];
    const held = steps.filter((step) => topic.loop_preserved_steps.includes(step) || topic.loop_skipped_steps.includes(step));
    if (held.length === 0) {
      results.push({ index: i, input, status: 'skipped', reason: `${topic.title}: bu adımlar zaten ne korunmuş ne atlanmış.` });
      continue;
    }
    items.push({ topic_id: topicId, steps: held });
    const named = held.map((step) => loopStepName(step, deps.preferences.studyStyle)).join(', ');
    lines.push({ kind: 'edited', text: `${topic.title}: ${named} yeniden açık (yapılmış/atlandı sayılmıyor)` });
    results.push({ index: i, input, status: 'applied', handle: ctx.handles.of('K', topicId) });
  }

  const label = lines.length === 1 ? lines[0]!.text.slice(0, 120) : `Döngü adımlarını sıfırla (${items.length} konu)`;
  if (items.length === 0) {
    const reason = results.find((r) => r.reason)?.reason ?? 'Sıfırlanacak adım yok.';
    if (mode === 'dry_run') {
      return { text: `Önizleme (dry_run): ${reason}`, structured: { mode, card: null, results, warnings: [] } };
    }
    throw new McpToolError('EMPTY_PLAN', reason, { details: { results } });
  }
  if (mode === 'dry_run') {
    const text = [
      `Önizleme (dry_run, hiçbir şey yazılmadı · ${items.length} konu):`,
      ...lines.map((l) => `- ${l.text}`),
      formatItemResults(results),
    ].join('\n\n');
    return { text, structured: { mode: 'dry_run', card: null, results, warnings: [] } };
  }

  const { data, error } = await ctx.user.rpc('reset_topic_loop_steps', {
    p_items: items as unknown as Json,
    p_label: label,
    p_actor: deps.session.actorKind,
  });
  if (error) throw new HttpError('conflict', error.message, { cause: error });
  const batchId = extractBatchId(data);
  const cardId = ctx.answer.nextCardId('topics');
  ctx.answer.addCard({
    type: 'change_set',
    id: cardId,
    status: 'applied',
    label,
    lines: lines.slice(0, 100),
    dailyLogId: null,
    undoBatchId: batchId,
    proposal: null,
    batchProposal: null,
    error: null,
  });
  for (const family of ['tasks', 'topics'] as const) ctx.invalidate.add(family);
  const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
  const text = [
    `Uygulandı (${items.length} konu); karttaki "Geri al" hepsini geri alır:`,
    ...lines.map((l) => `- ${l.text}`),
    formatItemResults(results),
  ].join('\n\n');
  return {
    text,
    summary: `${label} — uygulandı; kartta Geri al var.`,
    structured: { mode: 'apply', card: cardRef, undoBatchId: batchId, results, warnings: [] },
  };
}

const manageTopics = tool({
  name: 'manage_topics',
  description:
    'Create, update, merge, mark as not_covered, or delete syllabus topics in one atomic undoable batch (undo_batches; ' +
    'undoable via press_card_button undo or History). Supports mode: apply | propose | dry_run. Use inLoop=true to include ' +
    'a topic in the normal study loop (the steps of the study style the student chose, then reviews). Use merge to combine duplicate topics (moves tasks, ' +
    'notes, cards, mistakes, attachments and exam_topics into the target topic; fully reversible). Use markNotCovered to keep ' +
    'a skipped syllabus topic out of planners. Use delete for placeholder topics (e.g. "Midterm Exam"); linked tasks are listed ' +
    'in warnings and removed with the topic (restored on undo). Use resetLoop (alone, mode apply or dry_run) to clear loop ' +
    'steps wrongly kept as done or marked skipped on a topic (topics.loop_preserved_steps / loop_skipped_steps; undoable). ' +
    'Do NOT use this to schedule tasks (use change_tasks or preview_plan).',
  input: z.object({
    mode: z.enum(['apply', 'propose', 'dry_run']).default('apply'),
    create: z
      .array(
        z.object({
          course: handle('Course handle (D…).'),
          title: z.string().trim().min(1).max(200),
          week: z.number().int().min(1).max(30).nullable().optional(),
          chapter: z.string().trim().max(120).nullable().optional(),
          inLoop: z.boolean().optional().describe('Whether the topic participates in the study loop (default true).'),
        }),
      )
      .max(40)
      .optional(),
    update: z
      .array(
        z.object({
          topic: handle('Topic handle (K…).'),
          title: z.string().trim().min(1).max(200).optional(),
          week: z.number().int().min(1).max(30).nullable().optional(),
          chapter: z.string().trim().max(120).nullable().optional(),
          order: z.number().int().min(0).max(500).optional(),
          inLoop: z.boolean().optional(),
        }),
      )
      .max(40)
      .optional(),
    merge: z
      .array(
        z.object({
          from: z.array(handle('Source topic handle (K…) to merge from.')).min(1).max(20),
          into: handle('Target topic handle (K…) that receives all items.'),
        }),
      )
      .max(10)
      .optional(),
    markNotCovered: z
      .array(
        z.object({
          topic: handle('Topic handle (K…).'),
          notCovered: z.boolean().describe('true: skipped in class, planners generate no work; false: covered again.'),
        }),
      )
      .max(40)
      .optional(),
    delete: z.array(handle('Topic handle (K…) to delete (e.g. placeholder topic).')).max(40).optional(),
    resetLoop: z
      .array(
        z.object({
          topic: handle('Topic handle (K…).'),
          steps: z
            .array(z.enum(LOOP_STEP_NAMES))
            .min(1)
            .max(4)
            .describe('Loop steps to take off the topic’s kept (done, task removed) and skipped lists; the step is open again.'),
        }),
      )
      .max(40)
      .optional()
      .describe(
        'Clear loop steps a past removal kept as done or marked skipped (e.g. a mixed set wrongly kept as the quiz). ' +
          'Topics listed under SKIPPED LOOP STEPS in get_state are the candidates. Cannot be combined with other operations.',
      ),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Konuları yönet', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : '📚 Konu düzenlemesi',
      `Konular: ${args.create?.length ?? 0} ekle, ${args.update?.length ?? 0} güncelle, ${args.merge?.length ?? 0} birleştir, ${args.markNotCovered?.length ?? 0} işlenmedi, ${args.delete?.length ?? 0} sil`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps } = scope;
    const creates = args.create ?? [];
    const updates = args.update ?? [];
    const merges = args.merge ?? [];
    const marks = args.markNotCovered ?? [];
    const deletes = args.delete ?? [];
    const resets = args.resetLoop ?? [];
    if (resets.length > 0) {
      if (creates.length + updates.length + merges.length + marks.length + deletes.length > 0) {
        throw new McpToolError('INVALID_PARAMS', 'resetLoop başka konu işlemleriyle birlikte verilemez; ayrı bir çağrıda gönder.');
      }
      return resetTopicLoops(scope, args.mode, resets);
    }
    if (creates.length + updates.length + merges.length + marks.length + deletes.length === 0) {
      throw new McpToolError('INVALID_PARAMS', 'En az bir konu işlemi (create/update/merge/markNotCovered/delete/resetLoop) verilmelidir.');
    }

    const [coursesRes, topicsRes] = await Promise.all([
      ctx.user.from('courses').select('id, name, archived_at'),
      ctx.user.from('topics').select('id, course_id, title, is_general, week_number, chapter, in_study_cycle, not_covered'),
    ]);
    if (coursesRes.error) throw dbError('load courses', coursesRes.error);
    if (topicsRes.error) throw dbError('load topics', topicsRes.error);
    const courseById = new Map(coursesRes.data.map((c) => [c.id, c]));
    const topicById = new Map(topicsRes.data.map((t) => [t.id, t]));

    const opsCreate: Record<string, unknown>[] = [];
    const opsUpdate: Record<string, unknown>[] = [];
    const opsMark: Record<string, unknown>[] = [];
    const opsMerge: Record<string, unknown>[] = [];
    const opsDelete: string[] = [];

    const results: ItemResult[] = [];
    const warnings: string[] = [];
    const lines: CheckinChange[] = [];
    const createdMeta: { resultIndex: number; id: string }[] = [];

    for (let i = 0; i < creates.length; i++) {
      const item = creates[i]!;
      const courseId = ctx.handles.idOf(item.course, 'D');
      const course = courseId ? courseById.get(courseId) : undefined;
      if (!courseId || !course) {
        results.push({ index: i, input: `create[${i}] ${item.title}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
        continue;
      }
      const id = crypto.randomUUID();
      opsCreate.push({
        id,
        course_id: courseId,
        title: item.title,
        ...(item.week !== undefined ? { week_number: item.week } : {}),
        ...(item.chapter !== undefined ? { chapter: item.chapter } : {}),
        ...(item.inLoop !== undefined ? { in_study_cycle: item.inLoop } : {}),
      });
      createdMeta.push({ resultIndex: results.length, id });
      results.push({ index: i, input: `create[${i}] ${item.title}`, status: 'applied' });
      lines.push({ kind: 'added', text: `${course.name}: "${item.title}" konusu eklendi` });
    }

    for (let i = 0; i < updates.length; i++) {
      const item = updates[i]!;
      const topicId = ctx.handles.idOf(item.topic, 'K');
      const topic = topicId ? topicById.get(topicId) : undefined;
      if (!topicId || !topic) {
        results.push({ index: i, input: `update[${i}] ${item.topic}`, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
        continue;
      }
      if (topic.is_general) {
        results.push({ index: i, input: `update[${i}] ${item.topic}`, status: 'rejected', reason: 'Genel konu doğrudan düzenlenemez.' });
        continue;
      }
      const patch: Record<string, unknown> = { topic_id: topicId };
      if (item.title !== undefined) patch.title = item.title;
      if (item.week !== undefined) patch.week_number = item.week;
      if (item.chapter !== undefined) patch.chapter = item.chapter;
      if (item.order !== undefined) patch.position = item.order;
      if (item.inLoop !== undefined) patch.in_study_cycle = item.inLoop;
      if (Object.keys(patch).length === 1) {
        results.push({ index: i, input: `update[${i}] ${item.topic}`, status: 'skipped', handle: item.topic, reason: 'Değişiklik alanı verilmedi.' });
        continue;
      }
      opsUpdate.push(patch);
      results.push({ index: i, input: `update[${i}] ${item.topic}`, status: 'applied', handle: item.topic });
      lines.push({ kind: 'edited', text: `"${item.title ?? topic.title}" konusu güncellendi` });
    }

    for (let i = 0; i < marks.length; i++) {
      const item = marks[i]!;
      const topicId = ctx.handles.idOf(item.topic, 'K');
      const topic = topicId ? topicById.get(topicId) : undefined;
      if (!topicId || !topic) {
        results.push({ index: i, input: `markNotCovered[${i}] ${item.topic}`, status: 'rejected', reason: `${item.topic} konusu bulunamadı.` });
        continue;
      }
      if (topic.is_general) {
        results.push({ index: i, input: `markNotCovered[${i}] ${item.topic}`, status: 'rejected', reason: 'Genel konu işaretlenemez.' });
        continue;
      }
      opsMark.push({ topic_id: topicId, not_covered: item.notCovered });
      results.push({ index: i, input: `markNotCovered[${i}] ${item.topic}`, status: 'applied', handle: item.topic });
      lines.push({
        kind: 'edited',
        text: item.notCovered ? `"${topic.title}" işlenmedi olarak işaretlendi` : `"${topic.title}" işlenmedi işareti kaldırıldı`,
      });
    }

    for (let i = 0; i < merges.length; i++) {
      const item = merges[i]!;
      const intoId = ctx.handles.idOf(item.into, 'K');
      const intoTopic = intoId ? topicById.get(intoId) : undefined;
      if (!intoId || !intoTopic) {
        results.push({ index: i, input: `merge[${i}] → ${item.into}`, status: 'rejected', reason: `Hedef konu ${item.into} bulunamadı.` });
        continue;
      }
      if (intoTopic.is_general) {
        results.push({ index: i, input: `merge[${i}] → ${item.into}`, status: 'rejected', reason: 'Genel konuya birleştirilemez.' });
        continue;
      }
      const fromIds: string[] = [];
      let errReason: string | null = null;
      for (const h of item.from) {
        const fid = ctx.handles.idOf(h, 'K');
        const ft = fid ? topicById.get(fid) : undefined;
        if (!fid || !ft) {
          errReason = `Kaynak konu ${h} bulunamadı.`;
          break;
        }
        if (fid === intoId) {
          errReason = `Bir konu kendi içine birleştirilemez (${h}).`;
          break;
        }
        if (ft.is_general) {
          errReason = `Genel konu birleştirilemez (${h}).`;
          break;
        }
        if (ft.course_id !== intoTopic.course_id) {
          errReason = `Farklı derslerdeki konular birleştirilemez (${h} → ${item.into}).`;
          break;
        }
        if (!fromIds.includes(fid)) fromIds.push(fid);
      }
      if (errReason || fromIds.length === 0) {
        results.push({ index: i, input: `merge[${i}] → ${item.into}`, status: 'rejected', reason: errReason ?? 'Geçerli kaynak konu yok.' });
        continue;
      }
      opsMerge.push({ from_ids: fromIds, into_id: intoId });
      const fromNames = fromIds.map((id) => topicById.get(id)?.title ?? id).join(', ');
      results.push({ index: i, input: `merge[${i}] ${item.from.join(', ')} → ${item.into}`, status: 'applied', handle: item.into });
      lines.push({ kind: 'edited', text: `"${fromNames}" → "${intoTopic.title}" konusuna birleştirildi` });
    }

    for (let i = 0; i < deletes.length; i++) {
      const h = deletes[i]!;
      const topicId = ctx.handles.idOf(h, 'K');
      const topic = topicId ? topicById.get(topicId) : undefined;
      if (!topicId || !topic) {
        results.push({ index: i, input: `delete[${i}] ${h}`, status: 'rejected', reason: `${h} konusu bulunamadı.` });
        continue;
      }
      if (topic.is_general) {
        results.push({ index: i, input: `delete[${i}] ${h}`, status: 'rejected', reason: 'Genel konu silinemez.' });
        continue;
      }
      if (!opsDelete.includes(topicId)) {
        opsDelete.push(topicId);
        lines.push({ kind: 'removed', text: `"${topic.title}" konusu silindi` });
      }
      results.push({ index: i, input: `delete[${i}] ${h}`, status: 'applied', handle: h });
    }

    const diff: TaskDiff[] = [];
    if (opsDelete.length > 0) {
      const { data: affectedTasks, error: tErr } = await ctx.user
        .from('tasks')
        .select('id, topic_id, title, due_date')
        .in('topic_id', opsDelete)
        .order('due_date', { ascending: true });
      if (tErr) throw dbError('load tasks of deleted topics', tErr);
      const handleView = args.mode === 'apply' ? ctx.handles : ctx.handles.clone();
      for (const task of affectedTasks ?? []) {
        const taskHandle = handleView.of('T', task.id);
        const topicTitle = topicById.get(task.topic_id)?.title ?? 'Konu';
        warnings.push(`"${topicTitle}" silinince bağlı [${taskHandle}] "${task.title}" (${task.due_date}) görevi de silinecek (geri alınabilir).`);
        diff.push({
          task: taskHandle,
          title: task.title,
          change: 'removed',
          from: task.due_date as IsoDate,
          cause: 'side_effect',
          reason: `"${topicTitle}" konusu silindi`,
        });
      }
    }

    const totalOps = opsCreate.length + opsUpdate.length + opsMark.length + opsMerge.length + opsDelete.length;
    if (totalOps === 0) {
      const reason = results.find((r) => r.status !== 'applied' && r.reason)?.reason ?? 'Uygulanacak geçerli konu işlemi yok.';
      if (args.mode === 'dry_run') {
        return {
          text: `Önizleme (dry_run): ${reason}`,
          structured: { mode: args.mode, card: null, results, diff, warnings },
        };
      }
      throw new McpToolError('EMPTY_PLAN', reason, { details: { results, warnings } });
    }

    const ops: Record<string, unknown> = {
      ...(opsCreate.length > 0 ? { create: opsCreate } : {}),
      ...(opsUpdate.length > 0 ? { update: opsUpdate } : {}),
      ...(opsMark.length > 0 ? { mark_not_covered: opsMark } : {}),
      ...(opsMerge.length > 0 ? { merge: opsMerge } : {}),
      ...(opsDelete.length > 0 ? { delete: opsDelete } : {}),
    };
    const label = lines.length === 1 ? lines[0]!.text.slice(0, 120) : `Konu düzenlemesi (${totalOps} işlem)`;

    const handleView = args.mode === 'apply' ? ctx.handles : ctx.handles.clone();
    for (const meta of createdMeta) {
      const h = handleView.of('K', meta.id);
      if (results[meta.resultIndex]) {
        results[meta.resultIndex] = { ...results[meta.resultIndex]!, handle: h };
      }
    }

    if (args.mode === 'dry_run') {
      const text = [
        `Önizleme (dry_run, hiçbir şey yazılmadı · ${totalOps} işlem):`,
        ...lines.map((l) => `- ${l.text}`),
        diff.length > 0 ? formatTaskDiff(diff) : '',
        formatItemResults(results),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return { text, structured: { mode: 'dry_run', card: null, results, diff, warnings } };
    }

    if (args.mode === 'propose') {
      const cardId = ctx.answer.nextCardId('topics');
      ctx.answer.addCard({
        type: 'change_set',
        id: cardId,
        status: 'proposed',
        label,
        lines: lines.slice(0, 100),
        dailyLogId: null,
        undoBatchId: null,
        proposal: null,
        batchProposal: { kind: 'manage_topics', label, ops: ops as BatchProposal['ops'] },
        error: null,
      });
      const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
      const text = [
        `Öneri kartı gösterildi, henüz uygulanmadı (${totalOps} işlem):`,
        ...lines.map((l) => `- ${l.text}`),
        diff.length > 0 ? formatTaskDiff(diff) : '',
        formatItemResults(results),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return {
        text,
        summary: `${label} — öneri; kartta Uygula ile yapılır.`,
        structured: { mode: 'propose', card: cardRef, results, diff, warnings },
      };
    }

    const { data: batchData, error: rpcErr } = await ctx.user.rpc('apply_topic_course_batch', {
      p_kind: 'manage_topics',
      p_label: label,
      p_actor: deps.session.actorKind,
      p_ops: ops as Json,
    });
    if (rpcErr) throw new HttpError('conflict', rpcErr.message, { cause: rpcErr });
    const batchId = extractBatchId(batchData);
    const cardId = ctx.answer.nextCardId('topics');
    ctx.answer.addCard({
      type: 'change_set',
      id: cardId,
      status: 'applied',
      label,
      lines: lines.slice(0, 100),
      dailyLogId: null,
      undoBatchId: batchId,
      proposal: null,
      batchProposal: null,
      error: null,
    });
    for (const family of ['tasks', 'topics', 'courses', 'exams'] as const) ctx.invalidate.add(family);
    const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
    const text = [
      `Uygulandı (${totalOps} işlem); karttaki "Geri al" hepsini geri alır:`,
      ...lines.map((l) => `- ${l.text}`),
      diff.length > 0 ? formatTaskDiff(diff) : '',
      formatItemResults(results),
      ...warnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      text,
      summary: `${label} — uygulandı; kartta Geri al var.`,
      structured: { mode: 'apply', card: cardRef, undoBatchId: batchId, results, diff, warnings },
    };
  },
});

const manageCourses = tool({
  name: 'manage_courses',
  description:
    'Archive or restore courses in one atomic undoable batch (undo_batches; undoable via press_card_button undo or History). ' +
    'Archived courses keep all data and study-time history, but their topics, tasks and exams are excluded from get_state, ' +
    'weekly/daily planners, due-review generation and the school radar. Both archive and restore accept a course handle (D…) ' +
    'or exact course code/name (useful when restoring a course not listed in get_state). Supports mode: apply | propose | dry_run. ' +
    'Do NOT use this to edit topics inside a course (use manage_topics).',
  input: z.object({
    mode: z.enum(['apply', 'propose', 'dry_run']).default('apply'),
    archive: z.array(z.string().trim().min(1).max(120)).max(20).optional().describe('Course handles (D…) or exact course names/codes to archive.'),
    restore: z.array(z.string().trim().min(1).max(120)).max(20).optional().describe('Course handles (D…) or exact course names/codes to restore from archive.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Dersleri yönet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : '📦 Ders arşivi',
      `Dersler: ${args.archive?.length ?? 0} arşivle, ${args.restore?.length ?? 0} geri getir`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps } = scope;
    const toArchive = args.archive ?? [];
    const toRestore = args.restore ?? [];
    if (toArchive.length + toRestore.length === 0) {
      throw new McpToolError('INVALID_PARAMS', 'En az bir archive veya restore dersi verilmelidir.');
    }

    const { data: allCourses, error: cErr } = await ctx.user
      .from('courses')
      .select('id, name, code, archived_at');
    if (cErr) throw dbError('load courses', cErr);

    const byId = new Map(allCourses.map((c) => [c.id, c]));
    const resolveCourse = (ref: string) => {
      const byHandle = ctx.handles.idOf(ref, 'D');
      if (byHandle && byId.has(byHandle)) return byId.get(byHandle)!;
      const needle = ref.trim().toLocaleLowerCase('tr');
      return (
        allCourses.find(
          (c) =>
            (c.code && c.code.trim().toLocaleLowerCase('tr') === needle) ||
            c.name.trim().toLocaleLowerCase('tr') === needle,
        ) ?? null
      );
    };

    const archiveIds: string[] = [];
    const restoreIds: string[] = [];
    const results: ItemResult[] = [];
    const warnings: string[] = [];
    const lines: CheckinChange[] = [];

    for (let i = 0; i < toArchive.length; i++) {
      const ref = toArchive[i]!;
      const course = resolveCourse(ref);
      if (!course) {
        results.push({ index: i, input: `archive[${i}] ${ref}`, status: 'rejected', reason: `${ref} dersi bulunamadı.` });
        continue;
      }
      const h = ctx.handles.of('D', course.id);
      if (course.archived_at !== null) {
        results.push({ index: i, input: `archive[${i}] ${ref}`, status: 'skipped', handle: h, reason: 'Ders zaten arşivlenmiş.' });
        continue;
      }
      if (!archiveIds.includes(course.id)) {
        archiveIds.push(course.id);
        lines.push({ kind: 'edited', text: `"${course.name}" dersi arşivlendi` });
      }
      results.push({ index: i, input: `archive[${i}] ${ref}`, status: 'applied', handle: h });
    }

    for (let i = 0; i < toRestore.length; i++) {
      const ref = toRestore[i]!;
      const course = resolveCourse(ref);
      if (!course) {
        results.push({ index: i, input: `restore[${i}] ${ref}`, status: 'rejected', reason: `${ref} dersi bulunamadı.` });
        continue;
      }
      if (archiveIds.includes(course.id)) {
        throw new McpToolError('INVALID_PARAMS', `"${course.name}" hem archive hem restore listesinde olamaz.`);
      }
      const h = ctx.handles.of('D', course.id);
      if (course.archived_at === null) {
        results.push({ index: i, input: `restore[${i}] ${ref}`, status: 'skipped', handle: h, reason: 'Ders zaten aktif.' });
        continue;
      }
      if (!restoreIds.includes(course.id)) {
        restoreIds.push(course.id);
        lines.push({ kind: 'edited', text: `"${course.name}" dersi arşivden çıkarıldı` });
      }
      results.push({ index: i, input: `restore[${i}] ${ref}`, status: 'applied', handle: h });
    }

    const totalOps = archiveIds.length + restoreIds.length;
    if (totalOps === 0) {
      const reason = results.find((r) => r.status !== 'applied' && r.reason)?.reason ?? 'Değişecek ders bulunamadı.';
      if (args.mode === 'dry_run') {
        return {
          text: `Önizleme (dry_run): ${reason}`,
          structured: { mode: 'dry_run', card: null, results, diff: [], warnings },
        };
      }
      throw new McpToolError('EMPTY_PLAN', reason, { details: { results, warnings } });
    }

    const ops: Record<string, unknown> = {
      ...(archiveIds.length > 0 ? { archive: archiveIds } : {}),
      ...(restoreIds.length > 0 ? { restore: restoreIds } : {}),
    };
    const label = lines.length === 1 ? lines[0]!.text.slice(0, 120) : `Ders arşivi (${totalOps} ders)`;

    if (args.mode === 'dry_run') {
      const text = [
        `Önizleme (dry_run, hiçbir şey yazılmadı · ${totalOps} ders):`,
        ...lines.map((l) => `- ${l.text}`),
        formatItemResults(results),
      ]
        .filter(Boolean)
        .join('\n\n');
      return { text, structured: { mode: 'dry_run', card: null, results, diff: [], warnings } };
    }

    if (args.mode === 'propose') {
      const cardId = ctx.answer.nextCardId('courses');
      ctx.answer.addCard({
        type: 'change_set',
        id: cardId,
        status: 'proposed',
        label,
        lines: lines.slice(0, 100),
        dailyLogId: null,
        undoBatchId: null,
        proposal: null,
        batchProposal: { kind: 'manage_courses', label, ops: ops as BatchProposal['ops'] },
        error: null,
      });
      const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
      return {
        text: [`Öneri kartı gösterildi, henüz uygulanmadı:`, ...lines.map((l) => `- ${l.text}`), formatItemResults(results)]
          .filter(Boolean)
          .join('\n\n'),
        summary: `${label} — öneri; kartta Uygula ile yapılır.`,
        structured: { mode: 'propose', card: cardRef, results, diff: [], warnings },
      };
    }

    const { data: batchData, error: rpcErr } = await ctx.user.rpc('apply_topic_course_batch', {
      p_kind: 'manage_courses',
      p_label: label,
      p_actor: deps.session.actorKind,
      p_ops: ops as Json,
    });
    if (rpcErr) throw new HttpError('conflict', rpcErr.message, { cause: rpcErr });
    const batchId = extractBatchId(batchData);
    const cardId = ctx.answer.nextCardId('courses');
    ctx.answer.addCard({
      type: 'change_set',
      id: cardId,
      status: 'applied',
      label,
      lines: lines.slice(0, 100),
      dailyLogId: null,
      undoBatchId: batchId,
      proposal: null,
      batchProposal: null,
      error: null,
    });
    for (const family of ['courses', 'topics', 'tasks', 'exams'] as const) ctx.invalidate.add(family);
    const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
    return {
      text: [
        `Uygulandı (${totalOps} ders); karttaki "Geri al" hepsini geri alır:`,
        ...lines.map((l) => `- ${l.text}`),
        formatItemResults(results),
      ]
        .filter(Boolean)
        .join('\n\n'),
      summary: `${label} — uygulandı; kartta Geri al var.`,
      structured: { mode: 'apply', card: cardRef, undoBatchId: batchId, results, diff: [], warnings },
    };
  },
});

export const EXAM_TOPIC_TOOLS: readonly ToolDef[] = [
  manageExams,
  dailyNote,
  manageTopics,
  manageCourses,
] as ToolDef[];
