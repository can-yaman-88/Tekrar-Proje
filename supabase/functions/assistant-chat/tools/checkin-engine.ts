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
import { DEFAULT_TIMEZONE, localDayBoundsUtc, studyLogStartedAt } from '../../_shared/domain/dates.ts';
import { isModuleOpen, moduleClosedText } from '../../_shared/domain/modules.ts';
import { effectiveLoopSteps } from '../../_shared/domain/study-loop.ts';
import { HttpError } from '../../_shared/errors.ts';
import { readPreferences } from '../../_shared/preferences.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import { answerQuestions } from '../../daily-checkin/answers.ts';
import { describePlan } from '../../daily-checkin/describe.ts';
import {
  type CandidateTask,
  type CandidateTopic,
  type CheckinPlan,
  type CustomWorkRequest,
  type ExtraTaskEditRequest,
  type MixedSetRequest,
  commandHorizonDays,
  planCheckinEffects,
  type RichExamChangeRequest,
} from '../../daily-checkin/planner.ts';
import { type CheckinContext, CheckinRepository, loopStepsByTopic } from '../../daily-checkin/repository.ts';
import { toCandidateTask } from '../snapshot.ts';

/** One task's result, in the check-in reader's own shape. */
export type TaskOutcome = CheckinExtraction['taskOutcomes'][number];

/** Who initiated a daily_logs entry (K9). */
export type DailyLogActor = 'student' | 'claude_chat' | 'claude_scheduled' | 'tekrar_assistant' | 'system';

const TASK_COLUMNS =
  'id, topic_id, title, type, status, due_date, target_count, completed_count, estimated_minutes, instructions, source, parent_task_id, origin_exam_id, is_priority, pinned, is_extra, score_passed';
const TOPIC_COLUMNS =
  'id, course_id, title, week_number, position, ease_factor, interval_days, repetitions, next_review_on, last_reviewed_at, is_general, chapter, not_covered, loop_preserved_steps, loop_skipped_steps, loop_style, course:courses!topics_course_fk(name)';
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

/** Maps an `addWork[index]` item to the planner arrays it expanded into (K7). */
export interface AddWorkRoute {
  index: number;
  kind: AddWork[number]['kind'];
  studyStepIndices: { topicId: string; index: number }[];
  plannedWorkIndices: { topicId: string; index: number }[];
  mixedSetIndex: number | null;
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
  /** Pin toggles requested on tasks (2.3). */
  pins: NonNullable<CheckinProposal['pins']>;
  /** Per-task removal options for 2.6 (`keepLoop`, `suppressUntil`). */
  removalOptions: Record<string, { keepLoop?: boolean; suppressUntil?: IsoDate | null }>;
  /** Field edits & topic re-binding (2.9). */
  extraTaskEdits: ExtraTaskEditRequest[];
  /** Non-loop custom work items (2.9). */
  customWork: CustomWorkRequest[];
  /** Rich exam calendar mutations (1.2). */
  extraExamChanges: RichExamChangeRequest[];
  /** Study-step indices whose caller explicitly asked for includePrerequisites=false (2.2). */
  studyStepNoPrereqs: Set<number>;
  /** Per-addWork routing for K7 ItemResult attribution. */
  addWorkRoutes: AddWorkRoute[];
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
  const {
    addWork,
    examPlans,
    stepMoves = [],
    pins = [],
    taskRemovals,
    taskEdits: extraTaskEdits = [],
    customWork = [],
    examChanges: extraExamChanges = [],
    examScopes = [],
    outcomes,
    taskNotes,
    logTimeItems: _logTimeItems,
    extraction: rawExtraction,
    ...operations
  } = changes;

  const removalOptions: Record<string, { keepLoop?: boolean; suppressUntil?: IsoDate | null }> = {};
  for (const rem of taskRemovals) {
    if (rem.keepLoop !== undefined || rem.suppressUntil !== undefined) {
      removalOptions[rem.taskId] = {
        ...(rem.keepLoop !== undefined ? { keepLoop: rem.keepLoop } : {}),
        ...(rem.suppressUntil !== undefined ? { suppressUntil: rem.suppressUntil } : {}),
      };
    }
  }

  if (rawExtraction) {
    return {
      extraction: rawExtraction,
      mixedSetRequests: [],
      addOnlySprintExamIds: [],
      stepMoves,
      pins,
      removalOptions,
      extraTaskEdits,
      customWork,
      extraExamChanges,
      studyStepNoPrereqs: new Set(),
      addWorkRoutes: [],
    };
  }

