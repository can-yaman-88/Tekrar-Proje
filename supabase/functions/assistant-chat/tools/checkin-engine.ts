// execute_task_mutations and the exam sprint: the check-in engine, asked by
// the assistant.
//
// The assistant never writes a task. What it asks for is exactly what a "/"
// check-in command can ask for — move this, clear that day, spread the late
// work, plan the last week before an exam — and it runs through the same
// deterministic planner (daily-checkin/planner.ts): kept within capacity,
// student-moved and urgent work left alone, every row recorded. Applied, it
// is a "/" report of its own in daily_logs, listed in Geçmiş and undone with
// revert_daily_checkin like any other. Proposed, the planner runs without
// writing anything, and the card shows exactly what "Uygula" will do.
import { z } from 'zod';
import type { AddWork, CheckinProposal } from '../../_shared/contracts/assistant.contract.ts';
import {
  type CheckinChange,
  type CheckinExtraction,
  CheckinExtractionSchema,
  type DailyCheckinResponse,
} from '../../_shared/contracts/daily-checkin.contract.ts';
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { HttpError } from '../../_shared/errors.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import { answerQuestions } from '../../daily-checkin/answers.ts';
import { describePlan } from '../../daily-checkin/describe.ts';
import {
  type CandidateTask,
  type CandidateTopic,
  type CheckinPlan,
  type MixedSetRequest,
  planCheckinEffects,
} from '../../daily-checkin/planner.ts';
import { type CheckinContext, CheckinRepository } from '../../daily-checkin/repository.ts';
import { toCandidateTask } from '../snapshot.ts';

/** One task's result, in the check-in reader's own shape. */
export type TaskOutcome = CheckinExtraction['taskOutcomes'][number];

const TASK_COLUMNS =
  'id, topic_id, title, type, status, due_date, target_count, completed_count, estimated_minutes, instructions, source, parent_task_id, origin_exam_id, is_priority';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** daily_logs.raw_text: a "/" command, as the history screen lists it. */
const COMMAND_PREFIX = '/asistan: ';

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

/** An extraction with nothing in it: every list empty, nothing undone. */
export function emptyExtraction(summary: string): CheckinExtraction {
  const empty: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(CheckinExtractionSchema.shape)) {
    empty[key] = field instanceof z.ZodArray ? [] : field instanceof z.ZodBoolean ? false : summary;
  }
  return CheckinExtractionSchema.parse(empty);
}

/** What the planner is handed for the assistant's operations. */
export interface PlannerAsk {
  extraction: CheckinExtraction;
  /** Mixed sets asked for by name: no check-in reader has them, so they come beside the extraction. */
  mixedSetRequests: MixedSetRequest[];
  /** Exam sprints asked for in add mode. */
  addOnlySprintExamIds: string[];
  /** Single steps moved without their card: no check-in reader has them either. */
  stepMoves: NonNullable<CheckinProposal['stepMoves']>;
}

const EXTRA_PROBLEMS = 10;
const LOOP_KINDS = new Set<AddWork[number]['kind']>(['review', 'concept_note', 'feynman', 'quiz', 'advanced_problems']);

/**
 * The assistant's operations as the planner reads them: a "/" command that
 * reports nothing done. addWork becomes the planner's own operations — a loop
 * step a study step (held to the loop there), extra questions the student's
 * own planned work, a mixed set a mixed-set request. Extra questions are named
 * after their topic, so `topics` are the ones the planner will see.
 */
