// POST /functions/v1/daily-checkin  { dailyLogId }
//
// 1. Authenticate the caller and claim the pending daily_log (idempotent).
// 2. Load the student's open tasks and topics (RLS-scoped).
// 3. Two LLM readers in parallel — what happened, and what should change —
//    each Zod-validated (salvaged item by item if one part is malformed),
//    merged, with short handles turned back into ids. A message starting with
//    "/" is a command instead: one reader, the student's whole state (every
//    topic's place in its loop, the coming days, the timetable), and study
//    work chosen from it — held to the loop by the planner.
// 4. Deterministic planner → status changes, SM-2 reviews, rescheduled tasks.
// 5. Persist everything in one transaction via public.apply_daily_checkin.
// 6. Keep a copy of each attached file on the task or topic it belongs to.
// 7. Describe the changes and answer the report's questions from the new plan.
import { logChangeEvent } from '../_shared/change-events.ts';
import {
  type CheckinChange,
  CheckinCommandSchema,
  type CheckinExtraction,
  CheckinPlanSchema,
  CheckinProgressSchema,
  DailyCheckinRequestSchema,
  type DailyCheckinResponse,
} from '../_shared/contracts/daily-checkin.contract.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { answerQuestions } from './answers.ts';
import { prepareAttachments } from './attachments.ts';
import { describePlan } from './describe.ts';
import { relativeDay } from './format.ts';
import { planCheckinEffects } from './planner.ts';
import { buildUserPrompt, commandPrompt, PLAN_PROMPT, progressPrompt } from './prompt.ts';
import { CheckinRepository, type UndoneReport } from './repository.ts';
import { salvageWith } from './salvage.ts';

/** A message that starts with "/" is a command: a request read against the whole state, not a report. */
const isCommand = (text: string): boolean => text.trimStart().startsWith('/');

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

