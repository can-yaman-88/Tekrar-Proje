// POST /functions/v1/daily-checkin  { dailyLogId, review?, approve? }
//
// 1. Authenticate the caller and claim the pending daily_log (idempotent).
// 2. Load the student's open tasks and topics (RLS-scoped).
// 3. Two LLM readers in parallel — what happened, and what should change —
//    each Zod-validated (salvaged item by item if one part is malformed),
//    merged, with short handles turned back into ids. A message starting with
//    "/" is a command instead: one reader, the student's whole state (every
//    topic's place in its loop, the coming days, the timetable), and study
//    work chosen from it — held to the loop by the planner.
// 4. With files and `review`: the changes go back as a list, nothing is
//    applied, and the student's approval (`approve`) runs 5–8 (process.ts).
// 5. Deterministic planner → status changes, SM-2 reviews, rescheduled tasks.
// 6. Persist everything in one transaction via public.apply_daily_checkin.
// 7. Keep a copy of each attached file on the task or topic it belongs to.
// 8. Describe the changes and answer the report's questions from the new plan.
import { logChangeEvent } from '../_shared/change-events.ts';
import {
  CheckinCommandSchema,
  type CheckinExtraction,
  CheckinPlanSchema,
  CheckinProgressSchema,
  DailyCheckinRequestSchema,
} from '../_shared/contracts/daily-checkin.contract.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { type Env, getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, type Logger, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import { processReport, type ReadInput, type ReportReading } from './process.ts';
import { buildUserPrompt, commandPrompt, PLAN_PROMPT, progressPrompt } from './prompt.ts';
import { CheckinRepository, type ClaimedLog } from './repository.ts';
import { salvageWith } from './salvage.ts';

/** A command reports nothing done: the progress half of the extraction stays empty. */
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

/** The model's reading of a report and its files, in real ids. */
async function readReport({
  context,
  attachments,
  state,
  command,
  claimed,
  env,
  service,
  userId,
  log,
}: ReadInput & { claimed: ClaimedLog; env: Env; service: TypedClient; userId: string; log: Logger }): Promise<ReportReading> {
  const settings = await readUserLlmSettings(service, userId);
  const llm = createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
  const { prompt, aliases } = buildUserPrompt({
    logDate: claimed.logDate,
    report: claimed.rawText,
    ...context,
    documents: attachments.documents,
    imageCount: attachments.images.length,
    files: attachments.files,
    state,
  });
  const startedAt = performance.now();
  let model: string;
  let extraction: CheckinExtraction;
  if (command) {
    const answer = await llm.generateStructured({
      system: commandPrompt(context.studyStyle, isModuleOpen(context.hiddenModules, 'spaced_review')),
      user: prompt,
      images: attachments.images,
      schema: CheckinCommandSchema,
      schemaName: 'checkin_command',
      salvage: salvageWith(CheckinCommandSchema),
      maxOutputTokens: Math.round((env.LLM_MAX_OUTPUT_TOKENS * 3) / 4),
    });
    model = answer.model;
    extraction = aliases.resolve({ ...NO_PROGRESS, ...answer.data });
  } else {
    // Two readers of the same report, at the same time: half the schema and
    // only their own rules each (see CheckinProgressSchema).
    const [progress, changes] = await Promise.all([
      llm.generateStructured({
        system: progressPrompt(context.studyStyle),
        user: prompt,
        images: attachments.images,
        schema: CheckinProgressSchema,
        schemaName: 'checkin_progress',
        salvage: salvageWith(CheckinProgressSchema),
        // Each reader reserves only its share. OpenRouter holds the whole
        // output limit against the balance before answering, and two full
        // reservations refused reports that would have cost cents.
        maxOutputTokens: Math.round((env.LLM_MAX_OUTPUT_TOKENS * 3) / 8),
      }),
      llm.generateStructured({
        system: PLAN_PROMPT,
        user: prompt,
        images: attachments.images,
        schema: CheckinPlanSchema,
        schemaName: 'checkin_plan',
        salvage: salvageWith(CheckinPlanSchema),
        // The larger share: "tüm görevleri İngilizce yap" writes a title per task.
        maxOutputTokens: Math.round((env.LLM_MAX_OUTPUT_TOKENS * 3) / 4),
      }),
    ]);
    model = progress.model;
    // The models spoke in handles ("T12"); from here on everything is real ids.
    extraction = aliases.resolve({ studySteps: [], ...progress.data, ...changes.data });
  }
  log.info('extracted', {
    provider: llm.name,
    model,
    command,
    studySteps: extraction.studySteps.length,
    ms: Math.round(performance.now() - startedAt),
    outcomes: extraction.taskOutcomes.length,
    struggles: extraction.topicStruggles.length,
    attachmentTasks: extraction.attachmentTasks.length,
    placements: extraction.attachmentPlacements.length,
    plannedWork: extraction.plannedWork.length,
    removals: extraction.taskRemovals.length,
    clearances: extraction.dayClearances.length,
    dayTargets: extraction.dayTargets.length,
    bulk: extraction.bulkOutcomes.length,
    dayLoads: extraction.dayLoads.length,
    holds: extraction.courseHolds.length,
    questions: extraction.infoRequests.length,
    edits: extraction.taskEdits.length,
    groups: extraction.taskGroups.length,
    examChanges: extraction.examChanges.length,
    extraWork: extraction.extraWork.length,
    examResults: extraction.examResults.length,
    examPlans: extraction.examPlans.length,
    priorities: extraction.priorities.length,
    reminders: extraction.reminders.length,
    undo: extraction.undoPreviousReport,
  });
  return { model, extraction };
}