export function plannerAskFor(
  changes: CheckinProposal,
  summary: string,
  topics: readonly Pick<CandidateTopic, 'id' | 'title'>[] = [],
): PlannerAsk {
  const { addWork, examPlans, stepMoves = [], ...operations } = changes;
  const studySteps: CheckinExtraction['studySteps'] = [];
  const plannedWork: CheckinExtraction['plannedWork'] = [];
  const mixedSetRequests: MixedSetRequest[] = [];
  const titleOf = new Map(topics.map((topic) => [topic.id, topic.title]));
  for (const work of addWork) {
    const topicIds = [...new Set(work.topicIds)];
    if (work.kind === 'mixed_set') {
      mixedSetRequests.push({ topicIds, problemCount: work.problemCount, dueInDays: work.dueInDays });
      continue;
    }
    for (const topicId of topicIds) {
      if (LOOP_KINDS.has(work.kind)) {
        // No reason of its own: the line then reads "Eklendi: … — bugün".
        studySteps.push({ topicId, step: work.kind as CheckinExtraction['studySteps'][number]['step'], dueInDays: work.dueInDays, reason: '' });
        continue;
      }
      const count = work.problemCount !== null && Number.isFinite(work.problemCount) && work.problemCount > 0
        ? Math.round(work.problemCount)
        : EXTRA_PROBLEMS;
      const title = titleOf.get(topicId);
      plannedWork.push({
        topicId,
        // An unknown topic keeps a title that names no course: the planner drops the work instead of guessing.
        title: title ? `${title}: ${count} ek soru` : 'Ek soru çözümü',
        type: 'problem_set',
        problemCount: count,
        isHomework: false,
        dueInDays: work.dueInDays,
        dueDate: null,
        instructions: 'Kitaba ve notlara bakmadan çöz; yanlışlarını işaretle, takıldığın yeri hata defterine yaz.',
        subtasks: [],
        replacesTaskIds: [],
        fileIds: [],
      });
    }
  }
  return {
    extraction: {
      ...emptyExtraction(summary),
      ...operations,
      studySteps,
      plannedWork,
      examPlans: examPlans.map(({ examId }) => ({ examId })),
    },
    mixedSetRequests,
    addOnlySprintExamIds: examPlans.filter((plan) => plan.keepExisting).map((plan) => plan.examId),
    stepMoves,
  };
}

/** The extraction alone, for callers that ask nothing beside it. */
export function extractionFor(changes: CheckinProposal, summary: string): CheckinExtraction {
  return plannerAskFor(changes, summary).extraction;
}

/** Every id a set of operations names, wherever it sits. */
export function referencedIds(changes: CheckinProposal): string[] {
  const ids = new Set<string>();
  const walk = (node: unknown, key: string): void => {
    if (typeof node === 'string') {
      if (/Ids?$/.test(key) && UUID.test(node)) ids.add(node.toLowerCase());
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key);
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [field, value] of Object.entries(node)) walk(value, field);
    }
  };
  walk(changes, '');
  return [...ids];
}

export interface EngineDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
}

export interface EngineRun {
  plan: CheckinPlan;
  /** The plan in the student's words, one line per change — what the card shows. */
  lines: CheckinChange[];
  /** The rows the planner worked on, for naming what it changed. */
  context: CheckinContext;
  tasks: CandidateTask[];
}

/**
 * The planner, fed exactly as the check-in feeds it: the tasks near the day
 * — plus every task the operations name, wherever it is — the topics, the
 * week's capacity, and an exam's sprint context when one is asked for.
 */
async function planFor(
  deps: EngineDeps,
  reportDate: IsoDate,
  changes: CheckinProposal,
  label: string,
  outcomes: TaskOutcome[],
): Promise<EngineRun> {
  const repo = new CheckinRepository(deps.service, deps.user, deps.userId);
  // A topic named for new work stays in the list even when it is out of the study loop.
  const keepTopicIds = changes.addWork.flatMap((work) => work.topicIds).filter((id) => UUID.test(id));
  const context = await repo.loadContext(reportDate, label, { keepTopicIds });
  const ask = plannerAskFor(changes, label, context.topics);
  const extraction = { ...ask.extraction, taskOutcomes: outcomes };
  const listed = new Set(context.tasks.map((task) => task.id));
  const named = [...new Set([...referencedIds(changes), ...outcomes.map((outcome) => outcome.taskId)])].filter(
    (id) => !listed.has(id),
  );
  if (named.length > 0) {
    const { data, error } = await deps.user.from('tasks').select(TASK_COLUMNS).in('id', named);
    if (error) throw dbError('load named tasks', error);
    for (const row of data) if (!listed.has(row.id)) context.tasks.push(toCandidateTask(row));
  }

  const knownExams = new Set(context.exams.map((exam) => exam.id));
  const planExamIds = [...new Set(extraction.examPlans.map((request) => request.examId))].filter((id) => knownExams.has(id));
  // Work asked for by name is held to the loop and to each day's budget: the
  // whole state, as a "/" command reads it.
  const needsState = extraction.studySteps.length > 0 || ask.mixedSetRequests.length > 0;
  const [capacity, cram, commandState] = await Promise.all([
    repo.loadCapacity(reportDate),
    repo.loadCramContexts(planExamIds, reportDate),
    needsState ? repo.loadCommandState(reportDate, context.topics, context.exams.map((exam) => exam.id)) : null,
  ]);
  const inList = new Set(context.tasks.map((task) => task.id));
  const tasks = [...context.tasks, ...cram.sprintTasks.filter((task) => !inList.has(task.id))];
  const plan = planCheckinEffects({
    logDate: reportDate,
    extraction,
    ...context,
    tasks,
    capacityByWeekday: capacity.capacityByWeekday,
    blockedWeekdays: capacity.blockedWeekdays,
    uncappedDates: capacity.uncappedDates,
    sideReservedByDate: capacity.sideReservedByDate,
    cramContexts: cram.contexts,
    commandState,
    mixedSetRequests: ask.mixedSetRequests,
    addOnlySprintExamIds: ask.addOnlySprintExamIds,
    stepMoves: ask.stepMoves,
  });
  const lines = describePlan({ plan, logDate: reportDate, ...context, tasks });
  return { plan, lines, context, tasks };
}

