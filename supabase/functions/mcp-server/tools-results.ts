// Task results and narrative check-in tools for outside AIs (SARTNAME §1.1):
//   - record_task_results: structured outcomes, scores, notes, optional study time
//   - checkin: free-text daily report / "/" command through daily-checkin's two readers
//
// Both run through the check-in engine (dryRun / applyRun) so SM-2 scheduling,
// score_passed, undoable cards, TaskDiff[] and actor attribution stay uniform.
import { z } from 'zod';
import { logChangeEvent } from '../_shared/change-events.ts';
import { type CheckinProposal, EMPTY_CHECKIN_PROPOSAL } from '../_shared/contracts/assistant.contract.ts';
import {
  CheckinCommandSchema,
  type CheckinExtraction,
  CheckinPlanSchema,
  CheckinProgressSchema,
} from '../_shared/contracts/daily-checkin.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { diffInDays } from '../_shared/domain/dates.ts';
import { HttpError } from '../_shared/errors.ts';
import { createLlmProvider, type LlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import {
  applyRun,
  dryRun,
  planChangesAnything,
  previewLogTimeItems,
  type LogTimeItem,
  type TaskOutcome,
} from '../assistant-chat/tools/checkin-engine.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { buildTaskDiff, formatTaskDiff } from '../assistant-chat/tools/task-diff.ts';
import type { CommandState } from '../daily-checkin/planner.ts';
import { buildUserPrompt, commandPrompt, PLAN_PROMPT, progressPrompt } from '../daily-checkin/prompt.ts';
import { type CheckinContext, CheckinRepository } from '../daily-checkin/repository.ts';
import { salvageWith } from '../daily-checkin/salvage.ts';
import { resolveDayParam } from './dates.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import { basePlan, dayField, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';

const NO_PROGRESS = {
  taskOutcomes: [],
  bulkOutcomes: [],
  topicStruggles: [],
  unmatchedMentions: [],
  advancedMaterialTopics: [],
  timeLogs: [],
  mistakeResolutions: [],
  extraWork: [],
  examResults: [],
  attachmentPlacements: [],
} satisfies Partial<CheckinExtraction>;

/** Identifies which candidate task ids are group parents (have at least one child step). */
export function findGroupTaskIds(
  taskIds: readonly string[],
  childRows: readonly { parent_task_id: string | null }[],
): Set<string> {
  const requested = new Set(taskIds);
  const parents = new Set<string>();
  for (const row of childRows) {
    if (row.parent_task_id !== null && requested.has(row.parent_task_id)) {
      parents.add(row.parent_task_id);
    }
  }
  return parents;
}

/**
 * Runs daily-checkin's exact extraction pipeline (single command reader for "/"
 * or parallel progress+plan readers for narrative reports). Pure w.r.t. the LLM
 * provider so unit tests can inject a stub provider.
 */
export async function runCheckinExtraction(input: {
  llm: LlmProvider;
  logDate: IsoDate;
  report: string;
  context: CheckinContext;
  commandState: CommandState | null;
  maxOutputTokens: number;
}): Promise<{ extraction: CheckinExtraction; model: string }> {
  const { llm, logDate, report, context, commandState, maxOutputTokens } = input;
  const command = report.trimStart().startsWith('/');
  const { prompt, aliases } = buildUserPrompt({
    logDate,
    report,
    ...context,
    documents: [],
    imageCount: 0,
    files: [],
    state: commandState,
  });

  if (command) {
    const answer = await llm.generateStructured({
      system: commandPrompt(context.studyStyle, isModuleOpen(context.hiddenModules, 'spaced_review')),
      user: prompt,
      schema: CheckinCommandSchema,
      schemaName: 'checkin_command',
      salvage: salvageWith(CheckinCommandSchema),
      maxOutputTokens: Math.round((maxOutputTokens * 3) / 4),
    });
    return {
      model: answer.model,
      extraction: aliases.resolve({ ...NO_PROGRESS, ...answer.data }),
    };
  }

  const [progress, changes] = await Promise.all([
    llm.generateStructured({
      system: progressPrompt(context.studyStyle),
      user: prompt,
      schema: CheckinProgressSchema,
      schemaName: 'checkin_progress',
      salvage: salvageWith(CheckinProgressSchema),
      maxOutputTokens: Math.round((maxOutputTokens * 3) / 8),
    }),
    llm.generateStructured({
      system: PLAN_PROMPT,
      user: prompt,
      schema: CheckinPlanSchema,
      schemaName: 'checkin_plan',
      salvage: salvageWith(CheckinPlanSchema),
      maxOutputTokens: Math.round((maxOutputTokens * 3) / 4),
    }),
  ]);
  return {
    model: progress.model,
    extraction: aliases.resolve({ studySteps: [], ...progress.data, ...changes.data }),
  };
}

function summarizeExtraction(extraction: CheckinExtraction) {
  return {
    summary: extraction.summary,
    taskOutcomes: extraction.taskOutcomes.length,
    bulkOutcomes: extraction.bulkOutcomes.length,
    topicStruggles: extraction.topicStruggles.length,
    taskReschedules: extraction.taskReschedules.length,
    taskRemovals: extraction.taskRemovals.length,
    plannedWork: extraction.plannedWork.length,
    studySteps: extraction.studySteps.length,
    dayClearances: extraction.dayClearances.length,
    dayLoads: extraction.dayLoads.length,
    courseHolds: extraction.courseHolds.length,
    examChanges: extraction.examChanges.length,
    examResults: extraction.examResults.length,
    mistakeResolutions: extraction.mistakeResolutions.length,
    extraWork: extraction.extraWork.length,
  };
}

const OUTCOME_TO_CHECKIN = {
  done: 'completed',
  partial: 'partial',
  not_attempted: 'not_attempted',
} as const;

const recordTaskResults = tool({
  name: 'record_task_results',
  description:
    "Record task outcomes (done, partial, not_attempted), accuracy scores (e.g. 7/10 or 0/5), task notes, and optional study time " +
    `through ${APP_NAME}'s check-in planner (SM-2 review scheduling, score pass/fail, undoable card, full TaskDiff). Use this when the ` +
    'student reports finishing, partially completing, or scoring specific tasks (T…). Scores below 60% close the task as failed ' +
    '(score_passed=false) and schedule a short SM-2 interval. Do NOT pass a group parent card — pass one of its child steps ' +
    '(returns TASK_IS_GROUP). Do NOT use this for free-text daily reports (use checkin) or for moving/adding tasks (use change_tasks).',
  input: z.object({
    mode: z
      .enum(['apply', 'propose', 'dry_run'])
      .default('apply')
      .describe('apply: persist now with an undoable card. propose: preview card the student applies. dry_run: exact TaskDiff with zero writes and no card.'),
    label: z.string().trim().min(2).max(120).optional().describe('Short Turkish title for the change card.'),
    results: z
      .array(
        z.object({
          task: handle('Task handle (T…) from get_state or search. Must be a single task or a step, never a group card.'),
          outcome: z.enum(['done', 'partial', 'not_attempted']).describe('done: completed, partial: in progress, not_attempted: did not start.'),
          score: z
            .object({
              got: z.number().int().min(0).describe('Correct answers / points earned.'),
              max: z.number().int().min(1).describe('Total questions / maximum points.'),
            })
            .optional()
            .describe('Optional accuracy score; below 60% marks score_passed=false with a 1-day SM-2 interval.'),
          minutes: z.number().int().min(1).max(720).optional().describe('Actual study minutes spent on this task.'),
          logTime: z
            .boolean()
            .optional()
            .describe('true: also log `minutes` to study time via log_study_time (guarded against same-day double counting; undone by card undo).'),
          day: dayField('Day the work happened (daysAhead <= 0 or YYYY-MM-DD, default today).').optional(),
          note: z.string().trim().min(1).max(2000).optional().describe('Short note to save on the task.'),
          attempt: z.string().max(120).optional().describe('Optional attempt reference.'),
        }),
      )
      .min(1)
      .max(30),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Görev sonucu kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : (args.label ?? 'Görev sonuçları'),
      args.label ?? `Görev sonucu (${args.results.length})`,
      args.label ?? '',
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    const resolvedEntries: {
      index: number;
      handle: string;
      taskId: string | null;
      day: IsoDate;
      item: (typeof args.results)[number];
    }[] = [];

    for (let i = 0; i < args.results.length; i++) {
      const item = args.results[i]!;
      if (item.score && item.score.got > item.score.max) {
        throw new McpToolError('INVALID_PARAMS', 'Doğru sayısı (got) toplam sorudan (max) büyük olamaz.', {
          details: { index: i, task: item.task, score: item.score },
        });
      }
      if (item.logTime && item.minutes === undefined) {
        throw new McpToolError('INVALID_PARAMS', 'logTime: true için minutes (dakika) zorunludur.', {
          details: { index: i, task: item.task },
        });
      }
      const day = resolveDayParam(item.day, today, { minDays: -30, maxDays: 0, field: 'day' });
      const taskId = ctx.handles.idOf(item.task, 'T');
      resolvedEntries.push({ index: i, handle: item.task, taskId, day, item });
    }

    const validIds = [...new Set(resolvedEntries.flatMap((e) => (e.taskId ? [e.taskId] : [])))];
    if (validIds.length === 0) {
      const missing = resolvedEntries.map((e) => e.handle).join(', ');
      throw new McpToolError('NOT_FOUND', `Görev bulunamadı (${missing}): get_state ile güncel tutamacı al.`, {
        details: { missing: resolvedEntries.map((e) => e.handle) },
      });
    }

    // Verify rows exist and reject group parents (TASK_IS_GROUP).
    const [existingRows, childRows] = await Promise.all([
      ctx.user.from('tasks').select('id, title, status').in('id', validIds),
      ctx.user.from('tasks').select('id, parent_task_id, title').in('parent_task_id', validIds),
    ]);
    if (existingRows.error) throw new HttpError('internal', 'Database error during load tasks.', { cause: existingRows.error });
    if (childRows.error) throw new HttpError('internal', 'Database error during load child steps.', { cause: childRows.error });

    const existingById = new Map(existingRows.data.map((r) => [r.id, r]));
    const groupIds = findGroupTaskIds(validIds, childRows.data);
    for (const entry of resolvedEntries) {
      if (entry.taskId && groupIds.has(entry.taskId)) {
        const steps = childRows.data
          .filter((c) => c.parent_task_id === entry.taskId)
          .map((c) => ({ task: ctx.handles.of('T', c.id), title: c.title }));
        throw new McpToolError(
          'TASK_IS_GROUP',
          `${entry.handle} bir grup kartı; sonucu tek tek adımlarından birine yaz.`,
          { details: { task: entry.handle, steps } },
        );
      }
    }

    const outcomes: TaskOutcome[] = [];
    const taskNotes: { taskId: string; body: string }[] = [];
    const logTimeItems: LogTimeItem[] = [];
    const missingIndexes = new Set<number>();

    for (const entry of resolvedEntries) {
      if (!entry.taskId || !existingById.has(entry.taskId)) {
        missingIndexes.add(entry.index);
        continue;
      }
      const existing = existingById.get(entry.taskId)!;
      const daysAgoRaw = diffInDays(entry.day, today);
      outcomes.push({
        taskId: entry.taskId,
        outcome: OUTCOME_TO_CHECKIN[entry.item.outcome],
        problemsSolved: entry.item.score ? entry.item.score.max : null,
        correctCount: entry.item.score ? entry.item.score.got : null,
        daysAgo: daysAgoRaw > 0 ? daysAgoRaw : null,
        correctsEarlierReport: existing.status === 'completed' || existing.status === 'failed',
        confidence: null,
        weakConcept: null,
        weakResolved: false,
        weakDetail: null,
        weakConcrete: false,
      });
      if (entry.item.note) taskNotes.push({ taskId: entry.taskId, body: entry.item.note });
      if (entry.item.logTime && entry.item.minutes !== undefined) {
        logTimeItems.push({ taskId: entry.taskId, minutes: entry.item.minutes, day: entry.day });
      }
    }

    if (outcomes.length === 0) {
      throw new McpToolError('NOT_FOUND', 'Verilen görev tutamaçlarının hiçbiri bulunamadı.', {
        details: { missing: resolvedEntries.map((e) => e.handle) },
      });
    }

    const firstTitle = existingById.get(outcomes[0]!.taskId)?.title ?? 'Görev';
    const label = (args.label ?? (outcomes.length === 1 ? `Sonuç: ${firstTitle}` : `${outcomes.length} görev sonucu`)).slice(0, 120);
    const proposal: CheckinProposal = {
      ...EMPTY_CHECKIN_PROPOSAL,
      outcomes,
      ...(taskNotes.length > 0 ? { taskNotes } : {}),
      ...(logTimeItems.length > 0 ? { logTimeItems } : {}),
    };
    const engineDeps = { service: ctx.service, user: ctx.user, userId: ctx.userId };

    const buildResults = (
      updatedIds: ReadonlySet<string>,
      notedIds: ReadonlySet<string>,
      loggedTimeIds: ReadonlySet<string>,
      skippedTimeIds: ReadonlySet<string>,
    ): ItemResult[] =>
      resolvedEntries.map((entry): ItemResult => {
        if (missingIndexes.has(entry.index) || !entry.taskId) {
          return { index: entry.index, input: entry.handle, status: 'rejected', reason: 'Görev tutamacı bulunamadı.' };
        }
        const didUpdate = updatedIds.has(entry.taskId) || notedIds.has(entry.taskId) || loggedTimeIds.has(entry.taskId);
        if (!didUpdate) {
          return {
            index: entry.index,
            input: entry.handle,
            status: 'skipped',
            handle: entry.handle,
            reason: 'Görevde değişiklik gerekmedi (aynı durumda olabilir).',
          };
        }
        const notes: string[] = [];
        if (entry.item.score) {
          const passed = entry.item.score.got / entry.item.score.max >= 0.6;
          notes.push(`${entry.item.score.got}/${entry.item.score.max}${passed ? '' : ' (başarısız)'}`);
        }
        if (loggedTimeIds.has(entry.taskId)) notes.push(`${entry.item.minutes} dk süre kaydedildi`);
        if (skippedTimeIds.has(entry.taskId)) notes.push('süre zaten kayıtlıydı (atlandı)');
        return {
          index: entry.index,
          input: entry.handle,
          status: 'applied',
          handle: entry.handle,
          ...(notes.length > 0 ? { reason: notes.join(' · ') } : {}),
        };
      });

    if (args.mode === 'dry_run') {
      const run = await dryRun(engineDeps, today, proposal, label);
      const timePreview = await previewLogTimeItems(engineDeps, today, logTimeItems, run.tasks);
      const diff = buildTaskDiff(run.plan, run.tasks, ctx.handles.clone());
      const warnings = [...run.plan.notes, ...timePreview.warnings];
      const results = buildResults(
        new Set(run.plan.taskUpdates.map((u) => u.task_id)),
        new Set(run.plan.taskNotes.map((n) => n.task_id)),
        new Set(timePreview.loggedTaskIds),
        new Set(timePreview.skippedTaskIds),
      );
      const text = [
        `Önizleme (dry_run, hiçbir şey yazılmadı · ${diff.length} değişiklik):`,
        formatTaskDiff(diff),
        formatItemResults(results),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return {
        text,
        structured: { mode: 'dry_run', diff, results, warnings },
      };
    }

    if (args.mode === 'propose') {
      const run = await dryRun(engineDeps, today, proposal, label);
      const timePreview = await previewLogTimeItems(engineDeps, today, logTimeItems, run.tasks);
      const warnings = [...run.plan.notes, ...timePreview.warnings];
      const results = buildResults(
        new Set(run.plan.taskUpdates.map((u) => u.task_id)),
        new Set(run.plan.taskNotes.map((n) => n.task_id)),
        new Set(timePreview.loggedTaskIds),
        new Set(timePreview.skippedTaskIds),
      );
      if (!planChangesAnything(run.plan) && timePreview.loggedTaskIds.length === 0) {
        throw new McpToolError('EMPTY_PLAN', warnings[0] ?? 'Kaydedilecek bir görev sonucu bulunmadı.', {
          details: { results, warnings },
        });
      }
      const diff = buildTaskDiff(run.plan, run.tasks, ctx.handles.clone());
      const cardId = ctx.answer.nextCardId('changes');
      ctx.answer.addCard({
        type: 'change_set',
        id: cardId,
        status: 'proposed',
        label,
        lines: run.lines.slice(0, 100),
        dailyLogId: null,
        proposal: { reportDate: today, changes: proposal },
        error: null,
      });
      const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
      const text = [
        `Öneri kartı hazırlandı (${diff.length} değişiklik); kartta Uygula ile işlenir:`,
        formatTaskDiff(diff),
        formatItemResults(results),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return {
        text,
        summary: `${label} — öneri kartı hazır.`,
        structured: { mode: 'propose', card: cardRef, diff, results, warnings },
      };
    }

    // apply
    const preRun = await dryRun(engineDeps, today, proposal, label);
    const timePreview = await previewLogTimeItems(engineDeps, today, logTimeItems, preRun.tasks);
    if (!planChangesAnything(preRun.plan) && timePreview.loggedTaskIds.length === 0) {
      const warnings = [...preRun.plan.notes, ...timePreview.warnings];
      const results = buildResults(new Set(), new Set(), new Set(), new Set(timePreview.skippedTaskIds));
      throw new McpToolError('EMPTY_PLAN', warnings[0] ?? 'Kaydedilecek bir görev sonucu bulunmadı.', {
        details: { results, warnings },
      });
    }

    const applied = await applyRun(
      { ...engineDeps, model: `🔌 ${deps.connection.name}`, actor: deps.session.actorKind },
      today,
      proposal,
      label,
    );
    const diff = buildTaskDiff(applied.plan, applied.tasks, ctx.handles);
    const warnings = [...applied.plan.notes, ...(applied.logTime?.warnings ?? [])];
    const results = buildResults(
      new Set(applied.plan.taskUpdates.map((u) => u.task_id)),
      new Set(applied.plan.taskNotes.map((n) => n.task_id)),
      new Set(applied.logTime?.loggedTaskIds ?? []),
      new Set(applied.logTime?.skippedTaskIds ?? []),
    );
    const cardId = ctx.answer.nextCardId('changes');
    ctx.answer.addCard({
      type: 'change_set',
      id: cardId,
      status: 'applied',
      label,
      lines: applied.lines.slice(0, 100),
      dailyLogId: applied.dailyLogId,
      proposal: null,
      error: null,
    });
    for (const family of ['tasks', 'checkins', 'capacity', 'topics'] as const) ctx.invalidate.add(family);
    const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
    const text = [
      `Görev sonuçları kaydedildi (${diff.length} değişiklik); kartındaki "Geri al" hepsini (süre kaydı dahil) geri alır:`,
      formatTaskDiff(diff),
      formatItemResults(results),
      ...warnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      text,
      summary: `${label} — kaydedildi; kartta Geri al var.`,
      structured: { mode: 'apply', card: cardRef, dailyLogId: applied.dailyLogId, diff, results, warnings },
    };
  },
});

const checkin = tool({
  name: 'checkin',
  description:
    `Run ${APP_NAME}'s narrative daily check-in parser and deterministic planner on a free-text study report (or '/' command): ` +
    'extracts task outcomes, scores, struggles, mistake-book entries, reschedules, and new work, then plans them through the ' +
    "same check-in engine. Defaults to mode='propose' (preview card). Use this when the student writes an unstructured daily " +
    'summary paragraph. Prefer record_task_results when you already know exact task handles and scores (faster, deterministic, ' +
    'zero LLM cost) and change_tasks for direct schedule mutations.',
  input: z.object({
    text: z.string().trim().min(3).max(4000).describe("The student's free-text daily report or '/' command."),
    day: dayField('The report date (daysAhead <= 0 or YYYY-MM-DD, default today).').optional(),
    mode: z
      .enum(['propose', 'apply', 'dry_run'])
      .default('propose')
      .describe('propose (default): preview card the student applies. apply: persist now (undoable card). dry_run: exact TaskDiff with zero writes and no card.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Günlük değerlendirme', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      args.mode === 'dry_run' ? null : 'Günlük değerlendirme',
      `Günlük değerlendirme (${args.mode})`,
      args.text.slice(0, 500),
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    await enforceRateLimit(ctx.service, ctx.userId, 'checkin');
    const reportDate = resolveDayParam(args.day, today, { minDays: -30, maxDays: 0, field: 'day' });
    const repo = new CheckinRepository(ctx.service, ctx.user, ctx.userId);
    const context = await repo.loadContext(reportDate, args.text);
    const command = args.text.trimStart().startsWith('/');
    const commandState = command
      ? await repo.loadCommandState(reportDate, context.topics, context.exams.map((exam) => exam.id))
      : null;

    const llm = createLlmProvider(deps.env, deps.settings.model, deps.settings.apiKey, deps.settings.effort);
    const { extraction, model } = await runCheckinExtraction({
      llm,
      logDate: reportDate,
      report: args.text,
      context,
      commandState,
      maxOutputTokens: deps.env.LLM_MAX_OUTPUT_TOKENS,
    });

    const parsed = summarizeExtraction(extraction);
    const label = (extraction.summary || args.text).trim().slice(0, 120) || 'Günlük değerlendirme';
    const proposal: CheckinProposal = { ...EMPTY_CHECKIN_PROPOSAL, extraction };
    const engineDeps = { service: ctx.service, user: ctx.user, userId: ctx.userId };

    if (args.mode === 'dry_run') {
      const run = await dryRun(engineDeps, reportDate, proposal, label);
      const diff = buildTaskDiff(run.plan, run.tasks, ctx.handles.clone());
      const warnings = [...run.plan.notes];
      const text = [
        `Değerlendirme önizlemesi (dry_run, ${reportDate} · ${diff.length} değişiklik):`,
        extraction.summary ? `Özet: ${extraction.summary}` : '',
        formatTaskDiff(diff),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return {
        text,
        structured: { mode: 'dry_run', reportDate, parsed, diff, warnings },
      };
    }

    if (args.mode === 'propose') {
      const run = await dryRun(engineDeps, reportDate, proposal, label);
      const warnings = [...run.plan.notes];
      if (!planChangesAnything(run.plan)) {
        throw new McpToolError('EMPTY_PLAN', warnings[0] ?? 'Rapordan plana işlenecek bir değişiklik çıkmadı.', {
          details: { reportDate, parsed, warnings },
        });
      }
      const diff = buildTaskDiff(run.plan, run.tasks, ctx.handles.clone());
      const cardId = ctx.answer.nextCardId('changes');
      ctx.answer.addCard({
        type: 'change_set',
        id: cardId,
        status: 'proposed',
        label,
        lines: run.lines.slice(0, 100),
        dailyLogId: null,
        proposal: { reportDate, changes: proposal },
        error: null,
      });
      const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
      const text = [
        `Değerlendirme önerisi hazırlandı (${reportDate} · ${diff.length} değişiklik); kartta Uygula ile işlenir:`,
        extraction.summary ? `Özet: ${extraction.summary}` : '',
        formatTaskDiff(diff),
        ...warnings.map((w) => `Uyarı: ${w}`),
      ]
        .filter(Boolean)
        .join('\n\n');
      return {
        text,
        summary: `${label} — öneri kartı hazır.`,
        structured: { mode: 'propose', reportDate, card: cardRef, parsed, diff, warnings },
      };
    }

    // apply
    const preRun = await dryRun(engineDeps, reportDate, proposal, label);
    if (!planChangesAnything(preRun.plan)) {
      const warnings = [...preRun.plan.notes];
      throw new McpToolError('EMPTY_PLAN', warnings[0] ?? 'Rapordan plana işlenecek bir değişiklik çıkmadı.', {
        details: { reportDate, parsed, warnings },
      });
    }
    const applied = await applyRun(
      { ...engineDeps, model, actor: deps.session.actorKind },
      reportDate,
      proposal,
      label,
    );
    const diff = buildTaskDiff(applied.plan, applied.tasks, ctx.handles);
    const warnings = [...applied.plan.notes];
    // changes_since: the report itself, by whoever sent it (the tasks it touched log their own rows).
    await logChangeEvent(ctx.service, {
      userId: ctx.userId,
      actor: deps.session.actorKind,
      kind: 'checkin_submitted',
      summary: applied.plan.summary || label,
      rowRefs: applied.plan.taskUpdates.map((update) => ({ prefix: 'T', id: update.task_id })),
      meta: { dailyLogId: applied.dailyLogId, logDate: reportDate },
    });
    const cardId = ctx.answer.nextCardId('changes');
    ctx.answer.addCard({
      type: 'change_set',
      id: cardId,
      status: 'applied',
      label,
      lines: applied.lines.slice(0, 100),
      dailyLogId: applied.dailyLogId,
      proposal: null,
      error: null,
    });
    for (const family of ['tasks', 'checkins', 'capacity', 'topics', 'exams', 'mistakes'] as const) ctx.invalidate.add(family);
    const cardRef = scope.answerId ? `${scope.answerId}:${cardId}` : cardId;
    const text = [
      `Değerlendirme uygulandı (${reportDate} · ${diff.length} değişiklik); kartındaki "Geri al" hepsini geri alır:`,
      extraction.summary ? `Özet: ${extraction.summary}` : '',
      formatTaskDiff(diff),
      ...warnings.map((w) => `Uyarı: ${w}`),
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      text,
      summary: `${label} — uygulandı; kartta Geri al var.`,
      structured: { mode: 'apply', reportDate, card: cardRef, dailyLogId: applied.dailyLogId, parsed, diff, warnings },
    };
  },
});

export const RESULT_TOOLS: readonly ToolDef[] = [recordTaskResults, checkin] as ToolDef[];