Deno.serve(
  createHandler('daily-checkin', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const { dailyLogId, review, approve } = DailyCheckinRequestSchema.parse(await readJson(req));
    const repo = new CheckinRepository(service, userClient, userId);
    // Before the claim: an answer to a list that is gone leaves the report as it is.
    const waiting = review || approve ? await repo.waitingPreview(dailyLogId) : null;
    if (approve && !waiting) {
      throw new HttpError('conflict', 'Bu listenin süresi geçmiş ya da liste değişmiş. Değerlendirmeyi yeniden gönder; plana hiçbir şey yazılmadı.');
    }
    // Asked again (a dropped connection, another tab): the list is ready, the model is not asked twice.
    // An approval of a list that has since been replaced gets the one that stands now.
    if (waiting && !approve) return jsonResponse(waiting.preview);
    if (waiting && waiting.preview.version !== approve) return jsonResponse({ ...waiting.preview, renewed: true });
    // Before the claim too: a refused call leaves the log pending, ready to retry. An approval asks the model nothing.
    if (!approve) await enforceRateLimit(service, userId, 'checkin');

    const claimed = await repo.claim(dailyLogId);
    log.info('claimed', { dailyLogId, userId, review, approving: approve !== undefined });

    try {
      const outcome = await processReport({
        repo,
        claimed,
        review,
        approved: approve ? waiting : null,
        read: (input) => readReport({ ...input, claimed, env, service, userId, log }),
        log,
      });
      if (outcome.kind === 'held') {
        log.info('held_for_approval', { changes: outcome.preview.changes.length, renewed: outcome.preview.renewed });
        return jsonResponse(outcome.preview);
      }
      const { response, plan, applied } = outcome;
      await logChangeEvent(service, {
        userId,
        actor: 'student',
        kind: 'checkin_submitted',
        summary: plan.summary || 'Günlük değerlendirme gönderildi',
        rowRefs: [
          ...plan.taskUpdates.map((u) => ({ prefix: 'T', id: u.task_id })),
          ...applied.createdTaskIds.map((id) => ({ prefix: 'T', id })),
          ...applied.movedTaskIds.map((id) => ({ prefix: 'T', id })),
          ...applied.removedTaskIds.map((id) => ({ prefix: 'T', id })),
        ],
        meta: { dailyLogId: claimed.id, logDate: claimed.logDate },
      });
      return jsonResponse(response);
    } catch (error) {
      const publicError =
        error instanceof HttpError ? error : error instanceof LlmError ? error.toHttpError() : null;
      await repo.markFailed(claimed.id, publicError?.message ?? 'Processing failed. Please retry.');
      throw error;
    }
  }),
);