/** What the operations would do, written nowhere: the proposal card's lines. */
export async function dryRun(deps: EngineDeps, reportDate: IsoDate, changes: CheckinProposal, label: string): Promise<EngineRun> {
  return await planFor(deps, reportDate, changes, label, []);
}

export interface AppliedRun extends EngineRun {
  dailyLogId: string;
}

/**
 * Runs the operations for real, as one "/" report: claimed, planned,
 * applied in the check-in's own transaction, its answer saved on the log so
 * Geçmiş shows it and its undo is the report's. `outcomes` are results the
 * app measured itself — a canvas quiz's score — reported as the check-in
 * would report "10 soruda 7 doğru".
 */
export async function applyRun(
  deps: EngineDeps & { model: string },
  reportDate: IsoDate,
  changes: CheckinProposal,
  label: string,
  outcomes: TaskOutcome[] = [],
): Promise<AppliedRun> {
  const rawText = `${COMMAND_PREFIX}${label}`.slice(0, 4000);
  const { data: log, error } = await deps.service
    .from('daily_logs')
    .insert({ user_id: deps.userId, log_date: reportDate, raw_text: rawText.length >= 3 ? rawText : '/asistan', status: 'pending' })
    .select('id')
    .single();
  if (error) throw dbError('record assistant change', error);

  const repo = new CheckinRepository(deps.service, deps.user, deps.userId);
  const claimed = await repo.claim(log.id);
  try {
    const run = await planFor(deps, reportDate, changes, label, outcomes);
    if (run.plan.droppedReferences > 0) {
      console.info(JSON.stringify({ event: 'assistant_dropped_references', count: run.plan.droppedReferences }));
    }
    const applied = await repo.apply(claimed.id, deps.model, run.plan);
    const body: DailyCheckinResponse = {
      dailyLogId: claimed.id,
      summary: run.plan.summary,
      changes: run.lines,
      answers: answerQuestions({ questions: run.plan.questions, logDate: reportDate, plan: run.plan, ...run.context, tasks: run.tasks }),
      reminders: run.plan.reminders,
      undoneLogId: null,
      coveredDates: run.plan.coveredDates,
      attachmentNotes: [],
      updatedTaskIds: run.plan.taskUpdates.map((update) => update.task_id),
      createdTaskIds: applied.createdTaskIds,
      removedTaskIds: applied.removedTaskIds,
      movedTaskIds: applied.movedTaskIds,
      mistakesRecorded: applied.mistakesRecorded,
      struggles: [],
      reviewedTopicIds: [],
      scheduledReviews: [],
      unmatchedMentions: [],
    };
    await repo.saveResult(claimed.id, body, run.plan.capacityWaiver);
    return { ...run, dailyLogId: claimed.id };
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Değişiklik uygulanamadı.';
    await repo.markFailed(claimed.id, message);
    throw error;
  }
}

/** Whether the planner found anything to do with the operations. */
export function planChangesAnything(plan: CheckinPlan): boolean {
  return (
    plan.newTasks.length +
      plan.taskRemovals.length +
      plan.taskMoves.length +
      plan.taskUpdates.length +
      plan.taskEdits.length +
      plan.priorities.length +
      plan.blockWeekdays.length +
      plan.reopenWeekdays.length +
      plan.examLinks.length >
      0 || plan.capacityWaiver !== null
  );
}
