// One claimed report, from its text and files to the changes it makes.
//
// A report without files is applied as soon as it is read. One with files is
// shown first, when the app can ask (security R-09): what a file says is read
// by the model like the report itself, so the student sees every change and
// approves it before anything is written. Approving asks the model nothing
// again — the plan is made anew from what it read, against the plan as it
// stands now, and when that no longer gives the list the student saw, they are
// shown the new one instead.
import {
  type CheckinChange,
  type CheckinExtraction,
  type CheckinPreview,
  type DailyCheckinResponse,
} from '../_shared/contracts/daily-checkin.contract.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import type { Logger } from '../_shared/http.ts';
import { answerQuestions } from './answers.ts';
import { type PreparedAttachments, prepareAttachments } from './attachments.ts';
import { describePlan } from './describe.ts';
import { relativeDay } from './format.ts';
import { type CheckinPlan, type CommandState, planChangesAnything, planCheckinEffects } from './planner.ts';
import type {
  ApplyResult,
  CheckinContext,
  CheckinRepository,
  ClaimedLog,
  UndoneReport,
} from './repository.ts';

/** A message that starts with "/" is a command: a request read against the whole state, not a report. */
export const isCommand = (text: string): boolean => text.trimStart().startsWith('/');

/** What the model made of a report, in real ids. */
export interface ReportReading {
  model: string;
  extraction: CheckinExtraction;
}

export interface ReadInput {
  context: CheckinContext;
  attachments: PreparedAttachments;
  state: CommandState | null;
  command: boolean;
}

export interface ProcessInput {
  repo: Pick<
    CheckinRepository,
    | 'loadContext'
    | 'loadAttachments'
    | 'loadCommandState'
    | 'loadExamTopics'
    | 'loadCramContexts'
    | 'loadCapacity'
    | 'findPreviousReport'
    | 'undoPreviousReport'
    | 'apply'
    | 'fileAttachments'
    | 'saveResult'
    | 'holdForApproval'
    | 'clearPreview'
  >;
  claimed: ClaimedLog;
  /** The app can show the changes and ask first. */
  review: boolean;
  /** The list this student approved, with what the model read; null for a report not read yet. */
  approved: { reading: ReportReading; preview: CheckinPreview } | null;
  read: (input: ReadInput) => Promise<ReportReading>;
  log: Logger;
}

export type ProcessOutcome =
  | { kind: 'held'; preview: CheckinPreview }
  | { kind: 'applied'; response: DailyCheckinResponse; plan: CheckinPlan; applied: ApplyResult };

export async function processReport({ repo, claimed, review, approved, read, log }: ProcessInput): Promise<ProcessOutcome> {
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

  // "/" — the whole state goes with it, and one reader decides what to do.
  const command = isCommand(claimed.rawText);
  const state = command
    ? await repo.loadCommandState(
        claimed.logDate,
        context.topics,
        context.exams.map((exam) => exam.id),
      )
    : null;
  const { model, extraction } = approved?.reading ?? (await read({ context, attachments, state, command }));

  const planFor = async (planContext: CheckinContext) => {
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
    return { plan, described: { ...planContext, tasks } };
  };

  // --- Files came with it, or the student is answering such a list: what would change, before anything does.
  if (approved || (review && storedFiles.length > 0)) {
    const { plan, described } = await planFor(context);
    const previous = extraction.undoPreviousReport ? await repo.findPreviousReport(claimed.id) : null;
    const undoLine: CheckinChange[] = !extraction.undoPreviousReport
      ? []
      : previous
        ? [{ kind: 'removed', text: `Önceki değerlendirme (${relativeDay(previous.logDate, claimed.logDate)}) geri alınır.` }]
        : [NO_PREVIOUS_REPORT];
    const preview: CheckinPreview = {
      awaitingApproval: true,
      dailyLogId: claimed.id,
      version: crypto.randomUUID(),
      summary: plan.summary,
      changes: [...undoLine, ...describePlan({ plan, logDate: claimed.logDate, ...described, files, full: true })],
      answers: answerQuestions({ questions: plan.questions, logDate: claimed.logDate, plan, ...described }),
      attachmentNotes: attachments.notes,
      unmatchedMentions: plan.unmatchedMentions,
      renewed: approved !== null,
    };
    // A report that changes nothing has nothing to approve; one approved as shown goes on below.
    const waits = approved
      ? !sameChanges(approved.preview.changes, preview.changes)
      : previous !== null || planChangesAnything(plan) || preview.changes.some((change) => change.kind !== 'warning');
    if (waits) {
      await repo.holdForApproval(claimed.id, { model, extraction }, preview);
      return { kind: 'held', preview };
    }
  }

  // "Az önceki raporu geri al" comes first: everything else in this report
  // is about the plan as it stands once that one is taken back.
  let undone: UndoneReport | null = null;
  let planContext = context;
  if (extraction.undoPreviousReport) {
    undone = await repo.undoPreviousReport(claimed.id);
    if (undone) planContext = await repo.loadContext(claimed.logDate, claimed.rawText);
  }
  const { plan, described } = await planFor(planContext);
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
      : [NO_PREVIOUS_REPORT];
  const titleOf = (topicId: string): string => context.topics.find((topic) => topic.id === topicId)?.title ?? '';
  const response: DailyCheckinResponse = {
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
      topicTitle: titleOf(struggle.topic_id),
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
      topicTitle: titleOf(review.topic_id),
      nextReviewOn: review.next_review_on,
      intervalDays: review.interval_days,
      early: review.early,
    })),
    unmatchedMentions: plan.unmatchedMentions,
  };
  await repo.saveResult(claimed.id, response, plan.capacityWaiver, plan);
  await repo.clearPreview(claimed.id);
  return { kind: 'applied', response, plan, applied };
}

const NO_PREVIOUS_REPORT: CheckinChange = { kind: 'warning', text: 'Geri alınacak yakın bir değerlendirme bulamadım (son iki gün).' };

/** Whether two lists tell the student the same changes. Warnings are not changes, and do not send a list back. */
function sameChanges(shown: readonly CheckinChange[], now: readonly CheckinChange[]): boolean {
  const lines = (list: readonly CheckinChange[]) => JSON.stringify(list.filter((change) => change.kind !== 'warning').map((change) => [change.kind, change.text]));
  return lines(shown) === lines(now);
}
