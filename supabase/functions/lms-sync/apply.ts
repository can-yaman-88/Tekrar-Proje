// "Seçilenleri uygula": the ticked school updates, run as one "/okul" check-in.
//
// Exactly what the assistant's "/asistan" does: a daily_logs row of its own,
// claimed, planned by the deterministic check-in planner (capacity, urgent
// and student-moved work left alone), applied in apply_daily_checkin's single
// transaction, its answer saved on the log — so Geçmiş → Değerlendirmeler
// lists it and one tap there takes it all back. The teacher's files the
// homework names are given to the task it became.
import {
  type CheckinExtraction,
  CheckinExtractionSchema,
  type DailyCheckinResponse,
} from '../_shared/contracts/daily-checkin.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { EMPTY_LMS_CHANGES, type LmsApplyResponse, type LmsChanges, LmsProposalSchema } from '../_shared/contracts/lms.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { z } from 'zod';
import { answerQuestions } from '../daily-checkin/answers.ts';
import { describePlan } from '../daily-checkin/describe.ts';
import { type CandidateAttachment, type CandidateTask, type CheckinPlan, planCheckinEffects } from '../daily-checkin/planner.ts';
import { CheckinRepository } from '../daily-checkin/repository.ts';

/** daily_logs.raw_text: a "/" command, as Geçmiş lists it. */
export const OKUL_PREFIX = '/okul: ';

const TASK_COLUMNS =
  'id, topic_id, title, type, status, due_date, target_count, completed_count, estimated_minutes, instructions, source, parent_task_id, origin_exam_id, is_priority, pinned, is_extra, score_passed';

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

/** One update chosen for applying, as lms_events holds it. */
export interface ApplyEvent {
  id: string;
  title: string;
  courseName: string | null;
  proposal: unknown;
}

/** The ticked updates' changes as one extraction, and each update's own work titles. */
export function mergeChanges(events: readonly ApplyEvent[]): { changes: LmsChanges; titlesByEvent: Map<string, string[]> } {
  const changes: LmsChanges = { ...EMPTY_LMS_CHANGES, plannedWork: [], examChanges: [], examScopes: [], taskNotes: [] };
  const titlesByEvent = new Map<string, string[]>();
  for (const event of events) {
    const parsed = LmsProposalSchema.safeParse(event.proposal);
    if (!parsed.success) continue;
    const own = parsed.data.changes;
    changes.plannedWork.push(...own.plannedWork);
    changes.examChanges.push(...own.examChanges);
    changes.examScopes.push(...own.examScopes);
    changes.taskNotes.push(...own.taskNotes);
    titlesByEvent.set(event.id, own.plannedWork.map((work) => work.title));
  }
  return { changes, titlesByEvent };
}

const toCandidateTask = (row: {
  id: string;
  topic_id: string;
  title: string;
  type: CandidateTask['type'];
  status: CandidateTask['status'];
  due_date: string;
  target_count: number | null;
  completed_count: number;
  estimated_minutes: number | null;
  instructions: string | null;
  source: CandidateTask['source'];
  parent_task_id: string | null;
  origin_exam_id: string | null;
  is_priority: boolean;
  pinned?: boolean;
  is_extra?: boolean;
  score_passed?: boolean | null;
}): CandidateTask => ({
  id: row.id,
  topicId: row.topic_id,
  title: row.title,
  type: row.type,
  status: row.status,
  dueDate: row.due_date,
  targetCount: row.target_count,
  completedCount: row.completed_count,
  estimatedMinutes: row.estimated_minutes,
  instructions: row.instructions,
  source: row.source,
  parentTaskId: row.parent_task_id,
  originExamId: row.origin_exam_id,
  isPriority: row.is_priority,
  pinned: row.pinned ?? false,
  isExtra: row.is_extra ?? false,
  scorePassed: row.score_passed ?? null,
});

export interface ApplyDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  model: string;
}

export interface ApplyOutcome extends LmsApplyResponse {
  /** For each update, the homework tasks it became. */
  tasksByEvent: Map<string, string[]>;
  /** Updates whose homework the planner could not place: they stay in the inbox, not "applied". */
  unplaced: string[];
  /** Full planner output + snapshot tasks, for structured diffs (2.1). */
  plan: CheckinPlan;
  tasks: CandidateTask[];
}

/**
 * An update that suggested only new work, none of which became a task: marking
 * it applied would hide it with nothing to show for it.
 */
export function cameToNothing(event: ApplyEvent, taskIds: readonly string[]): boolean {
  const parsed = LmsProposalSchema.safeParse(event.proposal);
  if (!parsed.success || taskIds.length > 0) return false;
  const { plannedWork, examChanges, examScopes, taskNotes } = parsed.data.changes;
  return plannedWork.length > 0 && examChanges.length + examScopes.length + taskNotes.length === 0;
}

/** Whether the planner found anything to do. */
function changesAnything(plan: CheckinPlan): boolean {
  return (
    plan.newTasks.length + plan.examChanges.length + plan.examScopes.length + plan.taskNotes.length + plan.examLinks.length > 0
  );
}