  const studySteps: CheckinExtraction['studySteps'] = [];
  const plannedWork: CheckinExtraction['plannedWork'] = [];
  const mixedSetRequests: MixedSetRequest[] = [];
  const studyStepNoPrereqs = new Set<number>();
  const addWorkRoutes: AddWorkRoute[] = [];
  const titleOf = new Map(topics.map((topic) => [topic.id, topic.title]));

  for (let workIndex = 0; workIndex < addWork.length; workIndex++) {
    const work = addWork[workIndex]!;
    const topicIds = [...new Set(work.topicIds)];
    const route: AddWorkRoute = {
      index: workIndex,
      kind: work.kind,
      studyStepIndices: [],
      plannedWorkIndices: [],
      mixedSetIndex: null,
    };
    if (work.kind === 'mixed_set') {
      route.mixedSetIndex = mixedSetRequests.length;
      mixedSetRequests.push({ topicIds, problemCount: work.problemCount, dueInDays: work.dueInDays });
      addWorkRoutes.push(route);
      continue;
    }
    for (const topicId of topicIds) {
      if (LOOP_KINDS.has(work.kind)) {
        const idx = studySteps.length;
        if (work.includePrerequisites === false) studyStepNoPrereqs.add(idx);
        route.studyStepIndices.push({ topicId, index: idx });
        // No reason of its own: the line then reads "Eklendi: … — bugün".
        studySteps.push({
          topicId,
          step: work.kind as CheckinExtraction['studySteps'][number]['step'],
          dueInDays: work.dueInDays,
          reason: '',
        });
        continue;
      }
      const count = work.problemCount !== null && Number.isFinite(work.problemCount) && work.problemCount > 0
        ? Math.round(work.problemCount)
        : EXTRA_PROBLEMS;
      const title = titleOf.get(topicId);
      const idx = plannedWork.length;
      route.plannedWorkIndices.push({ topicId, index: idx });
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
    addWorkRoutes.push(route);
  }
  return {
    extraction: {
      ...emptyExtraction(summary),
      ...operations,
      taskRemovals: taskRemovals.map(({ taskId, reason }) => ({ taskId, reason })),
      studySteps,
      plannedWork,
      examPlans: examPlans.map(({ examId }) => ({ examId })),
      ...(examScopes.length > 0 ? { examScopes } : {}),
      ...(outcomes && outcomes.length > 0 ? { taskOutcomes: outcomes } : {}),
      ...(taskNotes && taskNotes.length > 0 ? { taskNotes: taskNotes.map((n) => ({ taskId: n.taskId, body: n.body })) } : {}),
    },
    mixedSetRequests,
    addOnlySprintExamIds: examPlans.filter((plan) => plan.keepExisting).map((plan) => plan.examId),
    stepMoves,
    pins,
    removalOptions,
    extraTaskEdits,
    customWork,
    extraExamChanges,
    studyStepNoPrereqs,
    addWorkRoutes,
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
  /** What the planner was asked for (including addWork routing). */
  ask: PlannerAsk;
}

export interface LogTimeItem {
  taskId: string;
  minutes: number;
  day: IsoDate;
}

export interface LogTimeOutcome {
  loggedTaskIds: string[];
  skippedTaskIds: string[];
  warnings: string[];
}

async function loadTimeZone(user: TypedClient, userId: string): Promise<string> {
  const { data } = await user.from('profiles').select('timezone').eq('id', userId).maybeSingle();
  return data?.timezone || DEFAULT_TIMEZONE;
}

/** True if either stopwatch or focus timer already logged time for `taskId` on `day`. */
export async function hasTaskTimeOnDay(
  user: TypedClient,
  taskId: string,
  day: IsoDate,
  timeZone: string,
): Promise<boolean> {
  const { startUtc, endUtc } = localDayBoundsUtc(day, timeZone);
  const [taskSessions, focusSessions] = await Promise.all([
    user.from('task_sessions').select('id').eq('task_id', taskId).gte('started_at', startUtc).lt('started_at', endUtc).limit(1),
    user.from('focus_sessions').select('id').eq('task_id', taskId).gte('started_at', startUtc).lt('started_at', endUtc).limit(1),
  ]);
  if (taskSessions.error) throw dbError('check task_sessions overlap', taskSessions.error);
  if (focusSessions.error) throw dbError('check focus_sessions overlap', focusSessions.error);
  return taskSessions.data.length > 0 || focusSessions.data.length > 0;
}

/** With Çalışma süreleri turned off no time is written: the results stay, and the answer says why. */
async function closedStudyTime(deps: EngineDeps, items: readonly LogTimeItem[]): Promise<LogTimeOutcome | null> {
  const { hiddenModules } = await readPreferences(deps.user, deps.userId);
  if (isModuleOpen(hiddenModules, 'study_time')) return null;
  return {
    loggedTaskIds: [],
    skippedTaskIds: items.map((item) => item.taskId),
    warnings: [`Süre kaydedilmedi. ${moduleClosedText('study_time')}`],
  };
}

/** Checks double-count and date validity for `logTimeItems` without writing (dry_run/propose). */
export async function previewLogTimeItems(
  deps: EngineDeps,
  today: IsoDate,
  items: readonly LogTimeItem[],
  tasks: readonly Pick<CandidateTask, 'id' | 'title'>[],
): Promise<LogTimeOutcome> {
  if (items.length === 0) return { loggedTaskIds: [], skippedTaskIds: [], warnings: [] };
  const closed = await closedStudyTime(deps, items);
  if (closed) return closed;
  const tz = await loadTimeZone(deps.user, deps.userId);
  const titleById = new Map(tasks.map((t) => [t.id, t.title]));
  const loggedTaskIds: string[] = [];
  const skippedTaskIds: string[] = [];
  const warnings: string[] = [];
  for (const item of items) {
    const title = titleById.get(item.taskId) ?? 'Görev';
    if (studyLogStartedAt(item.day, today, item.minutes, tz) === null) {
      skippedTaskIds.push(item.taskId);
      warnings.push(`"${title}" için gelecek güne (${item.day}) çalışma süresi kaydedilemez.`);
      continue;
    }
    if (await hasTaskTimeOnDay(deps.user, item.taskId, item.day, tz)) {
      skippedTaskIds.push(item.taskId);
      warnings.push(`"${title}" için ${item.day} gününde zaten süre kaydı var; çift sayımı önlemek için tekrar kaydedilmedi.`);
      continue;
    }
    loggedTaskIds.push(item.taskId);
  }
  return { loggedTaskIds, skippedTaskIds, warnings };
}

/** Writes focus_sessions via `log_study_time` with double-count protection and undo links. */
export async function applyLogTimeItems(
  deps: EngineDeps,
  dailyLogId: string,
  today: IsoDate,
  items: readonly LogTimeItem[],
  tasks: readonly Pick<CandidateTask, 'id' | 'title'>[],
): Promise<LogTimeOutcome> {
  if (items.length === 0) return { loggedTaskIds: [], skippedTaskIds: [], warnings: [] };
  const closed = await closedStudyTime(deps, items);
  if (closed) return closed;
  const tz = await loadTimeZone(deps.user, deps.userId);
  const titleById = new Map(tasks.map((t) => [t.id, t.title]));
  const loggedTaskIds: string[] = [];
  const skippedTaskIds: string[] = [];
  const warnings: string[] = [];
  for (const item of items) {
    const title = titleById.get(item.taskId) ?? 'Görev';
    const startedAt = studyLogStartedAt(item.day, today, item.minutes, tz);
    if (startedAt === null) {
      skippedTaskIds.push(item.taskId);
      warnings.push(`"${title}" için gelecek güne (${item.day}) çalışma süresi kaydedilemez.`);
      continue;
    }
    if (await hasTaskTimeOnDay(deps.user, item.taskId, item.day, tz)) {
      skippedTaskIds.push(item.taskId);
      warnings.push(`"${title}" için ${item.day} gününde zaten süre kaydı var; çift sayımı önlemek için tekrar kaydedilmedi.`);
      continue;
    }
    const { data, error } = await deps.user.rpc('log_study_time', {
      p_started_at: startedAt,
      p_minutes: item.minutes,
      p_task_id: item.taskId,
    });
    if (error) {
      skippedTaskIds.push(item.taskId);
      warnings.push(`"${title}" için süre kaydedilemedi: ${error.message}`);
      continue;
    }
    const sessionId =
      data !== null && typeof data === 'object' && !Array.isArray(data) && typeof (data as { id?: unknown }).id === 'string'
        ? (data as { id: string }).id
        : null;
    if (sessionId) {
      const { error: linkError } = await deps.service
        .from('daily_log_focus_sessions')
        .insert({ daily_log_id: dailyLogId, focus_session_id: sessionId, user_id: deps.userId });
      if (linkError) {
        console.warn(JSON.stringify({ event: 'daily_log_focus_link_failed', message: linkError.message }));
      }
    }
    loggedTaskIds.push(item.taskId);
  }
  return { loggedTaskIds, skippedTaskIds, warnings };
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
  const keepTopicIds = [
    ...changes.addWork.flatMap((work) => work.topicIds),
    ...(changes.taskEdits?.flatMap((edit) => (edit.topicId ? [edit.topicId] : [])) ?? []),
    ...(changes.customWork?.map((work) => work.topicId) ?? []),
    ...(changes.examScopes?.flatMap((scope) => scope.topicIds) ?? []),
    ...(changes.extraction?.studySteps.map((step) => step.topicId) ?? []),
    ...(changes.extraction?.plannedWork.flatMap((work) => (work.topicId ? [work.topicId] : [])) ?? []),
  ].filter((id) => UUID.test(id));
  const context = await repo.loadContext(reportDate, label, { keepTopicIds });
  // Dry-run synthetic general topic placeholder (`__general__:<courseId>`) so dry_run writes nothing to DB.
  const virtualGeneralIds = [
    ...(changes.taskEdits?.flatMap((edit) => (edit.topicId?.startsWith('__general__:') ? [edit.topicId] : [])) ?? []),
    ...(changes.customWork?.flatMap((work) => (work.topicId.startsWith('__general__:') ? [work.topicId] : [])) ?? []),
  ];
  for (const virtualId of new Set(virtualGeneralIds)) {
    if (context.topics.some((t) => t.id === virtualId)) continue;
    const courseId = virtualId.slice('__general__:'.length);
    const course = context.courses.find((c) => c.id === courseId);
    if (!course) continue;
    context.topics.push({
      id: virtualId,
      courseId,
      title: 'Genel',
      courseName: course.name,
      weekNumber: null,
      position: 0,
      srs: { easeFactor: 2.5, intervalDays: 0, repetitions: 0 },
      nextReviewOn: null,
      lastReviewedOn: null,
      loopSteps: [],
      isGeneral: true,
      chapter: null,
      notCovered: false,
    });
  }
  const ask = plannerAskFor(changes, label, context.topics);
  const mergedOutcomes = outcomes.length > 0 ? [...ask.extraction.taskOutcomes, ...outcomes] : ask.extraction.taskOutcomes;
  const extraction = { ...ask.extraction, taskOutcomes: mergedOutcomes };
  const listed = new Set(context.tasks.map((task) => task.id));
  const named = [...new Set([...referencedIds(changes), ...mergedOutcomes.map((outcome) => outcome.taskId)])].filter(
    (id) => !listed.has(id),
  );
  if (named.length > 0) {
    const { data, error } = await deps.user.from('tasks').select(TASK_COLUMNS).in('id', named);
    if (error) throw dbError('load named tasks', error);
    for (const row of data) if (!listed.has(row.id)) context.tasks.push(toCandidateTask(row));
    const missingTopicIds = [...new Set(data.map((row) => row.topic_id))].filter(
      (id) => !context.topics.some((topic) => topic.id === id),
    );
    if (missingTopicIds.length > 0) {
      const [{ data: extraTopics, error: topicErr }, steps] = await Promise.all([
        deps.user.from('topics').select(TOPIC_COLUMNS).in('id', missingTopicIds),
        deps.user.rpc('topic_loop_steps'),
      ]);
      if (topicErr) throw dbError('load named task topics', topicErr);
      if (steps.error) throw dbError('load loop steps', steps.error);
      const loopSteps = loopStepsByTopic(steps.data);
      for (const row of extraTopics) {
        if (context.topics.some((topic) => topic.id === row.id)) continue;
        context.topics.push({
          id: row.id,
          courseId: row.course_id,
          title: row.title,
          courseName: row.course.name,
          weekNumber: row.week_number,
          position: row.position,
          srs: { easeFactor: Number(row.ease_factor), intervalDays: row.interval_days, repetitions: row.repetitions },
          nextReviewOn: row.next_review_on,
          lastReviewedOn: row.last_reviewed_at?.slice(0, 10) ?? null,
          // Without its steps a finished topic read as one still in its loop:
          // its result was learning, never a review, unlike a tap in the app.
          loopSteps: [...effectiveLoopSteps(loopSteps.get(row.id) ?? [], row.loop_preserved_steps)],
          loopStyle: row.loop_style,
          loopPreservedSteps: row.loop_preserved_steps,
          loopSkippedSteps: row.loop_skipped_steps,
          isGeneral: row.is_general,
          chapter: row.chapter,
          notCovered: row.not_covered,
        });
      }
    }
  }

  // Ensure any exam referenced by update/delete/scope (even >30 days old) is present in context.exams.
  const listedExamIds = new Set(context.exams.map((exam) => exam.id));
  const extraExamIds = [
    ...new Set([
      ...(changes.examChanges?.flatMap((e) => (e.action !== 'insert' && e.examId && UUID.test(e.examId) ? [e.examId] : [])) ?? []),
      ...(changes.examScopes?.flatMap((s) => (UUID.test(s.examId) ? [s.examId] : [])) ?? []),
    ]),
  ].filter((id) => !listedExamIds.has(id));
  if (extraExamIds.length > 0) {
    const { data: extraExams, error: examErr } = await deps.user
      .from('exams')
      .select('id, course_id, kind, title, exam_date, start_time, weight_percent, duration_minutes, location')
      .in('id', extraExamIds);
    if (examErr) throw dbError('load named exams', examErr);
    for (const row of extraExams) {
      if (listedExamIds.has(row.id)) continue;
      context.exams.push({
        id: row.id,
        courseId: row.course_id,
        title: row.title,
        examDate: row.exam_date,
        kind: row.kind,
        startTime: row.start_time,
        weightPercent: row.weight_percent === null ? null : Number(row.weight_percent),
        durationMinutes: row.duration_minutes,
        location: row.location,
      });
    }
  }

  const knownExams = new Set(context.exams.map((exam) => exam.id));
  const planExamIds = [...new Set(extraction.examPlans.map((request) => request.examId))].filter((id) => knownExams.has(id));
  // Work asked for by name is held to the loop and to each day's budget: the
  // whole state, as a "/" command reads it.
  const needsState =
    extraction.studySteps.length > 0 ||
    ask.mixedSetRequests.length > 0 ||
    ask.customWork.length > 0 ||
    ask.extraTaskEdits.some((edit) => edit.topicId !== undefined) ||
    extraction.taskReschedules.length > 0 ||
    ask.stepMoves.length > 0 ||
    extraction.plannedWork.length > 0;
  const [capacity, cram, commandState] = await Promise.all([
    repo.loadCapacity(reportDate),
    repo.loadCramContexts(planExamIds, reportDate),
    needsState
      ? repo.loadCommandState(
          reportDate,
          context.topics,
          context.exams.map((exam) => exam.id),
          // Work asked for a later day than the usual two weeks loads that far (H4).
          commandHorizonDays([
            ...extraction.studySteps.map((step) => step.dueInDays),
            ...ask.mixedSetRequests.map((request) => request.dueInDays),
          ]),
        )
      : null,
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
    dateBudgets: capacity.dateBudgets,
    cramContexts: cram.contexts,
    commandState,
    mixedSetRequests: ask.mixedSetRequests,
    addOnlySprintExamIds: ask.addOnlySprintExamIds,
    stepMoves: ask.stepMoves,
    pins: ask.pins,
    removalOptions: ask.removalOptions,
    extraTaskEdits: ask.extraTaskEdits,
    customWork: ask.customWork,
    extraExamChanges: ask.extraExamChanges,
    noNewTopicBeforeExam: capacity.noNewTopicBeforeExam,
    studyStepNoPrereqs: ask.studyStepNoPrereqs,
  });
  await stabilizeNewTaskIds(plan, context.topics, tasks, deps.userId, reportDate, async (ids) => {
    // The context leaves skipped and rescheduled rows out, and stops at its row cap: ask the table itself.
    const { data, error } = await deps.service.from('tasks').select('id').in('id', ids);
    if (error) throw new HttpError('internal', 'Yeni görev kimlikleri denetlenemedi.', { cause: error });
    return new Set((data ?? []).map((row) => row.id.toLowerCase()));
  });
  const lines = describePlan({ plan, logDate: reportDate, ...context, tasks });
  return { plan, lines, context, tasks, ask };
}

/** Derives a valid RFC 4122 v5-shaped UUID from SHA-256 of `seed`. */
async function deterministicUuid(seed: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
  digest[6] = (digest[6]! & 0x0f) | 0x50;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Replaces random `plan.newTasks[].id` values with deterministic UUIDs derived
 * from `(userId, reportDate, topicKey, due_date, type, title, parentKey, slot)`
 * so `dry_run` followed by `apply` yields the exact same permanent `T<8hex>`
 * handles in `TaskDiff[]` while staying globally unique across users and runs.
 * `takenIds` names the candidates a row already holds (a skipped or rescheduled
 * twin from earlier the same day is not in `existingTasks`); those are salted again.
 */
export async function stabilizeNewTaskIds(
  plan: CheckinPlan,
  topics: readonly CandidateTopic[],
  existingTasks: readonly CandidateTask[],
  userId: string,
  reportDate: IsoDate,
  takenIds: (ids: string[]) => Promise<Set<string>> = async () => new Set(),
): Promise<void> {
  if (plan.newTasks.length === 0) return;
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const topicKey = (topicId: string): string => {
    if (topicId.startsWith('__general__:')) return `general:${topicId.slice('__general__:'.length)}`;
    const topic = topicById.get(topicId);
    return topic?.isGeneral ? `general:${topic.courseId}` : topicId;
  };

  const usedIds = new Set(existingTasks.map((t) => t.id.toLowerCase()));
  const existingCounts = new Map<string, number>();
  for (const t of existingTasks) {
    const slot = `${topicKey(t.topicId)}|${t.dueDate}|${t.type}|${t.title}`;
    existingCounts.set(slot, (existingCounts.get(slot) ?? 0) + 1);
  }

  const ordered = [...plan.newTasks].sort(
    (a, b) =>
      Number(a.parent_task_id !== null) - Number(b.parent_task_id !== null) ||
      a.due_date.localeCompare(b.due_date) ||
      topicKey(a.topic_id).localeCompare(topicKey(b.topic_id)) ||
      a.type.localeCompare(b.type) ||
      a.title.localeCompare(b.title),
  );

  const assign = async (taken: ReadonlySet<string>): Promise<Map<string, string>> => {
    const used = new Set(taken);
    const batchCounts = new Map<string, number>();
    const next = new Map<string, string>();
    for (const row of ordered) {
      const tKey = topicKey(row.topic_id);
      const parentId = row.parent_task_id ? (next.get(row.parent_task_id) ?? row.parent_task_id) : '';
      const slot = `${tKey}|${row.due_date}|${row.type}|${row.title}`;
      const ordinal = (existingCounts.get(slot) ?? 0) + (batchCounts.get(slot) ?? 0);
      batchCounts.set(slot, (batchCounts.get(slot) ?? 0) + 1);
      let salt = 0;
      let candidate = await deterministicUuid(`tekrar:new_task:${userId}|${reportDate}|${slot}|${parentId}|${ordinal}|${salt}`);
      while (used.has(candidate)) {
        salt++;
        candidate = await deterministicUuid(`tekrar:new_task:${userId}|${reportDate}|${slot}|${parentId}|${ordinal}|${salt}`);
      }
      used.add(candidate);
      next.set(row.id, candidate);
    }
    return next;
  };

  let remap = await assign(usedIds);
  for (let round = 0; round < 4; round++) {
    const clash = await takenIds([...remap.values()]);
    if (clash.size === 0) break;
    for (const id of clash) usedIds.add(id);
    remap = await assign(usedIds);
  }

  const mapId = (id: string): string => remap.get(id) ?? id;
  for (const row of plan.newTasks) {
    row.id = mapId(row.id);
    if (row.parent_task_id) row.parent_task_id = mapId(row.parent_task_id);
  }
  const remappedStepReasons: Record<string, string> = {};
  for (const [k, v] of Object.entries(plan.stepReasons)) remappedStepReasons[mapId(k)] = v;
  plan.stepReasons = remappedStepReasons;

  const remapOutcomes = (record: Readonly<Record<number, { status: 'applied' | 'skipped' | 'rejected'; reason?: string; taskId?: string; taskIds?: string[] }>>) => {
    const next: Record<number, { status: 'applied' | 'skipped' | 'rejected'; reason?: string; taskId?: string; taskIds?: string[] }> = {};
    for (const [idx, outcome] of Object.entries(record)) {
      next[Number(idx)] = {
        ...outcome,
        ...(outcome.taskId ? { taskId: mapId(outcome.taskId) } : {}),
        ...(outcome.taskIds ? { taskIds: outcome.taskIds.map(mapId) } : {}),
      };
    }
    return next;
  };
  plan.studyStepOutcomes = remapOutcomes(plan.studyStepOutcomes);
  plan.mixedSetOutcomes = remapOutcomes(plan.mixedSetOutcomes);
  plan.plannedWorkOutcomes = remapOutcomes(plan.plannedWorkOutcomes);
  plan.customWorkOutcomes = remapOutcomes(plan.customWorkOutcomes);
  for (const grp of plan.taskGroups) {
    grp.parent_task_id = mapId(grp.parent_task_id);
    grp.child_task_ids = grp.child_task_ids.map(mapId);
  }
  for (const link of plan.examLinks) link.task_id = mapId(link.task_id);
  for (const filing of plan.attachmentFilings) {
    if (filing.task_id) filing.task_id = mapId(filing.task_id);
  }
}

/** What the operations would do, written nowhere: the proposal card's lines. */
export async function dryRun(
  deps: EngineDeps,
  reportDate: IsoDate,
  changes: CheckinProposal,
  label: string,
  outcomes: TaskOutcome[] = [],
): Promise<EngineRun> {
  return await planFor(deps, reportDate, changes, label, outcomes);
}

export interface AppliedRun extends EngineRun {
  dailyLogId: string;
  logTime?: LogTimeOutcome;
}

/**
 * Runs the operations for real, as one "/" report: claimed, planned,
 * applied in the check-in's own transaction, its answer saved on the log so
 * Geçmiş shows it and its undo is the report's. `outcomes` are results the
 * app measured itself — a canvas quiz's score — reported as the check-in
 * would report "10 soruda 7 doğru".
 */
export async function applyRun(
  deps: EngineDeps & { model: string; actor?: DailyLogActor },
  reportDate: IsoDate,
  changes: CheckinProposal,
  label: string,
  outcomes: TaskOutcome[] = [],
  options: { rejectEmpty?: boolean } = {},
): Promise<AppliedRun> {
  let prePlanned: EngineRun | null = null;
  if (options.rejectEmpty) {
    prePlanned = await planFor(deps, reportDate, changes, label, outcomes);
    if (!planChangesAnything(prePlanned.plan) && !(changes.logTimeItems && changes.logTimeItems.length > 0)) {
      throw new HttpError('bad_request', prePlanned.plan.notes[0] ?? 'Planlayıcı uygulanacak bir değişiklik bulmadı.');
    }
  }

  const rawText = `${COMMAND_PREFIX}${label}`.slice(0, 4000);
  const { data: log, error } = await deps.service
    .from('daily_logs')
    .insert({
      user_id: deps.userId,
      log_date: reportDate,
      raw_text: rawText.length >= 3 ? rawText : '/asistan',
      status: 'pending',
      actor: deps.actor ?? 'tekrar_assistant',
    })
    .select('id')
    .single();
  if (error) throw dbError('record assistant change', error);

  const repo = new CheckinRepository(deps.service, deps.user, deps.userId);
  const claimed = await repo.claim(log.id);
  try {
    const run = prePlanned ?? (await planFor(deps, reportDate, changes, label, outcomes));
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
    await repo.saveResult(claimed.id, body, run.plan.capacityWaiver, run.plan);
    const logTime =
      changes.logTimeItems && changes.logTimeItems.length > 0
        ? await applyLogTimeItems(deps, claimed.id, reportDate, changes.logTimeItems, run.tasks)
        : undefined;
    return { ...run, dailyLogId: claimed.id, ...(logTime ? { logTime } : {}) };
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
      plan.taskGroups.length +
      plan.taskUngroups.length +
      plan.taskNotes.length +
      plan.timeLogs.length +
      plan.topicReviews.length +
      plan.topicFlags.length +
      plan.topicMistakes.length +
      plan.examChanges.length +
      plan.examScopes.length +
      plan.examResults.length +
      plan.mistakeResolutions.length +
      plan.extraWork.length +
      plan.priorities.length +
      (plan.pins?.length ?? 0) +
      plan.blockWeekdays.length +
      plan.reopenWeekdays.length +
      plan.examLinks.length +
      plan.attachmentFilings.length >
      0 ||
    plan.capacityWaiver !== null ||
    plan.dateBudgetChanges.length > 0 ||
    plan.unwaivedDates.length > 0
  );
}