Deno.serve(
  createHandler('daily-checkin', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const { dailyLogId } = DailyCheckinRequestSchema.parse(await readJson(req));
    // Before the claim: a refused call leaves the log pending, ready to retry.
    await enforceRateLimit(service, userId, 'checkin');

    const repo = new CheckinRepository(service, userClient, userId);
    const claimed = await repo.claim(dailyLogId);
    log.info('claimed', { dailyLogId, userId });

    try {
      const context = await repo.loadContext(claimed.logDate, claimed.rawText);
      const storedFiles = await repo.loadAttachments(claimed.id);
      const attachments = await prepareAttachments(storedFiles);
      const files = attachments.files.map((file) => ({ id: file.id, filename: file.filename }));
      if (attachments.documents.length > 0 || attachments.images.length > 0) {
        log.info('attachments', {
          documents: attachments.documents.length,
          images: attachments.images.length,
          skipped: attachments.notes.length,
        });
      }

      const settings = await readUserLlmSettings(service, userId);
      const llm = createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
      // "/" — the whole state goes with it, and one reader decides what to do.
      const command = isCommand(claimed.rawText);
      const state = command
        ? await repo.loadCommandState(
            claimed.logDate,
            context.topics,
            context.exams.map((exam) => exam.id),
          )
        : null;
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

      // "Az önceki raporu geri al" comes first: everything else in this report
      // is about the plan as it stands once that one is taken back.
      let undone: UndoneReport | null = null;
      let planContext = context;
      if (extraction.undoPreviousReport) {
        undone = await repo.undoPreviousReport(claimed.id);
        if (undone) planContext = await repo.loadContext(claimed.logDate, claimed.rawText);
      }

      // An exam's topics and readiness are read only for a report that needs
      // them — and only for exams that really are on the list.
      const knownExams = new Set(planContext.exams.map((exam) => exam.id));
      const resultExamIds = [...new Set(extraction.examResults.map((r) => r.examId))].filter((id) => knownExams.has(id));
      const planExamIds = [...new Set(extraction.examPlans.map((r) => r.examId))].filter((id) => knownExams.has(id));
      const [examTopicIds, cram] = await Promise.all([
        repo.loadExamTopics(resultExamIds),
        repo.loadCramContexts(planExamIds, claimed.logDate),
      ]);
      const listed = new Set(planContext.tasks.map((task) => task.id));
      const tasks = [...planContext.tasks, ...cram.sprintTasks.filter((task) => !listed.has(task.id))];

      // Only a report that moves work between days needs to know what the
      // student's week can hold; every other report pays nothing for the three
      // extra queries.
      const needsCapacity =
        extraction.dayClearances.length > 0 ||
        extraction.dayTargets.length > 0 ||
        extraction.taskReschedules.length > 0 ||
        extraction.dayLoads.length > 0 ||
        extraction.courseHolds.length > 0 ||
        extraction.reopenedWeekdays.length > 0 ||
        extraction.capacityWaivers.length > 0 ||
        extraction.capacityWaiverRemovals.length > 0 ||
        extraction.dayBudgets.length > 0 ||
        planExamIds.length > 0 ||
        extraction.bulkOutcomes.some((bulk) => bulk.outcome === 'not_attempted');
      const capacity = needsCapacity ? await repo.loadCapacity(claimed.logDate) : null;
      const plan = planCheckinEffects({
        logDate: claimed.logDate,
        extraction,
        ...planContext,
        tasks,
        capacityByWeekday: capacity?.capacityByWeekday,
        blockedWeekdays: capacity?.blockedWeekdays,
        uncappedDates: capacity?.uncappedDates ?? state?.days.filter((day) => day.uncapped).map((day) => day.date),
        sideReservedByDate: capacity?.sideReservedByDate,
        dateBudgets: capacity?.dateBudgets,
        noNewTopicBeforeExam: capacity?.noNewTopicBeforeExam,
        examTopicIds,
        cramContexts: cram.contexts,
        commandState: state,
        attachments: files,
      });
      if (plan.droppedReferences > 0) log.info('dropped_hallucinated_ids', { count: plan.droppedReferences });

      const applied = await repo.apply(claimed.id, model, plan);
      // The report's files, kept on the tasks and topics they belong to: after
      // the transaction, like every side record.
      const kept = await repo.fileAttachments(claimed.id, plan.attachmentFilings, storedFiles);
      const told = { ...plan, attachmentFilings: kept.filed, notes: [...plan.notes, ...kept.notes] };
      if (plan.attachmentFilings.length > 0) {
        log.info('attachments_kept', { planned: plan.attachmentFilings.length, kept: kept.filed.length });
      }

      const undoLine: CheckinChange[] = !extraction.undoPreviousReport
        ? []
        : undone
          ? [{ kind: 'removed', text: `Önceki değerlendirme (${relativeDay(undone.logDate, claimed.logDate)}) geri alındı.` }]
          : [{ kind: 'warning', text: 'Geri alınacak yakın bir değerlendirme bulamadım (son iki gün).' }];
      const described = { ...planContext, tasks };
      const body: DailyCheckinResponse = {
        dailyLogId: claimed.id,
        summary: plan.summary,
        changes: [...undoLine, ...describePlan({ plan: told, logDate: claimed.logDate, ...described, files })],
        answers: answerQuestions({ questions: plan.questions, logDate: claimed.logDate, plan, ...described }),
        reminders: plan.reminders,
        undoneLogId: undone?.id ?? null,
        coveredDates: plan.coveredDates,
        attachmentNotes: attachments.notes,
        updatedTaskIds: plan.taskUpdates.map((u) => u.task_id),
        createdTaskIds: applied.createdTaskIds,
        removedTaskIds: applied.removedTaskIds,
        movedTaskIds: applied.movedTaskIds,
        mistakesRecorded: applied.mistakesRecorded,
        struggles: plan.struggles.map((struggle) => ({
          topicId: struggle.topic_id,
          topicTitle: context.topics.find((topic) => topic.id === struggle.topic_id)?.title ?? '',
          taskId: struggle.task_id,
          label: struggle.label,
          detail: struggle.detail,
          inMistakeBook: struggle.concrete,
          resolved: struggle.resolved,
        })),
        reviewedTopicIds: plan.topicReviews.map((r) => r.topic_id),
        // With Aralıklı tekrar turned off the schedule is kept silently: no date is told.
        scheduledReviews: (isModuleOpen(context.hiddenModules, 'spaced_review') ? plan.topicReviews : []).map((review) => ({
          topicId: review.topic_id,
          topicTitle: context.topics.find((topic) => topic.id === review.topic_id)?.title ?? '',
          nextReviewOn: review.next_review_on,
          intervalDays: review.interval_days,
          early: review.early,
        })),
        unmatchedMentions: plan.unmatchedMentions,
      };
      await repo.saveResult(claimed.id, body, plan.capacityWaiver, plan);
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
      return jsonResponse(body);
    } catch (error) {
      const publicError =
        error instanceof HttpError ? error : error instanceof LlmError ? error.toHttpError() : null;
      await repo.markFailed(claimed.id, publicError?.message ?? 'Processing failed. Please retry.');
      throw error;
    }
  }),
);