export async function applyEvents(
  deps: ApplyDeps,
  today: IsoDate,
  events: readonly ApplyEvent[],
  files: readonly CandidateAttachment[],
): Promise<ApplyOutcome> {
  const { changes, titlesByEvent } = mergeChanges(events);
  const label = events.map((event) => (event.courseName ? `${event.courseName} — ${event.title}` : event.title)).join('; ');
  const rawText = `${OKUL_PREFIX}${label}`.slice(0, 4000);
  const summary = events.length === 1 ? `Okuldan: ${label}`.slice(0, 300) : `Okuldan ${events.length} güncelleme uygulandı.`;

  const { data: log, error } = await deps.service
    .from('daily_logs')
    .insert({ user_id: deps.userId, log_date: today, raw_text: rawText.length >= 3 ? rawText : '/okul', status: 'pending' })
    .select('id')
    .single();
  if (error) throw dbError('record school update', error);

  const repo = new CheckinRepository(deps.service, deps.user, deps.userId);
  const claimed = await repo.claim(log.id);
  try {
    // The topics the homework sits on, even outside the study loop: the reader chose them from every topic.
    const context = await repo.loadContext(today, label, {
      keepTopicIds: changes.plannedWork.flatMap((work) => (work.topicId ? [work.topicId] : [])),
    });
    // A note goes on a task wherever its day is.
    const listed = new Set(context.tasks.map((task) => task.id));
    const named = [...new Set(changes.taskNotes.map((note) => note.taskId))].filter((id) => !listed.has(id));
    if (named.length > 0) {
      const { data, error: namedError } = await deps.user.from('tasks').select(TASK_COLUMNS).in('id', named);
      if (namedError) throw dbError('load noted tasks', namedError);
      for (const row of data) context.tasks.push(toCandidateTask(row));
    }
    const capacity = await repo.loadCapacity(today);
    // Only the files some homework names: an unnamed file must not be guessed onto a task.
    const namedFiles = new Set(changes.plannedWork.flatMap((work) => work.fileIds));
    const attachments = files.filter((file) => namedFiles.has(file.id));
    const plan = planCheckinEffects({
      logDate: today,
      extraction: { ...emptyExtraction(summary), ...changes },
      ...context,
      capacityByWeekday: capacity.capacityByWeekday,
      blockedWeekdays: capacity.blockedWeekdays,
      uncappedDates: capacity.uncappedDates,
      sideReservedByDate: capacity.sideReservedByDate,
      commandState: null,
      attachments,
    });
    if (plan.droppedReferences > 0) console.info(JSON.stringify({ event: 'lms_dropped_references', count: plan.droppedReferences }));

    const applied = await repo.apply(claimed.id, deps.model, plan);

    // The teacher's files join the homework they belong to.
    let filed = 0;
    for (const filing of plan.attachmentFilings) {
      if (!filing.task_id) continue;
      const { data, error: fileError } = await deps.service
        .from('attachments')
        .update({ task_id: filing.task_id })
        .eq('id', filing.attachment_id)
        .eq('user_id', deps.userId)
        .eq('origin', 'lms')
        .is('task_id', null)
        .select('id');
      if (fileError) {
        console.warn(JSON.stringify({ event: 'lms_file_filing_failed', message: fileError.message }));
        continue;
      }
      filed += data.length;
    }

    // Which tasks each update became: its homework, by title, top level only.
    const topLevel = plan.newTasks.filter((task) => task.parent_task_id === null);
    const tasksByEvent = new Map<string, string[]>();
    for (const [eventId, titles] of titlesByEvent) {
      const ids = topLevel.filter((task) => titles.includes(task.title)).map((task) => task.id);
      tasksByEvent.set(eventId, ids.slice(0, 10));
    }
    const unplaced = events.filter((event) => cameToNothing(event, tasksByEvent.get(event.id) ?? []));
    if (unplaced.length > 0) console.warn(JSON.stringify({ event: 'lms_work_unplaced', count: unplaced.length }));

    const lines = [
      ...describePlan({ plan, logDate: today, ...context, files: attachments }),
      ...unplaced.map((event) => ({
        kind: 'warning' as const,
        text: `"${event.courseName ? `${event.courseName} — ${event.title}` : event.title}" plana eklenemedi (konusu bulunamadı); okul güncellemelerinde bekliyor.`,
      })),
    ];
    const body: DailyCheckinResponse = {
      dailyLogId: claimed.id,
      summary: plan.summary,
      changes: lines,
      answers: answerQuestions({ questions: plan.questions, logDate: today, plan, ...context }),
      reminders: plan.reminders,
      undoneLogId: null,
      coveredDates: plan.coveredDates,
      attachmentNotes: [],
      updatedTaskIds: plan.taskUpdates.map((update) => update.task_id),
      createdTaskIds: applied.createdTaskIds,
      removedTaskIds: applied.removedTaskIds,
      movedTaskIds: applied.movedTaskIds,
      mistakesRecorded: applied.mistakesRecorded,
      struggles: [],
      reviewedTopicIds: [],
      scheduledReviews: [],
      unmatchedMentions: [],
    };
    await repo.saveResult(claimed.id, body, plan.capacityWaiver, plan);

    return {
      dailyLogId: claimed.id,
      summary: !changesAnything(plan)
        ? 'Planda değişecek bir şey çıkmadı.'
        : unplaced.length > 0
          ? `Okuldan ${events.length - unplaced.length} güncelleme uygulandı; ${unplaced.length} tanesi bekliyor.`
          : plan.summary || summary,
      changes: lines,
      applied: events.length - unplaced.length,
      filed,
      createdTaskIds: applied.createdTaskIds,
      tasksByEvent,
      unplaced: unplaced.map((event) => event.id),
      plan,
      tasks: context.tasks,
    };
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Okul güncellemesi uygulanamadı.';
    await repo.markFailed(claimed.id, message);
    throw error;
  }
}
