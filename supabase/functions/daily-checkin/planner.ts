// Deterministic translation of an LLM extraction into database effects.
// The LLM only classifies what happened; dates, SM-2 and task generation are
// decided here so they are testable and cannot be hallucinated.
import type {
  CheckinExtraction,
  CheckinReminder,
  CustomWorkKind,
  ExamFormat,
  ExamPointTableEntry,
} from '../_shared/contracts/daily-checkin.contract.ts';
import type {
  ExamKind,
  IsoDate,
  StudyStep,
  TaskSource as TaskSourceValue,
  TaskStatus,
  TaskType,
} from '../_shared/contracts/enums.contract.ts';
import { academicBudget, DEFAULT_DAILY_CAPACITY, sideWorkNote } from '../_shared/domain/capacity.ts';
import {
  buildCramPlan,
  composeMixedSet,
  CRAM_WINDOW_DAYS,
  type CramTopic,
  MIXED_MAX_TOPICS,
  MIXED_MIN_PER_TOPIC,
  MIXED_MIN_PROBLEMS,
  MIXED_MIN_TOPICS,
  MIXED_TARGET_PROBLEMS,
  MIXED_WEIGHT,
  masteryOf,
  riskOf,
} from '../_shared/domain/cram-plan.ts';
import { addDays, diffInDays, isoWeekday } from '../_shared/domain/dates.ts';
import { type ClearanceStrategy, type ClearedTask, planDayClearance } from '../_shared/domain/day-clearance.ts';
import { containerTaskIds } from '../_shared/domain/day-work.ts';
import { effortOf, stepCopy, taskTypeOf } from '../_shared/domain/loop-tasks.ts';
import { isModuleOpen, moduleClosedText } from '../_shared/domain/modules.ts';
import { isLoopFinished, type LoopTaskFacts, loopStepsOf, REVIEW_TASK_TYPE, sittingCopy } from '../_shared/domain/study-loop.ts';
import { doneBy, isStepDone, ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';
import { bySyllabusOrder } from '../_shared/domain/syllabus-order.ts';
import { planWeekShape, type ShapeDay, type ShapeMove, type ShapeTask, studyStepOf } from '../_shared/domain/week-shape.ts';
import type { DayBudget } from '../_shared/domain/workload.ts';
import {
  qualityForAccuracy,
  qualityForCompletion,
  qualityForFailure,
  type RecallQuality,
  type ReviewDecision,
  scheduleReview,
  type SrsState,
  startAfterLoop,
  WEAK_ACCURACY,
} from '../_shared/domain/spaced-repetition.ts';
import { dayStretchLabel, relativeDay, weekdayName } from './format.ts';

export interface CandidateTask {
  id: string;
  topicId: string;
  title: string;
  type: TaskType;
  /** Closed tasks are candidates too, so a later report can correct them. */
  status: TaskStatus;
  dueDate: IsoDate;
  targetCount: number | null;
  completedCount: number;
  estimatedMinutes: number | null;
  instructions: string | null;
  /** Where the task came from; homework carries a deadline that may not slip. */
  source: TaskSourceValue;
  /** Set when the task is a step of another: steps travel with their card. */
  parentTaskId: string | null;
  /** The exam a sprint task was made for; null for everything else. */
  originExamId: string | null;
  /** Marked urgent: kept where it is when a day has to shed work. */
  isPriority: boolean;
  /** Pinned by the student or MCP: automatic planners/moves/deletes leave it untouched. */
  pinned?: boolean;
  /** Extra study task on a topic whose study loop is already finished. */
  isExtra?: boolean;
  /** Scored task outcome: true (>=60%), false (<60%), null when unscored. */
  scorePassed?: boolean | null;
}

export interface CandidateTopic {
  id: string;
  /** "Kimyayı bu hafta dondur" reaches a task through its topic's course. */
  courseId: string;
  title: string;
  courseName: string;
  /** Which teaching week this topic belongs to; scopes "sadece ilk haftanın". */
  weekNumber: number | null;
  /** Place within its week, as the syllabus lists it. */
  position: number;
  srs: SrsState;
  /** When the next review is due; null/absent = never scheduled (counts as due). */
  nextReviewOn?: IsoDate | null;
  /**
   * The last day a review of this topic was counted — by a tap in the app or an
   * earlier report. A report describing the same day must not count it again.
   */
  lastReviewedOn?: IsoDate | null;
  /**
   * The loop steps really done — a skipped step is not one. While the ones
   * the study style finishes on are not all done the topic is in its loop,
   * and a report about it is learning, not a review: the schedule waits for
   * the loop to end.
   */
  loopSteps: readonly StudyStep[];
  /** topics.loop_style: the study style it was finished under, when the student has changed style since. */
  loopStyle?: string | null;
  /** Hidden per-course general topic for course-level tasks without a syllabus topic (2.9, KARARLAR #1). */
  isGeneral?: boolean;
  /** Marked "işlenmedi": planners and review generators skip it (2.10). */
  notCovered?: boolean;
  /** Optional chapter/unit label (2.10). */
  chapter?: string | null;
  /**
   * From taskRemovals(keepLoop: true) (2.6): preserved = done on a task since
   * removed (counts as done); skipped = removed without being done (does not).
   */
  loopPreservedSteps?: readonly string[];
  loopSkippedSteps?: readonly string[];
  /** Spaced reviews suppressed until this date (2.6). */
  reviewSuppressedUntil?: IsoDate | null;
}

/** Where a topic stands in its loop, for a "/" command: read from every task it ever had. */
export interface TopicLoopState {
  /** Loop steps really done, whatever kind of task did them (never a skipped one). */
  done: readonly StudyStep[];
  /**
   * Steps the student removed without doing them (taskRemovals keepLoop). Not
   * done: the loop is not finished by them and addWork adds them again as
   * ordinary loop work; automatic planners just do not bring them back.
   */
  skipped?: readonly StudyStep[];
  /** topics.loop_style: the study style it was finished under, when the student has changed style since. */
  style?: string | null;
  /** Work waiting, by the step it does the job of — or 'review' — and its day. */
  open: readonly { taskId: string; step: StudyStep | 'review'; dueDate: IsoDate }[];
  /** Whether its lecture has happened: 'taught', later 'this_week', or 'not_yet'. */
  taught: 'taught' | 'this_week' | 'not_yet';
}

/** One of the coming days: what it can hold and what is already on it. */
export interface CommandDay {
  date: IsoDate;
  budgetMinutes: number;
  plannedMinutes: number;
  /** An earlier report lifted this day's limit ("kapasiteyi aşabilirsin"). */
  uncapped: boolean;
  /** The budget is the day's own ("17–20 Aralık 60 dk"), not its weekday's (H6). */
  ownBudget?: boolean;
}

/**
 * The student's whole situation, sent with a "/" command so the model decides
 * from it rather than from a course name. Loaded only for commands.
 */
export interface CommandState {
  loops: Readonly<Record<string, TopicLoopState>>;
  days: readonly CommandDay[];
  /** Teaching weekdays per course (ISO, labs excluded). */
  teachingDays: Readonly<Record<string, readonly number[]>>;
  /** The teaching week each course is in on the report day; null when its term start is unknown. */
  termWeek: Readonly<Record<string, number | null>>;
  /** Topics each listed exam covers. */
  examTopics: Readonly<Record<string, readonly string[]>>;
}

/** Courses, only so a newly announced exam can be attached to one. */
export interface CandidateCourse {
  id: string;
  name: string;
}

export interface CandidateExam {
  id: string;
  courseId: string;
  title: string;
  examDate: IsoDate;
  kind?: ExamKind;
  startTime?: string | null;
  weightPercent?: number | null;
  durationMinutes?: number | null;
  location?: string | null;
  format?: ExamFormat | null;
  pointTable?: readonly ExamPointTableEntry[] | null;
}

/** What "vize için plan çıkar" needs to build the same plan the exam screen would. */
export interface CramContext {
  examId: string;
  topics: CramTopic[];
  /** Minutes other open work already holds on each day a sprint can cover. */
  committedByDate: Record<IsoDate, number>;
}

/** Open entries in the mistake book, so the student can close one by saying so. */
export interface CandidateMistake {
  id: string;
  topicId: string;
  body: string;
}

/**
 * What the student wrote when the clock stopped on the report date (Yarış
 * Mühendisi): context for reading the report, never an outcome by itself.
 */
export interface CandidateSessionNote {
  taskId: string | null;
  taskTitle: string | null;
  topicId: string;
  /** Their own sentence; null when they only picked a chip. */
  body: string | null;
  /** The chip, in Turkish ("İşlem / formül adımı"). */
  cause: string | null;
  estimate: number | null;
  actual: number;
}

/** A file attached to this check-in (a row of daily_log_attachments). */
export interface CandidateAttachment {
  id: string;
  filename: string;
}

// Row shapes consumed by public.apply_daily_checkin (snake_case on purpose).
export type TaskUpdateRow = {
  task_id: string;
  new_status: TaskStatus;
  confidence_level: number | null;
  /** Solved in this session — added to the running total. */
  problems_solved: number | null;
  /** Corrected total — replaces the running total. Set only for corrections. */
  completed_count: number | null;
  /** How many of them were right, when the student said. */
  correct_count: number | null;
  note: string | null;
  /** True when accuracy >= 60%, false below 60%; omitted when unscored. */
  score_passed?: boolean | null;
};

export type TopicReviewRow = {
  topic_id: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_on: IsoDate;
  // The rest is for the review history (record_checkin_reviews); the
  // transactional RPC reads only the columns above.
  quality: RecallQuality;
  /** The day the work happened, which is what the schedule counts from. */
  reviewed_on: IsoDate;
  confidence: number | null;
  correct_count: number | null;
  attempted_count: number | null;
  /** Practice before the due day: logged, but the interval did not grow. */
  early: boolean;
  task_id: string | null;
};

/** A task this report closed for an earlier day: its completion is dated to that day. */
export type CompletionDayRow = {
  task_id: string;
  completed_on: IsoDate;
};

/**
 * `manual` is work the student set themselves in the report: a day to do it on,
 * not a deadline. `exam_cram` is a sprint plan the report asked for.
 */
export type TaskSource = 'ai_checkin_reschedule' | 'ai_attachment' | 'homework' | 'manual' | 'exam_cram';

/**
 * A task the report asks to get rid of. Whether it is deleted outright or
 * merely set aside is decided in SQL, where the task's notes, sessions and
 * progress are visible: work the student actually touched is never destroyed.
 */
export type TaskRemovalRow = {
  task_id: string;
  reason: string | null;
  /** Preserve/skip removed loop steps so the topic does not fall back to unstarted (2.6; default true). */
  keep_loop: boolean;
  /** Suppress spaced-review generation for this topic until this date (2.6). */
  suppress_until?: IsoDate | null;
};

export type NewTaskRow = {
  /**
   * Generated here rather than by the database, because a step needs its
   * parent's id before either row exists.
   */
  id: string;
  parent_task_id: string | null;
  topic_id: string;
  type: TaskType;
  title: string;
  instructions: string | null;
  target_count: number | null;
  estimated_minutes: number | null;
  due_date: IsoDate;
  /** What a report creates is one of `TaskSource`; a step takes its card's, whatever that is. */
  source: TaskSourceValue;
  rescheduled_from_task_id: string | null;
  /** True for extra study added on a topic whose study loop is already finished (2.7) or custom work (2.9). */
  is_extra?: boolean;
  /** True when urgent custom work is marked priority on insert (2.9). */
  is_priority?: boolean;
};

/** A task that keeps everything it has and only changes the day it is due. */
export type TaskMoveRow = {
  task_id: string;
  due_date: IsoDate;
};

export type TopicFlagRow = {
  topic_id: string;
  has_advanced_material: boolean;
};

/**
 * Something the student got wrong, kept for the next time they meet the topic.
 * `body` is their own sentence — that is the part they read later; `concept`
 * is only a short label to group and deduplicate by.
 */
export type TopicMistakeRow = {
  topic_id: string;
  body: string;
  concept: string | null;
  task_id: string | null;
  /** Written down, but already behind them: kept for the record, not for review. */
  resolved: boolean;
};

/**
 * A difficulty the report named. Only a concrete one ("kısmi integralde u'yu
 * yanlış seçtim") is a mistake-book entry; a vague one ("integralde
 * zorlandım", a failed set with no word on why) is not something a student
 * can fix by reading it again — it moves the review forward and breeds a
 * remedial task, and the app offers to find where exactly it goes wrong.
 */
export type StruggleRow = {
  topic_id: string;
  task_id: string | null;
  label: string;
  detail: string | null;
  concrete: boolean;
  resolved: boolean;
};

/**
 * The editable fields of a task, in the column names SQL expects. A key that
 * is absent means "leave it alone" — the undo snapshot is built from exactly
 * the keys that are here, so nothing is restored that was never changed.
 */
export interface TaskEditFields {
  /** Present so the object can travel to the RPC as plain JSON. */
  [field: string]: string | number | boolean | Record<string, number> | undefined;
  title?: string;
  instructions?: string;
  type?: TaskType;
  target_count?: number;
  estimated_minutes?: number;
  starts_on?: IsoDate;
  day_allocations?: Record<IsoDate, number>;
  pinned?: boolean;
  topic_id?: string;
}

export type TaskEditRow = {
  task_id: string;
  fields: TaskEditFields;
};

/** Existing tasks becoming the steps of one piece of work. */
export type TaskGroupRow = {
  parent_task_id: string;
  child_task_ids: string[];
};

export type TaskNoteRow = {
  task_id: string;
  body: string;
};

/** Time the student says they spent, stored exactly like a hand-logged session. */
export type TimeLogRow = {
  task_id: string;
  minutes: number;
  on_date: IsoDate;
};

export type ExamChangeRow = {
  action: 'insert' | 'update' | 'delete';
  exam_id: string | null;
  course_id: string | null;
  kind: ExamKind | null;
  title: string | null;
  exam_date: IsoDate | null;
  start_time?: string | null;
  weight_percent?: number | null;
  duration_minutes?: number | null;
  location?: string | null;
  format?: ExamFormat | null;
  point_table?: ExamPointTableEntry[] | null;
};

export type MistakeResolutionRow = {
  mistake_id: string;
};

/** Study outside the plan, written down as work that is finished the moment it exists. */
export type ExtraWorkRow = {
  id: string;
  topic_id: string;
  type: TaskType;
  title: string;
  target_count: number | null;
  completed_count: number;
  correct_count: number | null;
  estimated_minutes: number;
  on_date: IsoDate;
  /** Minutes they said it took; a measured session, like one logged by hand. */
  session_minutes: number | null;
};

/** How an exam went, on the exam itself; its topics' schedule travels as topic reviews. */
export type ExamResultRow = {
  exam_id: string;
  outcome: number;
  note: string | null;
};

export type PriorityRow = {
  task_id: string;
  is_priority: boolean;
};

export type PinRow = {
  task_id: string;
  pinned: boolean;
};

export interface MoveMeta {
  cause: 'requested' | 'side_effect';
  reason?: string;
}

export interface PlanItemOutcome {
  status: 'applied' | 'skipped' | 'rejected';
  reason?: string;
  taskId?: string;
  taskIds?: string[];
}

/** The topics an exam covers, as the report states them. */
export type ExamScopeRow = {
  exam_id: string;
  topic_ids: string[];
  /** The whole list, or an addition to the one already there. */
  replace: boolean;
};

/**
 * A check-in file kept on a task or a topic, where the student will look for
 * it next time — copied there after the transaction, like any side record.
 */
export type AttachmentFilingRow = {
  /** The daily_log_attachments row the file comes from. */
  attachment_id: string;
  /** The task it is kept on; null keeps it on the topic alone. */
  task_id: string | null;
  topic_id: string;
  /** Who decided: a task read out of it, the model's placement, or the only candidate there was. */
  via: 'new_task' | 'placed' | 'inferred';
};

/** A sprint task created by this check-in, and the exam it belongs to. */
export type ExamLinkRow = {
  task_id: string;
  exam_id: string;
};

/** A question from the report, with the day it asks about already worked out. */
export interface PlanQuestion {
  kind: CheckinExtraction['infoRequests'][number]['kind'];
  /** The day for an agenda question; null for every other kind. */
  date: IsoDate | null;
}

/**
 * Decisions about the shape of the coming days that are not rows of their own
 * but that the student should hear about: which days lost their work, which
 * got a time limit, which courses were set aside.
 */
export interface ScheduleFacts {
  /** Days a "hiç çalışamadım" emptied. */
  missedDates: IsoDate[];
  /** Days given a time limit, with the minutes they got. */
  dayBudgets: { date: IsoDate; minutes: number }[];
  holds: { mode: 'pause' | 'only'; courseIds: string[]; from: IsoDate; until: IsoDate }[];
  /** Tasks closed by one "hepsini bitirdim", so the change list can say it in one line. */
  bulkCompletedTaskIds: string[];
  /**
   * Sprint plans built for an exam, told as one line each rather than task by
   * task. `kept`: tasks of an earlier sprint the new plan would have written
   * again exactly as they are — left in place instead of swapped for a twin.
   */
  examPlans: { examId: string; tasks: number; days: number; mixedSets: number; kept: number }[];
  swaps: { first: IsoDate; second: IsoDate }[];
  syllabusOrders: { from: IsoDate; until: IsoDate; moved: number }[];
  tidies: { from: IsoDate; until: IsoDate; paired: number }[];
  backlog: { action: 'spread' | 'close'; tasks: number }[];
}

export interface CheckinPlan {
  summary: string;
  /** Distinct days the report talked about, oldest first. */
  coveredDates: IsoDate[];
  taskUpdates: TaskUpdateRow[];
  /** Work finished on an earlier day than the report: capacity counts it there. */
  completionDays: CompletionDayRow[];
  topicReviews: TopicReviewRow[];
  topicFlags: TopicFlagRow[];
  topicMistakes: TopicMistakeRow[];
  /** Every difficulty named, concrete or not (StruggleRow); the concrete ones are also in topicMistakes. */
  struggles: StruggleRow[];
  newTasks: NewTaskRow[];
  taskRemovals: TaskRemovalRow[];
  /** Re-specified work: title, instructions, size, estimate, start day, day split. */
  taskEdits: TaskEditRow[];
  /** Existing tasks gathered under one parent, on request only. */
  taskGroups: TaskGroupRow[];
  taskNotes: TaskNoteRow[];
  timeLogs: TimeLogRow[];
  examChanges: ExamChangeRow[];
  /** Book entries the student says they have now. */
  mistakeResolutions: MistakeResolutionRow[];
  /** Work taken off a day the student closed. */
  taskMoves: TaskMoveRow[];
  /** Weekdays the student said they can never work on; empty when unchanged. */
  blockWeekdays: number[];
  /** Closed weekdays the student said they can work on again. */
  reopenWeekdays: number[];
  /** Days that were emptied, for the sentence the app shows afterwards. */
  clearedDates: IsoDate[];
  extraWork: ExtraWorkRow[];
  /** Containers whose steps become cards of their own. */
  taskUngroups: string[];
  examScopes: ExamScopeRow[];
  examResults: ExamResultRow[];
  priorities: PriorityRow[];
  /** Tasks whose pinned state changes in this check-in (also mirrored into taskEdits for persistence/undo). */
  pins: PinRow[];
  /** Cause and Turkish reason for each task move (keyed by task_id, kept separate from TaskMoveRow). */
  moveMeta: Readonly<Record<string, MoveMeta>>;
  /** Per-index outcomes for studySteps, plannedWork, mixedSetRequests, customWork, taskEdits, examChanges (2.2). */
  studyStepOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  plannedWorkOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  mixedSetOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  customWorkOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  taskEditOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  examChangeOutcomes: Readonly<Record<number, PlanItemOutcome>>;
  examLinks: ExamLinkRow[];
  /** Where each attached file is kept from now on. */
  attachmentFilings: AttachmentFilingRow[];
  /** Notifications for the phone to schedule. */
  reminders: CheckinReminder[];
  schedule: ScheduleFacts;
  questions: PlanQuestion[];
  /** What could not be done as asked, in the student's language. */
  notes: string[];
  /** Why a "/" command added each study task, by the new task's id. */
  stepReasons: Readonly<Record<string, string>>;
  /** The stretch this report lifted the capacity limit for; saved with it, gone if it is undone. */
  capacityWaiver: CapacityWaiver | null;
  /**
   * Lasting budgets this report sets for dates (H6): minutes, or null to give
   * the day its weekday's number back. Saved with the report, gone if it is undone.
   */
  dateBudgetChanges: { date: IsoDate; minutes: number | null }[];
  /** Days an earlier "kapasiteyi aşabilirsin" no longer covers, from this report on (H6). */
  unwaivedDates: IsoDate[];
  unmatchedMentions: string[];
  /** Ids the model returned that were not in the candidate lists (hallucinations). */
  droppedReferences: number;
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

/** Days a report let go over capacity: inclusive, on the student's calendar. */
export interface CapacityWaiver {
  from: IsoDate;
  until: IsoDate;
}

export interface PlanInput {
  logDate: IsoDate;
  extraction: CheckinExtraction;
  tasks: readonly CandidateTask[];
  topics: readonly CandidateTopic[];
  /** Only needed to place a newly announced exam; empty when nothing is announced. */
  courses?: readonly CandidateCourse[];
  exams?: readonly CandidateExam[];
  openMistakes?: readonly CandidateMistake[];
  /** What this student actually manages per weekday; the default is used when unknown. */
  capacityByWeekday?: Readonly<Record<number, number>>;
  /** Weekdays already closed on the profile: work is never moved onto them. */
  blockedWeekdays?: readonly number[];
  /** Topics each exam covers, for a result the report gives; loaded only then. */
  examTopicIds?: Readonly<Record<string, readonly string[]>>;
  /** Readiness of an exam's topics, for a plan the report asks for; loaded only then. */
  cramContexts?: readonly CramContext[];
  /** The whole state, for a "/" command; null for an ordinary report. */
  commandState?: CommandState | null;
  /** Days earlier reports lifted the capacity limit for. */
  uncappedDates?: readonly IsoDate[];
  /** Days with a lasting budget of their own (H6): it replaces the weekday's number. */
  dateBudgets?: Readonly<Record<IsoDate, number>>;
  /**
   * MAS deep work on the coming days (read-only). It comes off a day's usual
   * budget; a number the student gave for that day ("yarın 1 saatim var") is
   * about study time and stays as it is.
   */
  sideReservedByDate?: Readonly<Record<IsoDate, number>>;
  /** Files attached to this check-in: each is kept on the task or topic it belongs to. */
  attachments?: readonly CandidateAttachment[];
  /**
   * Mixed sets asked for by name ("bugüne kimyadan karışık set koy"). No
   * check-in reader offers them yet — only the assistant asks — so they come
   * beside the extraction rather than in it.
   */
  mixedSetRequests?: readonly MixedSetRequest[];
  /**
   * Exams whose sprint is asked for in add mode ("mevcutlara dokunma"): every
   * task already there stays, and only what is missing is added.
   */
  addOnlySprintExamIds?: readonly string[];
  /**
   * One step of a card moved by itself ("yalnızca Feynman'ı cumaya al"). The
   * check-in reader does not offer it: a move normally takes the whole sitting.
   */
  stepMoves?: readonly StepMove[];
  /** Explicit pin/unpin requests (2.3). */
  pins?: readonly { taskId: string; pinned: boolean }[];
  /** Per-task removal options for 2.6 (`keepLoop` defaults true; optional `suppressUntil`). */
  removalOptions?: Readonly<Record<string, { keepLoop?: boolean; suppressUntil?: IsoDate | null }>>;
  /** Structured task field edits including topic re-binding and notes (2.9). */
  extraTaskEdits?: readonly ExtraTaskEditRequest[];
  /** Non-loop custom work items (2.9). */
  customWork?: readonly CustomWorkRequest[];
  /** Rich exam calendar mutations with full metadata & app-chosen ids (1.2). */
  extraExamChanges?: readonly RichExamChangeRequest[];
  /** Standing plan rule: warn when placing a new topic on the eve of its course's exam (2.8). */
  noNewTopicBeforeExam?: boolean;
  /** Whether studySteps auto-prepend missing prerequisites (default true; MCP addWork defaults false). */
  includePrerequisites?: boolean;
  /** Study-step indices that explicitly disable prerequisite auto-add. */
  studyStepNoPrereqs?: ReadonlySet<number>;
  /** The parts of the app the student turned off (profiles.hidden_modules): no work is made for them. */
  hiddenModules?: readonly string[];
  /** How the student studies a topic (profiles.study_style): which steps, how they are written, when a loop ends. */
  studyStyle?: StudyStyle;
}

export interface ExtraTaskEditRequest {
  taskId: string;
  title?: string;
  estimateMinutes?: number;
  note?: string;
  topicId?: string;
}

export interface CustomWorkRequest {
  courseId: string;
  topicId: string;
  title: string;
  kind: CustomWorkKind;
  dueInDays: number;
  dueDate?: IsoDate | null;
  estimateMinutes: number;
  steps?: readonly string[];
  urgent?: boolean;
}

export interface RichExamChangeRequest {
  action: 'insert' | 'update' | 'delete';
  examId?: string | null;
  courseId?: string | null;
  kind?: ExamKind | null;
  title?: string | null;
  examDate?: IsoDate | null;
  startTime?: string | null;
  durationMinutes?: number | null;
  location?: string | null;
  format?: ExamFormat | null;
  pointTable?: readonly ExamPointTableEntry[] | null;
  weightPercent?: number | null;
}

/** A step going to another day while the rest of its card stays. */
export interface StepMove {
  taskId: string;
  /** The day, counted from the report date. */
  dueInDays: number;
}

/** One interleaved set on named topics, on one day. */
export interface MixedSetRequest {
  /** Two to four topics; the weakest becomes "A" whatever the order given. */
  topicIds: readonly string[];
  /** Questions in the set; null = the sprint's usual twelve. */
  problemCount: number | null;
  /** The day, counted from the report date. */
  dueInDays: number;
}

/** Caps applied to model output: the wire schema no longer advertises limits. */
const MAX_TASK_OUTCOMES = 30;
const MAX_STRUGGLES = 10;
const MAX_MENTIONS = 10;
const MAX_PROBLEMS_SOLVED = 9_999;

/** Rescheduled work is spread so no single day receives more than this many new tasks. */
const MAX_NEW_TASKS_PER_DAY = 3;
/** Room for a "/" command's study work (a learning task is three rows) beside everything else. */
const MAX_NEW_TASKS = 60;
const STRUGGLE_DRILL_PROBLEMS = 5;
const MAX_ATTACHMENT_TASKS = 10;
const MAX_PLANNED_WORK = 30;
const MAX_WAIVERS = 5;
/** How far ahead a capacity waiver may reach: the window every day-moving field works in. */
const WAIVER_DAYS = 14;
/** A "/" command's study steps: entries read, and rows they may write. */
const MAX_STUDY_STEPS = 48;
const MAX_STUDY_STEP_ROWS = 60;
/**
 * How far ahead a command places study work: the window its STATE shows. A
 * call that asks for a later day loads a longer state (commandHorizonDays),
 * up to COMMAND_MAX_DAYS; a day past the state's last day is refused with
 * DATE_OUT_OF_RANGE, never moved to an earlier day (bug report H4).
 */
export const COMMAND_DAYS = 14;
export const COMMAND_MAX_DAYS = 60;

/** Days of state a call needs: the default window, or up to its furthest asked day. */
export function commandHorizonDays(dueInDays: readonly (number | undefined)[]): number {
  const furthest = Math.max(0, ...dueInDays.filter((n): n is number => Number.isFinite(n)).map((n) => Math.round(n)));
  return Math.min(COMMAND_MAX_DAYS, Math.max(COMMAND_DAYS, furthest + 1));
}

/** "DATE_OUT_OF_RANGE: …" for a day past the state's window; null when the day fits. */
function outOfRange(dueInDays: number, logDate: IsoDate, windowDays: number): string | null {
  if (!Number.isFinite(dueInDays) || Math.round(dueInDays) <= windowDays - 1) return null;
  const last = addDays(logDate, windowDays - 1);
  return (
    `DATE_OUT_OF_RANGE: ${addDays(logDate, Math.round(dueInDays))} bu işlem için çok ileri; en geç ${last} ` +
    `(${windowDays - 1} gün sonrası) seçilebilir. İş eklenmedi, başka bir güne de kaydırılmadı.`
  );
}
/** Mixed sets asked for by name, per report, and the most questions one may hold. */
const MAX_ASKED_SETS = 10;
const MAX_SET_PROBLEMS = 40;
const LOOP_RANK: Record<StudyStep | 'review', number> = {
  concept_note: 0,
  feynman: 1,
  quiz: 2,
  advanced_problems: 3,
  review: 4,
};
const SAME_SITTING: readonly StudyStep[] = ['concept_note', 'feynman'];
const MAX_REMOVALS = 40;
/** "Tüm görevleri İngilizce yap" renames the whole week, not a handful. */
const MAX_EDITS = 80;
const MAX_GROUPS = 5;
const MAX_GROUP_CHILDREN = 20;
const MAX_NOTES = 10;
const MAX_TIME_LOGS = 20;
const MAX_EXAM_CHANGES = 10;
const MAX_RESOLUTIONS = 20;
/** A hand-written split covers a week or two, not a term. */
const MAX_ALLOCATION_DAYS = 14;
const MAX_TOPIC_FLAGS = 10;
/** Enough to be useful before a review, few enough to actually read. */
const MAX_MISTAKES_PER_TOPIC = 3;
/** A catch-up report can reach back two weeks; older than that is history. */
const MAX_DAYS_AGO = 14;
/** A deadline further out than this is a misread, not a deadline. */
const MAX_DAYS_AHEAD = 120;
/** How far ahead a day may be closed, and how far the work may be spread. */
const CLEAR_WINDOW_DAYS = 14;
/** Days narrowed by MAS deep work that a report names; more would bury the rest. */
const MAX_SIDE_NOTES = 3;
const MAX_CLEARANCES = 7;
const MAX_MOVES = 40;
const MAX_DAY_TARGETS = 7;
/** More cards than this in one day is not a target, it is a misread. */
const MAX_MAIN_TASKS_PER_DAY = 12;
const MAX_BULK_OUTCOMES = 7;
const MAX_DAY_LOADS = 7;
/** A lasting day budget or a waiver removal covers at most a month in one go. */
const DAY_BUDGET_STRETCH = 31;
const MAX_HOLDS = 5;
const MAX_QUESTIONS = 6;
/**
 * "Yarın çok yoğunum, hafif olsun" names no number, and the model is not
 * allowed to invent one. The app's answer: half of what that weekday usually
 * holds — enough to keep the cycle moving, light enough to be believed.
 */
const LIGHT_DAY_SHARE = 0.5;
const MIN_LIGHT_DAY_MINUTES = 15;
/** A final can sit a term away; a date past this is a misread year. */
const MAX_EXAM_DAYS_AHEAD = 366;
/** Which card gives up a crowded day first: the one furthest along the cycle. */
const KEEP_RANK: Partial<Record<TaskType, number>> = {
  learning: 0,
  concept_note: 0,
  feynman: 1,
  quiz: 3,
  advanced_problems: 4,
};
/** Homework and everything outside the loop sits between the page and the quiz. */
const DEFAULT_KEEP_RANK = 2;
const MAX_EXTRA_WORK = 10;
const MAX_UNGROUPS = 30;
const MAX_SWAPS = 3;
const MAX_STRETCH_OPS = 2;
const MAX_SCOPES = 5;
/** "Haftayı düzenle" with no end named: the week that starts there. */
const DEFAULT_STRETCH_DAYS = 6;
const MAX_PRIORITIES = 10;
const MAX_EXAM_PLANS = 2;
/** A sprint is a week of evenings; more steps than this is not a sprint. */
const MAX_CRAM_TASKS = 40;
const MAX_REMINDERS = 5;
/** A reminder further out than this is the calendar's job, not a check-in's. */
const MAX_REMINDER_DAYS_AHEAD = 60;
/** "Yarın hatırlat" with no hour: the morning, when the day can still be arranged around it. */
const DEFAULT_REMINDER_TIME = '09:00';
/** A topic the student names as the hard part of an exam fails, however the exam went. */
const HARD_TOPIC_QUALITY: RecallQuality = 2;

/**
 * A score, as a verdict. The score is the one objective thing an exam leaves
 * behind, so when the student gives one it outranks how they felt about it.
 */
function outcomeForScore(percent: number): 1 | 2 | 3 | 4 | 5 {
  if (percent >= 85) return 5;
  if (percent >= 70) return 4;
  if (percent >= 55) return 3;
  if (percent >= 40) return 2;
  return 1;
}
/**
 * Work that can still be moved: only what is left to do. A finished or set-aside
 * task keeps the day it happened on, and a `rescheduled` one has already been
 * replaced by a fresh task with a day of its own.
 */
const MOVABLE_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>(['pending', 'in_progress']);

/**
 * Steps that go with a removed group. Removing a parent (a mixed set such as
 * a mock_exam, or a loop container) also deletes or sets aside every child
 * step that is not finished (apply_checkin_edits 6a/6c); finished steps stay.
 * Returns those child ids per removed parent, so previews and budgets show the
 * same thing apply does. Steps that are themselves in the removal list are left
 * out. Bug report, extra observation: a dry_run of a group removal showed only
 * the group row.
 */
export function removalCascade(
  removals: readonly Pick<TaskRemovalRow, 'task_id'>[],
  tasks: readonly Pick<CandidateTask, 'id' | 'parentTaskId' | 'status'>[],
): Map<string, string[]> {
  const named = new Set(removals.map((removal) => removal.task_id));
  const cascade = new Map<string, string[]>();
  for (const task of tasks) {
    if (!task.parentTaskId || !named.has(task.parentTaskId) || named.has(task.id)) continue;
    if (task.status === 'completed' || task.status === 'skipped') continue;
    const list = cascade.get(task.parentTaskId) ?? [];
    list.push(task.id);
    cascade.set(task.parentTaskId, list);
  }
  return cascade;
}
/** A task with no estimate still takes time; the same assumption the spread makes. */
const ASSUMED_TASK_MINUTES = 30;

const clamp = (text: string | null, max: number): string | null =>
  text === null ? null : text.trim().slice(0, max) || null;

/** Confidence is a 1–5 scale; anything else is coerced rather than rejected. */
const clampConfidence = (value: number | null): number | null =>
  value === null ? null : Math.min(5, Math.max(1, Math.round(value)));

/**
 * A `YYYY-MM-DD` the model wrote, when it is a real day inside the range.
 * "2026-02-30" is not a date, however well it matches the pattern, and a date
 * outside the range is a misread — dropped, never clamped into a wrong day.
 */
const validDate = (text: string | null, min: IsoDate, max: IsoDate): IsoDate | null => {
  const value = text?.trim() ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return value >= min && value <= max ? value : null;
};

/** Keeps `problems_solved` inside the column's smallint range. */
const clampSolved = (value: number | null): number | null =>
  value === null ? null : Math.min(MAX_PROBLEMS_SOLVED, Math.max(0, Math.round(value)));

/**
 * What the retry task should say. The student's own description of the slip is
 * more use here than a tidy label, so it is passed straight through.
 */
function remedialInstructions(concept: string | null, detail: string | null, fallback: string | null): string | null {
  if (concept === null && detail === null) return fallback;
  const subject = concept ?? 'takıldığın yer';
  const because = detail === null ? '' : ` Kendi notun: "${detail}".`;
  return `Önce ${subject} konusunu kaynağa bakmadan yeniden çıkar, sonra sorulara dön.${because}`;
}

/** A draft without a date: the scheduler assigns one unless the file gave a deadline. */
type Draft = Omit<NewTaskRow, 'due_date' | 'id' | 'parent_task_id'> & {
  fixed_due_date?: IsoDate;
  id?: string;
  parent_task_id?: string | null;
  /** Steps take their parent's day, whatever day that turns out to be. */
  follows_parent?: string;
};

const MAX_STEPS_PER_TASK = 10;

/** What a review rested on: shown later as "güven 4/5 · 8/10 doğru". */
interface ReviewDetail {
  confidence: number | null;
  correctCount: number | null;
  attemptedCount: number | null;
  taskId: string | null;
}

const NO_DETAIL: ReviewDetail = { confidence: null, correctCount: null, attemptedCount: null, taskId: null };

export function planCheckinEffects({
  logDate,
  extraction,
  tasks,
  topics,
  capacityByWeekday,
  blockedWeekdays = [],
  courses = [],
  exams = [],
  openMistakes = [],
  examTopicIds = {},
  cramContexts = [],
  commandState = null,
  uncappedDates = [],
  dateBudgets = {},
  attachments = [],
  sideReservedByDate = {},
  mixedSetRequests = [],
  addOnlySprintExamIds = [],
  stepMoves = [],
  pins: requestedPins = [],
  removalOptions = {},
  extraTaskEdits = [],
  customWork = [],
  extraExamChanges = [],
  noNewTopicBeforeExam = false,
  includePrerequisites = true,
  studyStepNoPrereqs,
  hiddenModules = [],
  studyStyle = ORIGINAL_STYLE,
}: PlanInput): CheckinPlan {
  const reviewsOpen = isModuleOpen(hiddenModules, 'spaced_review');
  const style = STUDY_STYLE[studyStyle];
  const bookOpen = isModuleOpen(hiddenModules, 'notebook');
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const topicById = new Map(topics.map((t) => [t.id, t]));

  /**
   * Homework is usually announced by course, not by topic ("fizikten bir ödev
   * var"). Rather than dropping it, the course is matched against the topic
   * list and the most recent topic of that course takes it — that is where the
   * student is working right now. Ambiguity is not guessed at: two matching
   * courses mean no match.
   */
  const topicForCourseMention = (text: string): string | null => {
    const haystack = text.toLocaleLowerCase('tr');
    const byCourse = new Map<string, CandidateTopic[]>();
    for (const topic of topics) {
      byCourse.set(topic.courseName, [...(byCourse.get(topic.courseName) ?? []), topic]);
    }

    const hits: CandidateTopic[] = [];
    for (const [courseName, courseTopics] of byCourse) {
      const token = courseName.toLocaleLowerCase('tr').split(/[\s·-]+/)[0] ?? '';
      if (token.length < 3 || !haystack.includes(token)) continue;
      const latest = [...courseTopics].sort((a, b) => (a.weekNumber ?? 0) - (b.weekNumber ?? 0)).at(-1);
      if (latest) hits.push(latest);
    }
    return hits.length === 1 ? (hits[0]?.id ?? null) : null;
  };

  const taskUpdates: TaskUpdateRow[] = [];
  const drafts: Draft[] = [];
  // A catch-up report ("pazartesi şunu, dün bunu") spreads over several days;
  // the review schedule must start from the day the work really happened.
  const worstQualityByTopic = new Map<string, RecallQuality>();
  /** What the worst review rested on, for the history the student reads later. */
  const reviewDetailByTopic = new Map<string, ReviewDetail>();
  const reviewDateByTopic = new Map<string, IsoDate>();
  const coveredDates = new Set<IsoDate>();
  const completionDays: CompletionDayRow[] = [];

  const dayOf = (daysAgo: number | null): IsoDate => {
    if (daysAgo === null || !Number.isFinite(daysAgo)) return logDate;
    const clamped = Math.min(MAX_DAYS_AGO, Math.max(0, Math.round(daysAgo)));
    return addDays(logDate, -clamped);
  };
  const handledTaskIds = new Set<string>();
  const remediatedTopicIds = new Set<string>();
  // The mistake book: what went wrong, attached to the topic it belongs to.
  const mistakesByTopic = new Map<string, TopicMistakeRow[]>();
  const noteMistake = (
    topicId: string,
    detail: string | null,
    concept: string | null,
    taskId: string | null,
    resolved = false,
  ): void => {
    // The student's own words first; the label is the fallback, not the entry.
    const text = clamp(detail, 300) ?? clamp(concept, 300);
    if (!text) return;
    const current = mistakesByTopic.get(topicId) ?? [];
    if (current.length >= MAX_MISTAKES_PER_TOPIC) return;
    if (current.some((entry) => entry.body.toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) return;
    mistakesByTopic.set(topicId, [
      ...current,
      { topic_id: topicId, body: text, concept: clamp(concept, 120), task_id: taskId, resolved },
    ]);
  };
  const struggles: StruggleRow[] = [];
  /**
   * A difficulty the report named: always listed for the student, written into
   * the mistake book only when it says what exactly went wrong.
   */
  const noteStruggle = (struggle: StruggleRow): void => {
    const label = clamp(struggle.label, 120);
    if (!label) return;
    const detail = clamp(struggle.detail, 300);
    // With Defter off there is no book to write into: the difficulty is still named, never filed.
    const concrete = bookOpen && struggle.concrete && detail !== null;
    if (concrete) noteMistake(struggle.topic_id, detail, label, struggle.task_id, struggle.resolved);
    // Once a topic and label: the task's line and a struggle with the same name are one difficulty.
    const key = `${struggle.topic_id}|${label.toLocaleLowerCase('tr')}`;
    if (struggles.length >= MAX_STRUGGLES || struggles.some((row) => `${row.topic_id}|${row.label.toLocaleLowerCase('tr')}` === key)) {
      return;
    }
    struggles.push({ ...struggle, label, detail, concrete });
  };
  let droppedReferences = 0;
  /** What could not be done as asked, in the student's language. */
  const notes: string[] = [];

  // "Kapasiteyi aşabilirsin": those days stop being full. What this report
  // lifts is added to what earlier reports still lift (their reports not
  // undone); nothing is moved off such a day for being over its minutes.
  const stretches: CapacityWaiver[] = extraction.capacityWaivers
    .slice(0, MAX_WAIVERS)
    .filter((waiver) => Number.isFinite(waiver.daysAhead))
    .map((waiver) => {
      const first = Math.min(WAIVER_DAYS, Math.max(0, Math.round(waiver.daysAhead)));
      const last =
        waiver.untilDaysAhead === null || !Number.isFinite(waiver.untilDaysAhead)
          ? first
          : Math.min(WAIVER_DAYS, Math.max(first, Math.round(waiver.untilDaysAhead)));
      return { from: addDays(logDate, first), until: addDays(logDate, last) };
    });
  // One stretch per report: from the earliest day said to the latest.
  const capacityWaiver: CapacityWaiver | null =
    stretches.length === 0
      ? null
      : {
          from: stretches.map((stretch) => stretch.from).sort()[0]!,
          until: stretches.map((stretch) => stretch.until).sort().at(-1)!,
        };
  const uncapped = new Set<IsoDate>(uncappedDates);
  if (capacityWaiver !== null) {
    for (let day = capacityWaiver.from; day <= capacityWaiver.until; day = addDays(day, 1)) uncapped.add(day);
  }
  // "Aşma iznini kaldır": the limit holds again on those days (H6). Said in
  // the same report as a waiver, the removal wins for the days it names.
  const unwaivedDates: IsoDate[] = [];
  for (const removal of extraction.capacityWaiverRemovals.slice(0, MAX_WAIVERS)) {
    if (!Number.isFinite(removal.daysAhead)) continue;
    const first = Math.min(COMMAND_MAX_DAYS - 1, Math.max(0, Math.round(removal.daysAhead)));
    const last =
      removal.untilDaysAhead === null || !Number.isFinite(removal.untilDaysAhead)
        ? first
        : Math.min(first + DAY_BUDGET_STRETCH - 1, COMMAND_MAX_DAYS - 1, Math.max(first, Math.round(removal.untilDaysAhead)));
    for (let ahead = first; ahead <= last; ahead++) {
      const day = addDays(logDate, ahead);
      if (unwaivedDates.includes(day)) continue;
      unwaivedDates.push(day);
      uncapped.delete(day);
    }
  }
  if (unwaivedDates.length > 0) {
    notes.push(`${dayStretchLabel(unwaivedDates)}: kapasite sınırı yeniden geçerli.`);
  }

  const recordQuality = (topicId: string, quality: RecallQuality, day: IsoDate, detail: ReviewDetail = NO_DETAIL) => {
    const previous = worstQualityByTopic.get(topicId);
    if (previous === undefined || quality < previous) {
      worstQualityByTopic.set(topicId, quality);
      reviewDetailByTopic.set(topicId, detail);
    }
    // The most recent day wins: that is when the topic was last seen.
    const currentDay = reviewDateByTopic.get(topicId);
    if (currentDay === undefined || day > currentDay) reviewDateByTopic.set(topicId, day);
  };

  // --- Cards. A container and the steps listed under it are one piece of work:
  // they finish together and they move together.
  const leaderOf = (task: CandidateTask): string =>
    task.parentTaskId !== null && taskById.has(task.parentTaskId) ? task.parentTaskId : task.id;
  const cardMembers = new Map<string, CandidateTask[]>();
  for (const task of tasks) cardMembers.set(leaderOf(task), [...(cardMembers.get(leaderOf(task)) ?? []), task]);
  /** A container whose steps are listed: its status is theirs to decide, and its minutes are theirs. */
  const hasListedSteps = new Set(tasks.filter((task) => leaderOf(task) !== task.id).map(leaderOf));
  const courseOf = (task: CandidateTask): string | null => topicById.get(task.topicId)?.courseId ?? null;

  // --- "Bugünkü her şeyi bitirdim", "bugün hiç çalışamadım".
  //
  // The model says which DAY and which courses; which tasks that means is read
  // off the list here, where a missed task cannot be. A task the report names
  // on its own keeps its own outcome; a statement narrowed to some courses
  // beats the unnarrowed one ("fizikte hiçbir şey yapmadım, geri kalan her
  // şeyi bitirdim").
  /** The tasks named, and every step of any container among them. */
  const withSteps = (ids: readonly string[]): Set<string> =>
    new Set(
      ids.flatMap((id) => {
        const task = taskById.get(id);
        if (!task) return [];
        return leaderOf(task) === task.id ? (cardMembers.get(id) ?? [task]).map((member) => member.id) : [id];
      }),
    );
  const named = withSteps(extraction.taskOutcomes.map((outcome) => outcome.taskId));
  const bulkClaimed = new Set<string>();
  const bulkCompleted: CheckinExtraction['taskOutcomes'] = [];
  const missedTaskIds = new Set<string>();
  const missedDates = new Set<IsoDate>();
  const bulks = extraction.bulkOutcomes
    .slice(0, MAX_BULK_OUTCOMES)
    .sort((a, b) => Number(a.courseIds.length === 0) - Number(b.courseIds.length === 0));
  for (const bulk of bulks) {
    const day = dayOf(bulk.daysAgo);
    const onlyCourses = new Set(bulk.courseIds);
    const except = withSteps(bulk.exceptTaskIds);
    for (const task of tasks) {
      if (task.dueDate !== day || !MOVABLE_STATUSES.has(task.status) || bulkClaimed.has(task.id)) continue;
      if (named.has(task.id) || except.has(task.id)) continue;
      const course = courseOf(task);
      if (onlyCourses.size > 0 && (course === null || !onlyCourses.has(course))) continue;
      bulkClaimed.add(task.id);
      if (bulk.outcome === 'not_attempted') {
        missedTaskIds.add(task.id);
        missedDates.add(day);
      } else if (!hasListedSteps.has(task.id)) {
        // A container is finished by its steps, never directly.
        bulkCompleted.push({
          taskId: task.id,
          outcome: 'completed',
          problemsSolved: null,
          correctCount: null,
          daysAgo: bulk.daysAgo,
          correctsEarlierReport: false,
          confidence: null,
          weakConcept: null,
          weakResolved: false,
          weakDetail: null,
          weakConcrete: false,
        });
      }
    }
  }

  for (const outcome of [...extraction.taskOutcomes.slice(0, MAX_TASK_OUTCOMES), ...bulkCompleted]) {
    const task = taskById.get(outcome.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (handledTaskIds.has(task.id)) continue;
    handledTaskIds.add(task.id);

    const weakConcept = clamp(outcome.weakConcept, 120);
    const weakDetail = clamp(outcome.weakDetail, 300);
    // "Takıldım ama hallettim" is a solved problem, not an open weakness: it is
    // written down, but it neither shortens the review interval nor breeds a
    // remedial task.
    const weakResolved = outcome.weakResolved === true;
    // A sticking point the student names is listed whatever the outcome was,
    // and goes in the book when it is a concrete mistake: "bitirdim ama molde
    // birimi ters çevirdim" is exactly the sentence worth reading before the
    // next round — in their words, not summarised. "Molde zorlandım" is not.
    if (weakConcept !== null || weakDetail !== null) {
      noteStruggle({
        topic_id: task.topicId,
        task_id: task.id,
        label: weakConcept ?? task.title,
        detail: weakDetail,
        concrete: outcome.weakConcrete === true,
        resolved: weakResolved,
      });
    }
    /** A struggle the report shows without naming it: no entry, only the offer to find it. */
    const noteUnnamed = (detail: string): void => {
      if (weakConcept === null && weakDetail === null) {
        noteStruggle({ topic_id: task.topicId, task_id: task.id, label: task.title, detail, concrete: false, resolved: weakResolved });
      }
    };
    const confidence = clampConfidence(outcome.confidence);
    const problemsSolved = clampSolved(outcome.problemsSolved);
    const happenedOn = dayOf(outcome.daysAgo);
    coveredDates.add(happenedOn);
    const remaining = task.targetCount === null ? null : Math.max(0, task.targetCount - task.completedCount);
    const correct = clampSolved(outcome.correctCount);

    // Accuracy, when it was reported, is what the review schedule listens to:
    // "ten done" says nothing that "six of ten right" does not say better.
    const attempted = problemsSolved ?? remaining ?? task.targetCount;
    const accuracy = correct !== null && attempted !== null && attempted > 0 ? correct / attempted : null;
    const qualityOf = (fallback: RecallQuality): RecallQuality =>
      accuracy === null ? fallback : qualityForAccuracy(accuracy);
    const accuracyIsWeak = accuracy !== null && accuracy < WEAK_ACCURACY;
    const base = {
      task_id: task.id,
      confidence_level: confidence,
      note: weakConcept,
      completed_count: null,
      correct_count: correct,
      ...(accuracy !== null ? { score_passed: !accuracyIsWeak } : {}),
    };
    const detail: ReviewDetail = {
      confidence,
      correctCount: accuracy === null ? null : correct,
      attemptedCount: accuracy === null ? null : attempted,
      taskId: task.id,
    };
    /** A solved difficulty is scored as the finish it was, not as a failure. */
    const qualityAfterStruggle = (fallback: RecallQuality): RecallQuality =>
      weakResolved && accuracy === null ? qualityForCompletion(confidence) : qualityOf(fallback);

    // --- Correction: the reported number is the new TOTAL, and the status is
    // recomputed from it — including re-opening a task that was marked done.
    if (outcome.correctsEarlierReport) {
      const total = problemsSolved ?? task.completedCount;
      const reachedTarget = task.targetCount !== null && total >= task.targetCount;
      const status: TaskStatus =
        outcome.outcome === 'failed'
          ? 'failed'
          : outcome.outcome === 'not_attempted'
            ? 'pending'
            : reachedTarget || (task.targetCount === null && outcome.outcome === 'completed')
              ? 'completed'
              : total > 0
                ? 'in_progress'
                : 'pending';

      taskUpdates.push({
        ...base,
        new_status: status,
        problems_solved: null,
        completed_count: Math.max(0, total),
        note: weakConcept ?? 'Önceki rapor düzeltildi.',
      });

      if (outcome.outcome === 'failed') {
        recordQuality(task.topicId, qualityOf(qualityForFailure(confidence)), happenedOn, detail);
      } else if (status === 'completed') {
        recordQuality(task.topicId, qualityOf(qualityForCompletion(confidence)), happenedOn, detail);
      }
      continue; // a correction never creates follow-up work on its own
    }

    switch (outcome.outcome) {
      case 'completed': {
        taskUpdates.push({ ...base, new_status: 'completed', problems_solved: problemsSolved ?? remaining });
        if (happenedOn < logDate) completionDays.push({ task_id: task.id, completed_on: happenedOn });
        recordQuality(task.topicId, qualityOf(qualityForCompletion(confidence)), happenedOn, detail);
        // Finished, but mostly wrong: the work is done and the topic is not.
        if (accuracyIsWeak) noteUnnamed(`isabet ${correct}/${attempted}`);
        if (accuracyIsWeak && !remediatedTopicIds.has(task.topicId)) {
          remediatedTopicIds.add(task.topicId);
          drafts.push({
            topic_id: task.topicId,
            type: task.type,
            title: clamp(`Tekrar: ${task.title}`, 200) ?? task.title,
            instructions: weakConcept
              ? `Bu turda isabet düşüktü (${correct}/${attempted}). Önce ${weakConcept} konusunu tekrar çıkar, sonra soruya dön.`
              : `Bu turda isabet düşüktü (${correct}/${attempted}). Yanlışlarını tek tek çöz.`,
            target_count: remaining === null ? null : Math.max(1, Math.ceil((task.targetCount ?? 0) / 2)),
            estimated_minutes: task.estimatedMinutes,
            source: 'ai_checkin_reschedule',
            rescheduled_from_task_id: task.id,
          });
        }
        break;
      }
      case 'partial': {
        const solved = problemsSolved;
        const finished = remaining !== null && solved !== null && solved >= remaining;
        // "Made progress but understood little" is a failed attempt in every way
        // that matters: it needs re-spacing and a remedial task.
        if (!finished && confidence !== null && confidence <= 2) {
          taskUpdates.push({ ...base, new_status: 'failed', problems_solved: solved });
          noteUnnamed('anlamadan ilerledim');
          recordQuality(task.topicId, qualityAfterStruggle(qualityForFailure(confidence)), happenedOn, detail);
          if (weakResolved) break; // sorted out already: no remedial work
          remediatedTopicIds.add(task.topicId);
          const left = remaining === null ? null : remaining - (solved ?? 0);
          drafts.push({
            topic_id: task.topicId,
            type: task.type,
            title: clamp(`Tekrar: ${task.title}`, 200) ?? task.title,
            instructions: remedialInstructions(weakConcept, weakDetail, task.instructions),
            target_count:
              task.targetCount === null ? null : Math.max(1, left !== null && left > 0 ? left : Math.ceil(task.targetCount / 2)),
            estimated_minutes: task.estimatedMinutes,
            source: 'ai_checkin_reschedule',
            rescheduled_from_task_id: task.id,
          });
          break;
        }
        taskUpdates.push({ ...base, new_status: finished ? 'completed' : 'in_progress', problems_solved: solved });
        if (finished && happenedOn < logDate) completionDays.push({ task_id: task.id, completed_on: happenedOn });
        break;
      }
      case 'failed': {
        taskUpdates.push({ ...base, new_status: 'failed', problems_solved: problemsSolved });
        noteUnnamed('takıldım');
        recordQuality(task.topicId, qualityAfterStruggle(qualityForFailure(confidence)), happenedOn, detail);
        if (weakResolved) break; // sorted out already: no remedial work
        remediatedTopicIds.add(task.topicId);
        const left = remaining === null ? null : remaining - (problemsSolved ?? 0);
        drafts.push({
          topic_id: task.topicId,
          type: task.type,
          title: clamp(`Tekrar: ${task.title}`, 200) ?? task.title,
          instructions: remedialInstructions(weakConcept, weakDetail, task.instructions),
          target_count:
            task.targetCount === null ? null : Math.max(1, left !== null && left > 0 ? left : Math.ceil(task.targetCount / 2)),
          estimated_minutes: task.estimatedMinutes,
          source: 'ai_checkin_reschedule',
          rescheduled_from_task_id: task.id,
        });
        break;
      }
      case 'not_attempted': {
        // A future task the student simply hasn't reached yet needs no change.
        if (task.dueDate > logDate) break;
        taskUpdates.push({ ...base, new_status: 'rescheduled', problems_solved: null });
        drafts.push({
          topic_id: task.topicId,
          type: task.type,
          title: task.title,
          instructions: task.instructions,
          target_count: remaining === null ? null : Math.max(1, remaining),
          estimated_minutes: task.estimatedMinutes,
          source: 'ai_checkin_reschedule',
          rescheduled_from_task_id: task.id,
        });
        break;
      }
    }
  }

  for (const struggle of extraction.topicStruggles.slice(0, MAX_STRUGGLES)) {
    const topic = topicById.get(struggle.topicId);
    if (!topic) {
      droppedReferences++;
      continue;
    }
    const struggleDay = dayOf(struggle.daysAgo);
    const struggleResolved = struggle.resolved === true;
    coveredDates.add(struggleDay);
    recordQuality(
      topic.id,
      struggleResolved
        ? qualityForCompletion(clampConfidence(struggle.confidence))
        : qualityForFailure(clampConfidence(struggle.confidence)),
      struggleDay,
      { ...NO_DETAIL, confidence: clampConfidence(struggle.confidence) },
    );

    const concept = clamp(struggle.concept, 120) ?? topic.title;
    noteStruggle({
      topic_id: topic.id,
      task_id: null,
      label: concept,
      detail: struggle.detail,
      concrete: struggle.concrete === true,
      resolved: struggleResolved,
    });
    // Written down, but nothing to drill: they already got past it.
    if (struggleResolved) continue;
    if (remediatedTopicIds.has(topic.id)) continue; // a retry task already covers it
    remediatedTopicIds.add(topic.id);
    drafts.push({
      topic_id: topic.id,
      type: 'spaced_review',
      title: clamp(`Zayıf nokta: ${concept}`, 200) ?? topic.title,
      instructions: remedialInstructions(
        concept,
        clamp(struggle.detail, 300),
        `${topic.courseName} · ${topic.title}: bu noktayı izole eden sorular çöz.`,
      ),
      target_count: STRUGGLE_DRILL_PROBLEMS,
      estimated_minutes: 30,
      source: 'ai_checkin_reschedule',
      rescheduled_from_task_id: null,
    });
  }

  // --- Study outside the plan: "plan dışı 15 türev sorusu çözdüm, 12 doğru".
  //
  // It used to land in "bunları bir göreve bağlayamadım", and with it went the
  // one thing it proves: that the topic was practised, and how well. It is now
  // a finished task on the day it happened — counted by the capacity learner,
  // shown in the week's summary — and its accuracy reaches the review schedule
  // exactly as a planned task's would.
  const extraWork: ExtraWorkRow[] = [];
  for (const item of extraction.extraWork.slice(0, MAX_EXTRA_WORK)) {
    const topic = topicById.get(item.topicId);
    if (!topic) {
      droppedReferences++;
      continue;
    }
    const solved = clampSolved(item.problemsSolved);
    const counted = solved !== null && solved > 0 ? solved : null;
    // Never more right than were solved; unsaid is unknown, not "all of them".
    const reportedCorrect = clampSolved(item.correctCount);
    const correctCount = counted === null || reportedCorrect === null ? null : Math.min(counted, reportedCorrect);
    const minutes =
      item.minutes !== null && Number.isFinite(item.minutes) ? Math.min(600, Math.max(1, Math.round(item.minutes))) : null;
    const day = dayOf(item.daysAgo);
    coveredDates.add(day);

    const accuracy = counted !== null && correctCount !== null ? correctCount / counted : null;
    recordQuality(topic.id, accuracy === null ? qualityForCompletion(null) : qualityForAccuracy(accuracy), day);
    if (accuracy !== null && accuracy < WEAK_ACCURACY) {
      noteStruggle({ topic_id: topic.id, task_id: null, label: topic.title, detail: `ek çalışma: isabet ${correctCount}/${counted}`, concrete: false, resolved: false });
    }

    extraWork.push({
      id: crypto.randomUUID(),
      topic_id: topic.id,
      type: counted === null ? 'concept_review' : 'problem_set',
      title: clamp(`Ek çalışma: ${topic.title}${counted === null ? '' : ` — ${counted} soru`}`, 200) ?? 'Ek çalışma',
      target_count: counted,
      completed_count: counted ?? 0,
      correct_count: correctCount,
      estimated_minutes: minutes ?? (counted === null ? ASSUMED_TASK_MINUTES : Math.min(240, Math.max(10, counted * 6))),
      on_date: day,
      session_minutes: minutes,
    });
  }

  // --- Work found in attached files (homework sheets, photos of problem lists).
  //
  // The file such work was read out of, or that the report says is its own,
  // is kept on the new task (see the filing below).
  const filesOfNewWork = new Map<string, string[]>();
  /** The task read out of each file, so the report's sentence about the same homework does not make a twin. */
  const workByFile = new Map<string, Draft>();
  for (const proposal of extraction.attachmentTasks.slice(0, MAX_ATTACHMENT_TASKS)) {
    const topic = topicById.get(proposal.topicId);
    if (!topic) {
      droppedReferences++;
      continue;
    }
    const title = clamp(proposal.title, 200);
    if (!title) continue;

    const count =
      proposal.problemCount === null ? null : Math.min(500, Math.max(1, Math.round(proposal.problemCount)));
    // A deadline is honoured only when the file gave a sane one.
    const stated = proposal.dueDate?.trim() ?? '';
    const validDeadline =
      /^\d{4}-\d{2}-\d{2}$/.test(stated) && stated >= logDate && diffInDays(logDate, stated) <= 120
        ? stated
        : undefined;

    const id = crypto.randomUUID();
    filesOfNewWork.set(id, proposal.fileIds ?? []);
    const draft: Draft = {
      id,
      topic_id: topic.id,
      type: proposal.type,
      title,
      instructions: clamp(proposal.instructions, 2000),
      target_count: count,
      estimated_minutes: count === null ? 45 : Math.min(240, Math.max(20, count * 6)),
      source: 'ai_attachment',
      rescheduled_from_task_id: null,
      ...(validDeadline ? { fixed_due_date: validDeadline } : {}),
    };
    drafts.push(draft);
    for (const fileId of proposal.fileIds ?? []) if (!workByFile.has(fileId)) workByFile.set(fileId, draft);
  }

  // --- Work the student states in the report itself: homework with deadlines.
  //
  // "Bu ödev bu haftaki 3 görevi karşılar" is two statements at once — a new
  // task and three that are no longer needed — so the replacements are
  // collected here and removed below.
  const removalIds = new Map<string, { reason: string | null; keepLoop: boolean; suppressUntil: IsoDate | null }>();
  const requestRemoval = (
    taskId: string,
    reason: string | null,
    opts?: { keepLoop?: boolean; suppressUntil?: IsoDate | null },
  ): void => {
    const task = taskById.get(taskId);
    if (!task) {
      droppedReferences++;
      return;
    }
    // A task they reported working on is not a task they asked to delete.
    if (handledTaskIds.has(taskId)) return;
    if (!removalIds.has(taskId)) {
      const fromInput = removalOptions[taskId];
      removalIds.set(taskId, {
        reason,
        keepLoop: opts?.keepLoop ?? fromInput?.keepLoop ?? true,
        suppressUntil: opts?.suppressUntil ?? fromInput?.suppressUntil ?? null,
      });
    }
  };

  const plannedWorkOutcomes: Record<number, PlanItemOutcome> = {};
  for (let pwIndex = 0; pwIndex < extraction.plannedWork.length; pwIndex++) {
    const proposal = extraction.plannedWork[pwIndex]!;
    if (pwIndex >= MAX_PLANNED_WORK) {
      const reason = `Bir çağrıda en fazla ${MAX_PLANNED_WORK} özel çalışma eklenebilir.`;
      plannedWorkOutcomes[pwIndex] = { status: 'rejected', reason };
      if (pwIndex === MAX_PLANNED_WORK) notes.push(reason);
      continue;
    }
    const title = clamp(proposal.title, 200);
    if (!title) {
      plannedWorkOutcomes[pwIndex] = { status: 'rejected', reason: 'Başlık boş.' };
      continue;
    }

    const replaced = proposal.replacesTaskIds
      .slice(0, MAX_REMOVALS)
      .map((id) => taskById.get(id))
      .filter((task): task is CandidateTask => task !== undefined);

    // "Fizikten ödev verildi, PDF'i ekte": the sentence and the file are one
    // homework. The task read out of the file stands — its title says what
    // the sheet says — and takes from the sentence what the sheet left out:
    // the deadline and the parts.
    const twin = (proposal.fileIds ?? []).map((fileId) => workByFile.get(fileId)).find((draft) => draft !== undefined);

    // The work has to live on a topic. The student's own choice first, then
    // the topic of the work it replaces — that is what "bu ödev o görevlerin
    // yerine geçiyor" means in practice.
    const topicId =
      (proposal.topicId !== null && topicById.has(proposal.topicId) ? proposal.topicId : null) ??
      replaced[0]?.topicId ??
      topicForCourseMention(title) ??
      null;

    if (topicId === null && twin === undefined) {
      droppedReferences++;
      plannedWorkOutcomes[pwIndex] = { status: 'rejected', reason: 'Konu bulunamadı.' };
      continue;
    }

    // "Bir de kinematik tekrarı ekle" with Aralıklı tekrar off: nothing is made
    // for a closed part, and what it was to replace stays. A teacher's review
    // homework is the school's work, not the review schedule's, and goes on.
    if (!reviewsOpen && proposal.type === REVIEW_TASK_TYPE && proposal.isHomework === false && twin === undefined) {
      const reason = `"${title}" eklenmedi. ${moduleClosedText('spaced_review')}`;
      notes.push(reason);
      plannedWorkOutcomes[pwIndex] = { status: 'rejected', reason };
      continue;
    }

    for (const task of replaced) requestRemoval(task.id, `"${title}" bu görevin yerine geçti`);

    const count =
      proposal.problemCount === null ? null : Math.min(500, Math.max(1, Math.round(proposal.problemCount)));
    // A named calendar date beats a count of days: it is what they wrote.
    const due =
      validDate(proposal.dueDate, logDate, addDays(logDate, MAX_DAYS_AHEAD)) ??
      (proposal.dueInDays === null || !Number.isFinite(proposal.dueInDays)
        ? undefined
        : addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(proposal.dueInDays)))));
    // "Yarın 20 türev sorusu çözeceğim" is a day they chose, not a deadline
    // someone gave them: it must not be filed as homework, nor guarded like one.
    const source: TaskSource = proposal.isHomework === false ? 'manual' : 'homework';

    // Only the student's own breakdown creates steps; nothing is split here
    // on a hunch.
    const steps = (proposal.subtasks ?? [])
      .map((step) => clamp(step, 200))
      .filter((step): step is string => step !== null)
      .slice(0, MAX_STEPS_PER_TASK);

    if (twin?.id !== undefined) {
      if (twin.fixed_due_date === undefined && due !== undefined) twin.fixed_due_date = due;
      if (!drafts.some((draft) => draft.parent_task_id === twin.id)) {
        for (const step of steps) {
          drafts.push({
            id: crypto.randomUUID(),
            parent_task_id: twin.id,
            follows_parent: twin.id,
            topic_id: twin.topic_id,
            type: twin.type,
            title: step,
            instructions: null,
            target_count: null,
            estimated_minutes: Math.max(5, Math.round((twin.estimated_minutes ?? 45) / steps.length)),
            source: twin.source,
            rescheduled_from_task_id: null,
            ...(twin.fixed_due_date ? { fixed_due_date: twin.fixed_due_date } : {}),
          });
        }
      }
      plannedWorkOutcomes[pwIndex] = { status: 'applied', taskId: twin.id };
      continue;
    }

    if (topicId === null) {
      plannedWorkOutcomes[pwIndex] = { status: 'rejected', reason: 'Konu bulunamadı.' };
      continue;
    }
    const parentId = crypto.randomUUID();
    filesOfNewWork.set(parentId, proposal.fileIds ?? []);
    const totalMinutes = count === null ? 45 : Math.min(240, Math.max(20, count * 6));

    drafts.push({
      id: parentId,
      parent_task_id: null,
      topic_id: topicId,
      type: proposal.type,
      title,
      instructions: clamp(proposal.instructions, 2000),
      target_count: count,
      estimated_minutes: totalMinutes,
      source,
      rescheduled_from_task_id: null,
      ...(due ? { fixed_due_date: due } : {}),
    });

    for (const step of steps) {
      drafts.push({
        id: crypto.randomUUID(),
        parent_task_id: parentId,
        follows_parent: parentId,
        topic_id: topicId,
        type: proposal.type,
        title: step,
        instructions: null,
        target_count: null,
        estimated_minutes: Math.max(5, Math.round(totalMinutes / steps.length)),
        source,
        rescheduled_from_task_id: null,
        ...(due ? { fixed_due_date: due } : {}),
      });
    }
    plannedWorkOutcomes[pwIndex] = { status: 'applied', taskId: parentId };
  }

  // --- A "/" command: loop work on named topics, held to the loop.
  //
  // The model chose the topics from the whole state; the loop's rules are
  // still kept here. A step done or already waiting is not added again (the
  // waiting one can be moved instead); a step never jumps the ones before it —
  // what is missing in front of it comes first, on the same day; a review only
  // follows a finished loop. On a topic whose loop is already finished, an
  // explicit concept_note / feynman / quiz request is added as extra work
  // (is_extra: true) without reopening the loop (2.7).
  const stepReasons: Record<string, string> = {};
  const studyStepOutcomes: Record<number, PlanItemOutcome> = {};
  /** Minutes of the work asked for by name, by day: study steps and mixed sets. */
  const minutesAdded = new Map<IsoDate, number>();
  if (extraction.studySteps.length > 0) {
    const movedTo = new Map<string, IsoDate>();
    for (const move of extraction.taskReschedules) {
      if (!Number.isFinite(move.dueInDays)) continue;
      movedTo.set(move.taskId, addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(move.dueInDays)))));
    }
    const added = new Map<string, Map<StudyStep | 'review', IsoDate>>();
    interface Target {
      topicId: string;
      date: IsoDate;
      asked: Set<StudyStep | 'review'>;
      reason: string | null;
      includePrereqs: boolean;
      entries: { index: number; step: StudyStep | 'review' }[];
    }
    const targets = new Map<string, Target>();
    for (let idx = 0; idx < extraction.studySteps.length; idx++) {
      const proposal = extraction.studySteps[idx]!;
      if (idx >= MAX_STUDY_STEPS) {
        const reason = `Bir çağrıda en fazla ${MAX_STUDY_STEPS} çalışma adımı eklenebilir.`;
        studyStepOutcomes[idx] = { status: 'rejected', reason };
        if (idx === MAX_STUDY_STEPS) notes.push(reason);
        continue;
      }
      const tooFar = outOfRange(proposal.dueInDays, logDate, commandState?.days.length ?? COMMAND_DAYS);
      if (tooFar !== null) {
        studyStepOutcomes[idx] = { status: 'rejected', reason: tooFar };
        notes.push(tooFar);
        continue;
      }
      const offset = Number.isFinite(proposal.dueInDays) ? Math.max(0, Math.round(proposal.dueInDays)) : 0;
      const date = addDays(logDate, offset);
      // A review is its own piece of work, never part of a sitting.
      const key = `${proposal.topicId}|${date}|${proposal.step === 'review' ? 'review' : 'loop'}`;
      const wantPrereqs = includePrerequisites && !(studyStepNoPrereqs?.has(idx) ?? false);
      const target = targets.get(key) ?? {
        topicId: proposal.topicId,
        date,
        asked: new Set(),
        reason: null,
        includePrereqs: false,
        entries: [],
      };
      target.asked.add(proposal.step);
      target.includePrereqs ||= wantPrereqs;
      target.reason ??= clamp(proposal.reason, 200);
      target.entries.push({ index: idx, step: proposal.step });
      targets.set(key, target);
    }
    const markAll = (target: Target, outcome: PlanItemOutcome): void => {
      for (const entry of target.entries) studyStepOutcomes[entry.index] = { ...outcome };
    };
    const furthest = (target: Target) => Math.max(...[...target.asked].map((step) => LOOP_RANK[step]));
    // Earlier days and earlier steps first: a prerequisite is in place before what needs it.
    const ordered = [...targets.values()].sort((a, b) => a.date.localeCompare(b.date) || furthest(a) - furthest(b));

    let rows = 0;
    let rowCapNoted = false;
    /** Aralıklı tekrar is off: said once, however many reviews were asked for. */
    let closedNoted = false;
    for (const target of ordered) {
      const topic = topicById.get(target.topicId);
      if (!topic) {
        droppedReferences++;
        markAll(target, { status: 'rejected', reason: 'Konu bulunamadı.' });
        continue;
      }
      const loop: TopicLoopState = commandState?.loops[topic.id] ?? { done: topic.loopSteps, open: [], taught: 'taught' };
      const done = new Set(loop.done);
      const waitingDay = (step: StudyStep | 'review'): IsoDate | null => {
        const days = loop.open
          .filter((entry) => entry.step === step)
          .map((entry) => movedTo.get(entry.taskId) ?? entry.dueDate)
          .sort();
        return days[0] ?? null;
      };
      const mine = added.get(topic.id) ?? new Map<StudyStep | 'review', IsoDate>();
      added.set(topic.id, mine);
      const day = relativeDay(target.date, logDate);
      const reason = target.reason;

      if (target.asked.has('review')) {
        if (!reviewsOpen) {
          const msg = `${topic.title}: tekrar eklenmedi. ${moduleClosedText('spaced_review')}`;
          if (!closedNoted) notes.push(msg);
          closedNoted = true;
          markAll(target, { status: 'rejected', reason: msg });
          continue;
        }
        if (!isLoopFinished(loop.done, studyStyle, loop.style ?? topic.loopStyle)) {
          const msg = `${topic.title}: döngüsü bitmeden tekrar eklenmez.`;
          notes.push(msg);
          markAll(target, { status: 'rejected', reason: msg });
          continue;
        }
        const waiting = waitingDay('review');
        if (waiting !== null || mine.has('review')) {
          const msg =
            waiting !== null
              ? `${topic.title}: tekrarı zaten ${relativeDay(waiting, logDate)} günü planda.`
              : `${topic.title}: tekrarı bu çağrıda zaten eklendi.`;
          if (waiting !== null) notes.push(msg);
          markAll(target, { status: 'skipped', reason: msg });
          continue;
        }
        if (rows + 1 > MAX_STUDY_STEP_ROWS) {
          const msg = `${topic.title}: bir komutta eklenebilecek görev sınırına (${MAX_STUDY_STEP_ROWS}) gelindi; tekrar eklenmedi.`;
          if (!rowCapNoted) {
            notes.push(msg);
            rowCapNoted = true;
          }
          markAll(target, { status: 'rejected', reason: msg });
          continue;
        }
        const id = crypto.randomUUID();
        const effort = effortOf('quiz', true, studyStyle);
        drafts.push({
          id,
          parent_task_id: null,
          topic_id: topic.id,
          type: taskTypeOf('quiz', true),
          ...stepCopy('quiz', topic.title, { isReview: true, useTeacherMaterial: false, style: studyStyle }),
          target_count: effort.targetCount,
          estimated_minutes: effort.minutes,
          source: 'manual',
          rescheduled_from_task_id: null,
          fixed_due_date: target.date,
        });
        rows++;
        mine.set('review', target.date);
        minutesAdded.set(target.date, (minutesAdded.get(target.date) ?? 0) + effort.minutes);
        if (reason) stepReasons[id] = reason;
        markAll(target, { status: 'applied', taskId: id });
        continue;
      }

      const asked = [...target.asked]
        .filter((s): s is StudyStep => s !== 'review')
        .sort((a, b) => LOOP_RANK[a] - LOOP_RANK[b]);
      /** Asked for beside a step that waits for this one anyway: that step speaks for both. */
      const broughtBy = (s: StudyStep): StudyStep[] => asked.filter((other) => style.before[other].includes(s));
      const labelsOf = (steps: readonly StudyStep[]): string => steps.map((s) => style.steps[s].label).join(' ve ');
      const finished = isLoopFinished(loop.done, studyStyle, loop.style ?? topic.loopStyle);

      // 2.7 (R9): On a topic whose study loop is already finished, an explicit
      // concept_note / feynman / quiz request is added as extra work (is_extra: true)
      // without prerequisites and without reopening the loop.
      const addExtraSteps = (steps: readonly StudyStep[]): void => {
        const createdByStep = new Map<StudyStep, string>();
        const skippedByStep = new Map<StudyStep, string>();
        const rejectedByStep = new Map<StudyStep, string>();
        for (const extraStep of steps) {
          const extraLabel = style.steps[extraStep].label;
          if (mine.has(extraStep)) {
            skippedByStep.set(extraStep, `${topic.title}: ${extraLabel} bu çağrıda zaten eklendi.`);
            continue;
          }
          if (rows + 1 > MAX_STUDY_STEP_ROWS) {
            const msg = `${topic.title}: bir komutta eklenebilecek görev sınırına (${MAX_STUDY_STEP_ROWS}) gelindi; ${extraLabel} eklenmedi.`;
            if (!rowCapNoted) {
              notes.push(msg);
              rowCapNoted = true;
            }
            rejectedByStep.set(extraStep, msg);
            continue;
          }
          const id = crypto.randomUUID();
          const effort = effortOf(extraStep, false, studyStyle);
          drafts.push({
            id,
            parent_task_id: null,
            topic_id: topic.id,
            type: taskTypeOf(extraStep, false),
            ...stepCopy(extraStep, topic.title, { isReview: false, useTeacherMaterial: false, style: studyStyle }),
            target_count: effort.targetCount,
            estimated_minutes: effort.minutes,
            source: 'manual',
            rescheduled_from_task_id: null,
            is_extra: true,
            fixed_due_date: target.date,
          });
          rows++;
          mine.set(extraStep, target.date);
          minutesAdded.set(target.date, (minutesAdded.get(target.date) ?? 0) + effort.minutes);
          if (reason) stepReasons[id] = reason;
          createdByStep.set(extraStep, id);
        }
        for (const entry of target.entries) {
          if (entry.step === 'review' || !steps.includes(entry.step)) continue;
          const createdId = createdByStep.get(entry.step);
          if (createdId) {
            studyStepOutcomes[entry.index] = { status: 'applied', taskId: createdId };
          } else if (rejectedByStep.has(entry.step)) {
            studyStepOutcomes[entry.index] = { status: 'rejected', reason: rejectedByStep.get(entry.step) };
          } else {
            studyStepOutcomes[entry.index] = {
              status: 'skipped',
              reason: skippedByStep.get(entry.step) ?? `${topic.title}: ek görev atlandı.`,
            };
          }
        }
      };
      if (finished && !asked.includes('advanced_problems')) {
        addExtraSteps(asked);
        continue;
      }

      if (!target.includePrereqs) {
        // Explicit-only mode (MCP addWork default, KARARLAR #8): add every
        // explicitly requested step in loop order without auto-adding prerequisites.
        const label = style.steps[asked.at(-1)!].label;
        const chain: StudyStep[] = [];
        const skippedByStep = new Map<StudyStep, string>();
        for (const s of asked) {
          const sLabel = style.steps[s].label;
          if (isStepDone(studyStyle, s, done)) {
            const msg = `${topic.title}: ${sLabel} zaten yapılmış; eklenmedi.`;
            notes.push(msg);
            skippedByStep.set(s, msg);
            continue;
          }
          const waiting = waitingDay(s);
          if (waiting !== null) {
            const msg = `${topic.title}: ${sLabel} zaten ${relativeDay(waiting, logDate)} günü planda; eklenmedi.`;
            notes.push(msg);
            skippedByStep.set(s, msg);
            continue;
          }
          if (mine.has(s)) {
            skippedByStep.set(s, `${topic.title}: ${sLabel} bu çağrıda zaten eklendi.`);
            continue;
          }
          chain.push(s);
        }
        if (chain.length === 0) {
          for (const entry of target.entries) {
            studyStepOutcomes[entry.index] = {
              status: 'skipped',
              reason: (entry.step !== 'review' ? skippedByStep.get(entry.step) : undefined) ?? 'Zaten yapılmış veya planda.',
            };
          }
          continue;
        }
        const pair = chain.includes('concept_note') && chain.includes('feynman');
        const needed = chain.length + (pair ? 1 : 0);
        if (rows + needed > MAX_STUDY_STEP_ROWS) {
          const msg = `${topic.title}: bir komutta eklenebilecek görev sınırına (${MAX_STUDY_STEP_ROWS}) gelindi; ${label} eklenmedi.`;
          if (!rowCapNoted) {
            notes.push(msg);
            rowCapNoted = true;
          }
          for (const entry of target.entries) {
            studyStepOutcomes[entry.index] =
              entry.step !== 'review' && skippedByStep.has(entry.step)
                ? { status: 'skipped', reason: skippedByStep.get(entry.step) }
                : { status: 'rejected', reason: msg };
          }
          continue;
        }
        const containerId = pair ? crypto.randomUUID() : null;
        if (containerId !== null) {
          drafts.push({
            id: containerId,
            parent_task_id: null,
            topic_id: topic.id,
            type: 'learning',
            ...sittingCopy(topic.title, studyStyle),
            target_count: null,
            estimated_minutes: null,
            source: 'manual',
            rescheduled_from_task_id: null,
            fixed_due_date: target.date,
          });
          rows++;
          if (reason) stepReasons[containerId] = reason;
        }
        const createdByStep = new Map<StudyStep, string>();
        for (const piece of chain) {
          const id = crypto.randomUUID();
          const effort = effortOf(piece, false, studyStyle);
          const grouped = containerId !== null && SAME_SITTING.includes(piece);
          drafts.push({
            id,
            parent_task_id: grouped ? containerId : null,
            topic_id: topic.id,
            type: taskTypeOf(piece, false),
            ...stepCopy(piece, topic.title, { isReview: false, useTeacherMaterial: false, style: studyStyle }),
            target_count: effort.targetCount,
            estimated_minutes: effort.minutes,
            source: 'manual',
            rescheduled_from_task_id: null,
            fixed_due_date: target.date,
          });
          rows++;
          if (!grouped && reason) stepReasons[id] = reason;
          mine.set(piece, target.date);
          minutesAdded.set(target.date, (minutesAdded.get(target.date) ?? 0) + effort.minutes);
          createdByStep.set(piece, id);
        }
        for (const entry of target.entries) {
          if (entry.step === 'review') continue;
          const createdId = createdByStep.get(entry.step);
          if (createdId) {
            studyStepOutcomes[entry.index] = { status: 'applied', taskId: createdId };
          } else {
            studyStepOutcomes[entry.index] = {
              status: 'skipped',
              reason: skippedByStep.get(entry.step) ?? 'Zaten yapılmış veya planda.',
            };
          }
        }
        continue;
      }

      // Finished only in the style the student has left: nothing is missing in
      // front of harder work, and the new style's steps are not asked for.
      const finishedInOldStyle = finished && !isLoopFinished(loop.done, studyStyle);
      /** Everything this request adds to the loop, in the order it is studied. */
      const chain: StudyStep[] = [];
      /** What came of an asked step that is not added, and whether the student is told. */
      const notAdded = new Map<StudyStep, { outcome: PlanItemOutcome; told: boolean }>();
      // Every asked step has a turn of its own, earlier ones first: only the
      // furthest used to, and in the styles where a step does not wait for the
      // others, those were lost without a word.
      for (const step of finished ? asked.filter((s) => s === 'advanced_problems') : asked) {
        const label = style.steps[step].label;
        if (isStepDone(studyStyle, step, done)) {
          notAdded.set(step, {
            outcome: { status: 'skipped', reason: `${topic.title}: ${label} zaten yapılmış; eklenmedi.` },
            told: true,
          });
          continue;
        }
        const waiting = waitingDay(step);
        if (waiting !== null) {
          notAdded.set(step, {
            outcome: {
              status: 'skipped',
              reason: `${topic.title}: ${label} zaten ${relativeDay(waiting, logDate)} günü planda; eklenmedi.`,
            },
            told: true,
          });
          continue;
        }
        if (mine.has(step)) {
          notAdded.set(step, {
            outcome: { status: 'skipped', reason: `${topic.title}: ${label} bu çağrıda zaten eklendi.` },
            told: false,
          });
          continue;
        }

        // What has to come before it, and is neither done nor waiting by that
        // day — by the step itself or by one that does its job in this style.
        const missing: StudyStep[] = [];
        let blocked: string | null = null;
        for (const before of finishedInOldStyle ? [] : style.before[step]) {
          const standIns = doneBy(studyStyle, before);
          if (standIns.some((s) => done.has(s) || chain.includes(s))) continue;
          const days = [...standIns.map(waitingDay), ...standIns.map((s) => mine.get(s) ?? null)].filter(
            (date): date is IsoDate => date !== null,
          );
          if (days.some((date) => date <= target.date)) continue;
          if (days[0] !== undefined) {
            blocked = `${topic.title}: önce ${style.steps[before].label} gerekiyor, o ${relativeDay(days[0], logDate)} günü planda; ${label} ${day} için eklenmedi.`;
            break;
          }
          missing.push(before);
        }
        if (blocked !== null) {
          notAdded.set(step, { outcome: { status: 'rejected', reason: blocked }, told: true });
          continue;
        }
        chain.push(...missing, step);
      }
      for (const [step, { outcome, told }] of notAdded) {
        // One sentence for a step and what it waits for, unless this one is the news.
        const spokenFor = broughtBy(step).some(
          (other) => outcome.status === 'skipped' || notAdded.get(other)?.outcome.status === 'rejected',
        );
        if (told && !spokenFor && outcome.reason) notes.push(outcome.reason);
      }
      // Asked for beside the harder set on a finished topic: extra work, as it is without that set.
      if (finished) {
        const extras = asked.filter((s) => s !== 'advanced_problems' && !chain.includes(s));
        if (extras.length > 0) addExtraSteps(extras);
      }

      const pair = chain.includes('concept_note') && chain.includes('feynman');
      const needed = chain.length + (pair ? 1 : 0);
      if (chain.length > 0 && rows + needed > MAX_STUDY_STEP_ROWS) {
        const lost = chain.filter((s) => target.asked.has(s));
        const named = lost.filter((s) => !broughtBy(s).some((other) => lost.includes(other)));
        const msg = `${topic.title}: bir komutta eklenebilecek görev sınırına gelindi; ${labelsOf(named)} eklenmedi.`;
        if (!rowCapNoted) {
          notes.push(msg);
          rowCapNoted = true;
        }
        for (const step of lost) notAdded.set(step, { outcome: { status: 'rejected', reason: msg }, told: true });
        chain.length = 0;
      }

      const containerId = pair && chain.length > 0 ? crypto.randomUUID() : null;
      if (containerId !== null) {
        drafts.push({
          id: containerId,
          parent_task_id: null,
          topic_id: topic.id,
          type: 'learning',
          ...sittingCopy(topic.title, studyStyle),
          target_count: null,
          estimated_minutes: null,
          source: 'manual',
          rescheduled_from_task_id: null,
          fixed_due_date: target.date,
        });
        rows++;
        if (reason) stepReasons[containerId] = reason;
      }
      const createdByStep = new Map<StudyStep, string>();
      for (const piece of chain) {
        const id = crypto.randomUUID();
        const effort = effortOf(piece, false, studyStyle);
        const grouped = containerId !== null && SAME_SITTING.includes(piece);
        drafts.push({
          id,
          parent_task_id: grouped ? containerId : null,
          topic_id: topic.id,
          type: taskTypeOf(piece, false),
          ...stepCopy(piece, topic.title, { isReview: false, useTeacherMaterial: false, style: studyStyle }),
          target_count: effort.targetCount,
          estimated_minutes: effort.minutes,
          source: 'manual',
          rescheduled_from_task_id: null,
          fixed_due_date: target.date,
        });
        rows++;
        if (!grouped && reason) stepReasons[id] = target.asked.has(piece) ? reason : 'sıra atlanmasın diye öne eklendi';
        mine.set(piece, target.date);
        minutesAdded.set(target.date, (minutesAdded.get(target.date) ?? 0) + effort.minutes);
        createdByStep.set(piece, id);
      }
      for (const entry of target.entries) {
        if (entry.step === 'review') continue;
        const id = createdByStep.get(entry.step);
        if (id) studyStepOutcomes[entry.index] = { status: 'applied', taskId: id };
        else studyStepOutcomes[entry.index] ??= notAdded.get(entry.step)?.outcome ?? { status: 'skipped' };
      }
      const unasked = chain.filter((piece) => !target.asked.has(piece));
      if (unasked.length > 0) {
        notes.push(`${topic.title}: sıra atlanmasın diye ${labelsOf(unasked)} de eklendi.`);
      }
    }
  }

  // --- "Bugüne kimyadan karışık set koy": an interleaved set on named
  // topics, built exactly as the sprint builds its own — the set is the
  // container, each topic a step, so each topic's score reaches its own
  // review schedule. It is the student's own work (manual): no sprint
  // refresh ever takes it away.
  const askedSetRows: NewTaskRow[] = [];
  const askedSetKeys = new Set<string>();
  const mixedSetOutcomes: Record<number, PlanItemOutcome> = {};
  for (let msIndex = 0; msIndex < mixedSetRequests.length; msIndex++) {
    const request = mixedSetRequests[msIndex]!;
    if (msIndex >= MAX_ASKED_SETS) {
      const reason = `Bir çağrıda en fazla ${MAX_ASKED_SETS} karışık set eklenebilir.`;
      mixedSetOutcomes[msIndex] = { status: 'rejected', reason };
      if (msIndex === MAX_ASKED_SETS) notes.push(reason);
      continue;
    }
    const chosen: CandidateTopic[] = [];
    for (const topicId of request.topicIds) {
      const topic = topicById.get(topicId);
      if (!topic) {
        droppedReferences++;
        continue;
      }
      if (!chosen.includes(topic)) chosen.push(topic);
    }
    if (chosen.length < MIXED_MIN_TOPICS) {
      const msg = 'Karışık set için en az iki konu gerekir; set eklenmedi.';
      notes.push(msg);
      mixedSetOutcomes[msIndex] = { status: 'rejected', reason: msg };
      continue;
    }
    const picked = chosen.slice(0, MIXED_MAX_TOPICS);
    if (chosen.length > MIXED_MAX_TOPICS) {
      notes.push(`Karışık sete en çok ${MIXED_MAX_TOPICS} konu girer; ilk ${MIXED_MAX_TOPICS} konu alındı.`);
    }
    const tooFar = outOfRange(request.dueInDays, logDate, commandState?.days.length ?? COMMAND_DAYS);
    if (tooFar !== null) {
      notes.push(tooFar);
      mixedSetOutcomes[msIndex] = { status: 'rejected', reason: tooFar };
      continue;
    }
    const offset = Number.isFinite(request.dueInDays) ? Math.max(0, Math.round(request.dueInDays)) : 0;
    const date = addDays(logDate, offset);
    const topicKey = picked.map((topic) => topic.id).sort().join(',');
    const twin = tasks.find(
      (task) =>
        task.parentTaskId === null &&
        task.type === 'mock_exam' &&
        task.dueDate === date &&
        MOVABLE_STATUSES.has(task.status) &&
        tasks
          .filter((step) => step.parentTaskId === task.id)
          .map((step) => step.topicId)
          .sort()
          .join(',') === topicKey,
    );
    if (twin !== undefined || askedSetKeys.has(`${date}|${topicKey}`)) {
      const msg = `Bu konuların karışık seti ${relativeDay(date, logDate)} günü zaten planda; yenisi eklenmedi.`;
      notes.push(msg);
      mixedSetOutcomes[msIndex] = { status: 'skipped', reason: msg };
      continue;
    }
    askedSetKeys.add(`${date}|${topicKey}`);

    // Weakest first, so "A" is the topic that needs the set most — read the
    // way the exam screen reads readiness, from what this report can see.
    const mistakesOn = (topicId: string) => openMistakes.filter((mistake) => mistake.topicId === topicId).length;
    const ranked = picked
      .map((topic) => {
        const risk = riskOf(
          {
            completedSteps: commandState?.loops[topic.id]?.done ?? topic.loopSteps,
            loopStyle: topic.loopStyle,
            easeFactor: topic.srs.easeFactor,
            repetitions: topic.srs.repetitions,
            nextReviewOn: topic.nextReviewOn ?? null,
            recentFailures: 0,
            lastAccuracy: null,
            openMistakes: mistakesOn(topic.id),
          },
          date,
          studyStyle,
        );
        return { topic, risk };
      })
      .sort((a, b) => b.risk - a.risk || bySyllabusOrder(a.topic, b.topic));
    const wanted = request.problemCount === null || !Number.isFinite(request.problemCount)
      ? MIXED_TARGET_PROBLEMS
      : Math.round(request.problemCount);
    const problems = Math.min(MAX_SET_PROBLEMS, Math.max(MIXED_MIN_PROBLEMS, picked.length * MIXED_MIN_PER_TOPIC, wanted));
    const set = composeMixedSet({
      topics: ranked.map(({ topic, risk }) => ({ id: topic.id, title: topic.title, weight: MIXED_WEIGHT[masteryOf(risk)] })),
      problems,
      dueDate: date,
    });
    const setId = crypto.randomUUID();
    askedSetRows.push({
      id: setId,
      parent_task_id: null,
      topic_id: set.parts[0]?.topicId ?? picked[0]!.id,
      type: 'mock_exam',
      title: set.title,
      instructions: set.instructions,
      target_count: null,
      estimated_minutes: set.estimatedMinutes,
      due_date: date,
      source: 'manual',
      rescheduled_from_task_id: null,
    });
    for (const part of set.parts) {
      askedSetRows.push({
        id: crypto.randomUUID(),
        parent_task_id: setId,
        topic_id: part.topicId,
        type: 'problem_set',
        title: part.title,
        instructions: part.instructions,
        target_count: part.problems,
        estimated_minutes: part.minutes,
        due_date: date,
        source: 'manual',
        rescheduled_from_task_id: null,
      });
    }
    minutesAdded.set(date, (minutesAdded.get(date) ?? 0) + set.estimatedMinutes);
    mixedSetOutcomes[msIndex] = { status: 'applied', taskId: setId };
  }

  // --- Custom work (2.9): non-loop assignments, lab reports, readings, projects.
  // Deducts from capacity, stays out of the study loop (is_extra: true), and
  // appears with the same source/type as radar homework when applicable.
  const customWorkOutcomes: Record<number, PlanItemOutcome> = {};
  for (let cwIndex = 0; cwIndex < customWork.length; cwIndex++) {
    const item = customWork[cwIndex]!;
    const title = clamp(item.title, 200);
    if (!title) {
      customWorkOutcomes[cwIndex] = { status: 'rejected', reason: 'Başlık boş.' };
      continue;
    }
    const topic = topicById.get(item.topicId);
    if (!topic) {
      droppedReferences++;
      customWorkOutcomes[cwIndex] = { status: 'rejected', reason: 'Konu veya ders bulunamadı.' };
      continue;
    }
    // `day` (dueInDays) is the day the work sits on and counts against; the
    // optional dueDate is only its deadline, written on the card. A deadline
    // used to replace the work day silently (bug report H5).
    const due: IsoDate = addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(item.dueInDays))));
    const deadline = item.dueDate
      ? validDate(item.dueDate, addDays(logDate, -MAX_DAYS_AGO), addDays(logDate, MAX_DAYS_AHEAD))
      : null;
    if (deadline !== null && due > deadline) {
      customWorkOutcomes[cwIndex] = {
        status: 'rejected',
        reason: `Çalışma günü ${due}, son teslim ${deadline} tarihinden sonra; iş eklenmedi.`,
      };
      continue;
    }
    const deadlineNote = deadline === null ? null : `Son teslim: ${deadline}`;
    const estimate = Math.min(600, Math.max(5, Math.round(item.estimateMinutes)));
    const source: TaskSource = item.kind === 'reading' || item.kind === 'other' ? 'manual' : 'homework';
    const type: TaskType = item.kind === 'reading' ? 'concept_review' : 'problem_set';
    const steps = (item.steps ?? [])
      .map((s) => clamp(s, 200))
      .filter((s): s is string => s !== null)
      .slice(0, MAX_STEPS_PER_TASK);
    const parentId = crypto.randomUUID();
    const isPriority = Boolean(item.urgent);

    if (steps.length >= 2) {
      drafts.push({
        id: parentId,
        parent_task_id: null,
        topic_id: topic.id,
        type,
        title,
        instructions: deadlineNote,
        target_count: null,
        estimated_minutes: null,
        source,
        rescheduled_from_task_id: null,
        is_extra: true,
        ...(isPriority ? { is_priority: true } : {}),
        fixed_due_date: due,
      });
      const perStep = Math.max(5, Math.round(estimate / steps.length));
      for (const stepTitle of steps) {
        drafts.push({
          id: crypto.randomUUID(),
          parent_task_id: parentId,
          follows_parent: parentId,
          topic_id: topic.id,
          type,
          title: stepTitle,
          instructions: null,
          target_count: null,
          estimated_minutes: perStep,
          source,
          rescheduled_from_task_id: null,
          is_extra: true,
          ...(isPriority ? { is_priority: true } : {}),
          fixed_due_date: due,
        });
      }
    } else {
      drafts.push({
        id: parentId,
        parent_task_id: null,
        topic_id: topic.id,
        type,
        title,
        instructions: deadlineNote,
        target_count: null,
        estimated_minutes: estimate,
        source,
        rescheduled_from_task_id: null,
        is_extra: true,
        ...(isPriority ? { is_priority: true } : {}),
        fixed_due_date: due,
      });
    }
    minutesAdded.set(due, (minutesAdded.get(due) ?? 0) + estimate);
    customWorkOutcomes[cwIndex] = {
      status: 'applied',
      taskId: parentId,
      reason: `${due} gününe eklendi${deadline === null ? '' : `; son teslim ${deadline}`}.`,
    };
  }

  // --- "Şu görevi şu adımlara böl": only ever on request.
  for (const breakdown of extraction.taskBreakdowns.slice(0, MAX_PLANNED_WORK)) {
    const parent = taskById.get(breakdown.taskId);
    if (!parent) {
      droppedReferences++;
      continue;
    }
    const steps = breakdown.steps
      .map((step) => clamp(step, 200))
      .filter((step): step is string => step !== null)
      .slice(0, MAX_STEPS_PER_TASK);
    if (steps.length < 2) continue; // one "step" is just the task itself

    const perStep =
      parent.estimatedMinutes === null ? null : Math.max(5, Math.round(parent.estimatedMinutes / steps.length));
    for (const step of steps) {
      drafts.push({
        id: crypto.randomUUID(),
        parent_task_id: parent.id,
        topic_id: parent.topicId,
        type: parent.type,
        title: step,
        instructions: null,
        target_count: null,
        estimated_minutes: perStep,
        // A step is part of its card's work: a Feynman page cut into steps is
        // still a Feynman page, not homework that the board would spread over
        // the days before a deadline nobody set.
        source: parent.source,
        rescheduled_from_task_id: null,
        fixed_due_date: parent.dueDate,
      });
    }
  }

  // --- Re-specifying work that already exists.
  //
  // Everything here is something the student can change on the task's own
  // screen; saying it in the report is meant to be the same act, so the same
  // bounds apply — a value the column would refuse is clamped, not sent.
  const taskEdits: TaskEditRow[] = [];
  const editedTaskIds = new Set<string>();
  for (const edit of extraction.taskEdits.slice(0, MAX_EDITS)) {
    const task = taskById.get(edit.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (editedTaskIds.has(task.id)) continue;

    const fields: TaskEditFields = {};
    const newTitle = clamp(edit.newTitle, 200);
    if (newTitle !== null) fields.title = newTitle;
    const newInstructions = clamp(edit.instructions, 2000);
    if (newInstructions !== null) fields.instructions = newInstructions;
    if (edit.type !== null) fields.type = edit.type;
    if (edit.targetCount !== null && Number.isFinite(edit.targetCount)) {
      fields.target_count = Math.min(500, Math.max(1, Math.round(edit.targetCount)));
    }
    if (edit.estimatedMinutes !== null && Number.isFinite(edit.estimatedMinutes)) {
      // The column accepts 5–600; a report is no place to discover that.
      fields.estimated_minutes = Math.min(600, Math.max(5, Math.round(edit.estimatedMinutes)));
    }
    if (edit.startsInDays !== null && Number.isFinite(edit.startsInDays)) {
      const startsOn = addDays(
        logDate,
        Math.min(MAX_DAYS_AHEAD, Math.max(-MAX_DAYS_AGO, Math.round(edit.startsInDays))),
      );
      // A window opening after the deadline would hide the work completely.
      fields.starts_on = startsOn > task.dueDate ? task.dueDate : startsOn;
    }

    const allocation: Record<IsoDate, number> = {};
    for (const slot of (edit.dayMinutes ?? []).slice(0, MAX_ALLOCATION_DAYS)) {
      if (!Number.isFinite(slot.daysAhead) || !Number.isFinite(slot.minutes)) continue;
      const day = addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(slot.daysAhead))));
      // Zero is meaningful: it closes that day for this piece of work.
      allocation[day] = Math.min(600, Math.max(0, Math.round(slot.minutes)));
    }
    if (Object.keys(allocation).length > 0) fields.day_allocations = allocation;

    if (Object.keys(fields).length === 0) continue;
    editedTaskIds.add(task.id);
    taskEdits.push({ task_id: task.id, fields });
  }

  // --- Structured task field edits + topic re-binding (2.9)
  const taskEditOutcomes: Record<number, PlanItemOutcome> = {};
  const extraTaskNotes: TaskNoteRow[] = [];
  for (let ei = 0; ei < extraTaskEdits.length; ei++) {
    const req = extraTaskEdits[ei]!;
    const task = taskById.get(req.taskId);
    if (!task) {
      droppedReferences++;
      taskEditOutcomes[ei] = { status: 'rejected', reason: 'Görev bulunamadı.' };
      continue;
    }
    const fields: TaskEditFields = {};
    if (req.title !== undefined) {
      const t = clamp(req.title, 200);
      if (t !== null && t !== task.title) fields.title = t;
    }
    if (req.estimateMinutes !== undefined && Number.isFinite(req.estimateMinutes)) {
      const m = Math.min(600, Math.max(5, Math.round(req.estimateMinutes)));
      if (m !== task.estimatedMinutes) fields.estimated_minutes = m;
    }
    if (req.topicId !== undefined) {
      const nextTopic = topicById.get(req.topicId);
      if (!nextTopic) {
        droppedReferences++;
        taskEditOutcomes[ei] = { status: 'rejected', reason: 'Hedef konu bulunamadı.' };
        continue;
      }
      if (req.topicId !== task.topicId) {
        fields.topic_id = req.topicId;
        if (task.status === 'completed' && loopStepsOf(task).length > 0) {
          const oldTopic = topicById.get(task.topicId);
          notes.push(
            `"${task.title}" görevinin konu bağlantısı değişti (${oldTopic?.title ?? 'eski konu'} → ${
              nextTopic.isGeneral ? nextTopic.courseName : nextTopic.title
            }); döngü durumları buna göre yeniden hesaplanır.`,
          );
        }
      }
    }
    let addedNote = false;
    if (req.note !== undefined) {
      const body = clamp(req.note, 2000);
      if (body !== null) {
        extraTaskNotes.push({ task_id: task.id, body });
        addedNote = true;
      }
    }
    if (Object.keys(fields).length > 0) {
      const existing = taskEdits.find((e) => e.task_id === task.id);
      if (existing) {
        Object.assign(existing.fields, fields);
      } else {
        editedTaskIds.add(task.id);
        taskEdits.push({ task_id: task.id, fields });
      }
      taskEditOutcomes[ei] = { status: 'applied', taskId: task.id };
    } else if (addedNote) {
      taskEditOutcomes[ei] = { status: 'applied', taskId: task.id };
    } else {
      taskEditOutcomes[ei] = { status: 'skipped', taskId: task.id, reason: 'Değişecek alan yok.' };
    }
  }

  // --- Explicit pin / unpin (2.3): persisted via taskEdits for K4 undo and
  // applied immediately to all automated processes below.
  const pinnedByTask = new Map<string, boolean>();
  const pins: PinRow[] = [];
  for (const req of requestedPins) {
    const task = taskById.get(req.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (pinnedByTask.has(task.id)) continue;
    pinnedByTask.set(task.id, req.pinned);
    if (Boolean(task.pinned) !== req.pinned) {
      pins.push({ task_id: task.id, pinned: req.pinned });
      const existingEdit = taskEdits.find((e) => e.task_id === task.id);
      if (existingEdit) {
        existingEdit.fields.pinned = req.pinned;
      } else {
        editedTaskIds.add(task.id);
        taskEdits.push({ task_id: task.id, fields: { pinned: req.pinned } });
      }
    }
  }
  const isTaskPinned = (task: CandidateTask): boolean =>
    pinnedByTask.get(task.id) ?? Boolean(task.pinned);
  const isCardPinned = (leader: string): boolean => {
    const members = cardMembers.get(leader) ?? [];
    if (members.length > 0) return members.some(isTaskPinned);
    const t = taskById.get(leader);
    return t ? isTaskPinned(t) : false;
  };

  // --- "Grupları dağıt": the steps become cards of their own, and the empty
  // container goes — SQL decides whether it is deleted or set aside, and does
  // it after the steps are out, never before.
  const taskUngroups: string[] = [];
  for (const request of extraction.taskUngroups.slice(0, MAX_UNGROUPS)) {
    const task = taskById.get(request.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    const container = hasListedSteps.has(task.id) ? task : taskById.get(leaderOf(task));
    if (!container || !hasListedSteps.has(container.id) || taskUngroups.includes(container.id)) continue;
    taskUngroups.push(container.id);
  }
  const ungrouped = new Set(taskUngroups);
  /** A step whose card is being taken apart in this same report is already free. */
  const isLoose = (task: CandidateTask): boolean => task.parentTaskId === null || ungrouped.has(task.parentTaskId);

  // --- "Şunları tek iş olarak grupla": only ever on request, one level deep.
  //
  // Two shapes, and the model is not trusted to tell them apart:
  //   · a topic's concept page and Feynman page are ONE sitting — the learning
  //     card the weekly plan makes. They get a learning container, and one day.
  //   · anything else is a piece of work in parts; homework keeps its label.
  // A study step is never the whole of anything. "Konsepti Feynman'ın üstüne
  // koy" left a concept page that could no longer be ticked off by itself —
  // a container's status is its steps', not its own.
  const taskGroups: TaskGroupRow[] = [];
  const groupedChildIds = new Set<string>();
  /** Containers this report creates, and the steps whose final day they follow. */
  const containerDrafts: (Omit<NewTaskRow, 'due_date' | 'parent_task_id'> & { steps: string[] })[] = [];
  /** Learning pairs that must end up on one day. */
  const pairsToJoin: string[][] = [];
  const isDeadlineSource = (task: CandidateTask): boolean => task.source === 'homework' || task.source === 'ai_attachment';
  const isLearningPair = (members: readonly CandidateTask[]): boolean =>
    new Set(members.map((member) => member.topicId)).size === 1 &&
    members.every((member) => member.type === 'concept_note' || member.type === 'feynman') &&
    members.some((member) => member.type === 'concept_note') &&
    members.some((member) => member.type === 'feynman');
  const openContainer = (members: readonly CandidateTask[], title: string | null): string | null => {
    const first = members[0];
    if (!first) return null;
    const learning = isLearningPair(members);
    const topic = topicById.get(first.topicId);
    const name = title ?? (learning && topic ? sittingCopy(topic.title, studyStyle).title : null);
    if (name === null) return null;
    const id = crypto.randomUUID();
    containerDrafts.push({
      id,
      steps: members.map((member) => member.id),
      topic_id: first.topicId,
      type: learning ? 'learning' : first.type,
      title: name,
      instructions: learning ? style.sitting.instructions : null,
      target_count: null,
      estimated_minutes: null,
      // Only work that has a deadline behind it is filed as homework.
      source: members.every(isDeadlineSource) ? 'homework' : 'manual',
      rescheduled_from_task_id: null,
    });
    for (const member of members) groupedChildIds.add(member.id);
    taskGroups.push({ parent_task_id: id, child_task_ids: members.map((member) => member.id) });
    if (learning) pairsToJoin.push(members.map((member) => member.id));
    return id;
  };

  for (const group of extraction.taskGroups.slice(0, MAX_GROUPS)) {
    const owner = group.parentTaskId === null ? undefined : taskById.get(group.parentTaskId);
    const ownerIsWhole = owner !== undefined && studyStepOf(owner.type) === null && owner.parentTaskId === null;
    const members = [...new Set([...group.childTaskIds, ...(owner && !ownerIsWhole ? [owner.id] : [])])]
      .map((id) => taskById.get(id))
      .filter((task): task is CandidateTask => task !== undefined)
      // A container cannot become a step, and a step stays in the card it is in.
      .filter((task) => !hasListedSteps.has(task.id) && isLoose(task) && !groupedChildIds.has(task.id))
      .filter((task) => !ownerIsWhole || task.id !== owner.id)
      .slice(0, MAX_GROUP_CHILDREN);

    if (ownerIsWhole) {
      if (members.length === 0) continue;
      for (const member of members) groupedChildIds.add(member.id);
      taskGroups.push({ parent_task_id: owner.id, child_task_ids: members.map((member) => member.id) });
      if (owner.type === 'learning') pairsToJoin.push([owner.id, ...members.map((member) => member.id)]);
      continue;
    }
    // Two is the smallest thing worth calling a group.
    if (members.length < 2) continue;
    openContainer(members, clamp(group.newParentTitle, 200));
  }

  // --- A note against a task: something to remember, not something done.
  const taskNotes: TaskNoteRow[] = [...extraTaskNotes];
  for (const note of extraction.taskNotes.slice(0, MAX_NOTES)) {
    const task = taskById.get(note.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    const body = clamp(note.body, 2000);
    if (body === null) continue;
    taskNotes.push({ task_id: task.id, body });
  }

  // --- Time spent, when they actually said a duration.
  const timeLogs: TimeLogRow[] = [];
  for (const log of extraction.timeLogs.slice(0, MAX_TIME_LOGS)) {
    const task = taskById.get(log.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (!Number.isFinite(log.minutes)) continue;
    const minutes = Math.min(1440, Math.max(1, Math.round(log.minutes)));
    const onDate = dayOf(log.daysAgo);
    coveredDates.add(onDate);
    timeLogs.push({ task_id: task.id, minutes, on_date: onDate });
  }

  // --- The exam calendar.
  const examChanges: ExamChangeRow[] = [];
  const examById = new Map(exams.map((exam) => [exam.id, exam]));
  const courseById = new Map(courses.map((course) => [course.id, course]));
  const touchedExamIds = new Set<string>();
  for (const change of extraction.examChanges.slice(0, MAX_EXAM_CHANGES)) {
    // "Vize 5 Aralığa ertelendi" is a date, and counting sixty-odd days to it
    // is the model's weakest arithmetic — so the date it copied wins.
    const examDate =
      validDate(change.exactDate, addDays(logDate, -MAX_DAYS_AGO), addDays(logDate, MAX_EXAM_DAYS_AHEAD)) ??
      (change.dateInDays === null || !Number.isFinite(change.dateInDays)
        ? null
        : addDays(logDate, Math.min(MAX_EXAM_DAYS_AHEAD, Math.max(-MAX_DAYS_AGO, Math.round(change.dateInDays)))));

    if (change.action === 'insert') {
      const course = change.courseId === null ? undefined : courseById.get(change.courseId);
      // An exam with no course has nowhere to live, and one with no date is
      // not yet an exam.
      if (!course || examDate === null) {
        droppedReferences++;
        continue;
      }
      examChanges.push({
        action: 'insert',
        exam_id: null,
        course_id: course.id,
        kind: change.kind,
        title: clamp(change.title, 120) ?? `${course.name} sınavı`,
        exam_date: examDate,
      });
      continue;
    }

    const exam = change.examId === null ? undefined : examById.get(change.examId);
    if (!exam || touchedExamIds.has(exam.id)) {
      if (!exam) droppedReferences++;
      continue;
    }
    const title = clamp(change.title, 120);
    // An update that changes nothing is not an update.
    if (change.action === 'update' && examDate === null && title === null && change.kind === null) continue;
    touchedExamIds.add(exam.id);
    examChanges.push({
      action: change.action,
      exam_id: exam.id,
      course_id: null,
      kind: change.action === 'delete' ? null : change.kind,
      title: change.action === 'delete' ? null : title,
      exam_date: change.action === 'delete' ? null : examDate,
    });
  }

  // --- Rich exam mutations from manage_exams (1.2): app-chosen ids, full
  // metadata (startTime, durationMinutes, location, format, pointTable), and
  // immediate visibility in examById for examScopes & noNewTopicBeforeExam.
  const examChangeOutcomes: Record<number, PlanItemOutcome> = {};
  const deletedExamIds = new Set<string>();
  for (let exi = 0; exi < extraExamChanges.length; exi++) {
    const req = extraExamChanges[exi]!;
    if (req.action === 'insert') {
      const course = req.courseId ? courseById.get(req.courseId) : undefined;
      const examDate = req.examDate
        ? validDate(req.examDate, addDays(logDate, -365), addDays(logDate, MAX_EXAM_DAYS_AHEAD))
        : null;
      if (!course || !examDate) {
        droppedReferences++;
        examChangeOutcomes[exi] = { status: 'rejected', reason: !course ? 'Ders bulunamadı.' : 'Geçersiz sınav tarihi.' };
        continue;
      }
      const id = req.examId ?? crypto.randomUUID();
      const title = clamp(req.title ?? null, 120) ?? `${course.name} sınavı`;
      const kind: ExamKind = req.kind ?? 'other';
      const row: ExamChangeRow = {
        action: 'insert',
        exam_id: id,
        course_id: course.id,
        kind,
        title,
        exam_date: examDate,
        ...(req.startTime !== undefined ? { start_time: req.startTime } : {}),
        ...(req.weightPercent !== undefined ? { weight_percent: req.weightPercent } : {}),
        ...(req.durationMinutes !== undefined ? { duration_minutes: req.durationMinutes } : {}),
        ...(req.location !== undefined ? { location: req.location } : {}),
        ...(req.format !== undefined ? { format: req.format } : {}),
        ...(req.pointTable !== undefined ? { point_table: req.pointTable ? [...req.pointTable] : null } : {}),
      };
      examChanges.push(row);
      examById.set(id, {
        id,
        courseId: course.id,
        kind,
        title,
        examDate,
        startTime: req.startTime ?? null,
        weightPercent: req.weightPercent ?? null,
        durationMinutes: req.durationMinutes ?? null,
        location: req.location ?? null,
        format: req.format ?? null,
        pointTable: req.pointTable ?? null,
      });
      examChangeOutcomes[exi] = { status: 'applied', taskId: id };
      continue;
    }

    const exam = req.examId ? examById.get(req.examId) : undefined;
    if (!exam || touchedExamIds.has(exam.id)) {
      if (!exam) droppedReferences++;
      examChangeOutcomes[exi] = { status: 'rejected', reason: !exam ? 'Sınav bulunamadı.' : 'Aynı sınav birden fazla kez değiştirildi.' };
      continue;
    }

    if (req.action === 'delete') {
      touchedExamIds.add(exam.id);
      deletedExamIds.add(exam.id);
      examChanges.push({
        action: 'delete',
        exam_id: exam.id,
        course_id: null,
        kind: null,
        title: null,
        exam_date: null,
      });
      examChangeOutcomes[exi] = { status: 'applied', taskId: exam.id };
      continue;
    }

    const title = req.title !== undefined ? clamp(req.title, 120) : null;
    const examDate = req.examDate
      ? validDate(req.examDate, addDays(logDate, -365), addDays(logDate, MAX_EXAM_DAYS_AHEAD))
      : null;
    const row: ExamChangeRow = {
      action: 'update',
      exam_id: exam.id,
      course_id: req.courseId ?? null,
      kind: req.kind ?? null,
      title,
      exam_date: examDate,
      ...(req.startTime !== undefined ? { start_time: req.startTime } : {}),
      ...(req.weightPercent !== undefined ? { weight_percent: req.weightPercent } : {}),
      ...(req.durationMinutes !== undefined ? { duration_minutes: req.durationMinutes } : {}),
      ...(req.location !== undefined ? { location: req.location } : {}),
      ...(req.format !== undefined ? { format: req.format } : {}),
      ...(req.pointTable !== undefined ? { point_table: req.pointTable ? [...req.pointTable] : null } : {}),
    };
    const changedAnything =
      row.course_id !== null ||
      row.kind !== null ||
      row.title !== null ||
      row.exam_date !== null ||
      'start_time' in row ||
      'weight_percent' in row ||
      'duration_minutes' in row ||
      'location' in row ||
      'format' in row ||
      'point_table' in row;
    if (!changedAnything) {
      examChangeOutcomes[exi] = { status: 'skipped', taskId: exam.id, reason: 'Değişecek alan yok.' };
      continue;
    }
    touchedExamIds.add(exam.id);
    examChanges.push(row);
    examById.set(exam.id, {
      ...exam,
      courseId: row.course_id ?? exam.courseId,
      kind: row.kind ?? exam.kind,
      title: row.title ?? exam.title,
      examDate: row.exam_date ?? exam.examDate,
    });
    examChangeOutcomes[exi] = { status: 'applied', taskId: exam.id };
  }

  // --- Book entries they say are behind them now.
  const mistakeResolutions: MistakeResolutionRow[] = [];
  const openMistakeIds = new Set(openMistakes.map((mistake) => mistake.id));
  const resolvedIds = new Set<string>();
  for (const resolution of extraction.mistakeResolutions.slice(0, MAX_RESOLUTIONS)) {
    if (!openMistakeIds.has(resolution.mistakeId)) {
      droppedReferences++;
      continue;
    }
    if (resolvedIds.has(resolution.mistakeId)) continue;
    resolvedIds.add(resolution.mistakeId);
    mistakeResolutions.push({ mistake_id: resolution.mistakeId });
  }

  // --- What an exam covers: "vize 1 ilk beş haftayı kapsıyor". Weeks become
  // that course's topics here, from the list the student sees; a result or a
  // plan in the same report already reads the new list.
  const examScopes: ExamScopeRow[] = [];
  const scopedTopicIds: Record<string, readonly string[]> = { ...examTopicIds };
  for (const scope of extraction.examScopes.slice(0, MAX_SCOPES)) {
    const exam = examById.get(scope.examId);
    if (!exam) {
      droppedReferences++;
      continue;
    }
    if (examScopes.some((row) => row.exam_id === exam.id)) continue;
    const from = scope.fromWeek !== null && Number.isFinite(scope.fromWeek) ? scope.fromWeek : null;
    const until = scope.untilWeek !== null && Number.isFinite(scope.untilWeek) ? scope.untilWeek : null;
    const byWeek =
      from === null && until === null
        ? []
        : topics.filter(
            (topic) =>
              topic.courseId === exam.courseId &&
              topic.weekNumber !== null &&
              topic.weekNumber >= (from ?? 1) &&
              topic.weekNumber <= (until ?? Number.MAX_SAFE_INTEGER),
          );
    const named = scope.topicIds.filter((id) => topicById.has(id));
    const topicIds = [...new Set([...byWeek.map((topic) => topic.id), ...named])];
    if (topicIds.length === 0) {
      notes.push(`${exam.title} için söylenen haftalarda konu bulamadım; sınavın konuları değişmedi.`);
      continue;
    }
    examScopes.push({ exam_id: exam.id, topic_ids: topicIds, replace: scope.replace });
    scopedTopicIds[exam.id] = scope.replace
      ? topicIds
      : [...new Set([...(examTopicIds[exam.id] ?? []), ...topicIds])];
  }

  // --- How an exam went: "vizeden 65 aldım", "kötü geçti, Gauss'ta zorlandım".
  //
  // The same thing the exam screen's "Sınav nasıl geçti?" does, said instead
  // of tapped: every topic the exam covered is reviewed at the exam's quality,
  // a topic named as the hard part fails whatever the rest did, and what is
  // left of the sprint is no longer work. All of it through the paths the undo
  // already knows: topic reviews are snapshotted, removals are snapshotted.
  const examResults: ExamResultRow[] = [];
  for (const result of extraction.examResults.slice(0, MAX_EXAM_CHANGES)) {
    const exam = examById.get(result.examId);
    if (!exam) {
      droppedReferences++;
      continue;
    }
    if (examResults.some((row) => row.exam_id === exam.id)) continue;
    if (exam.examDate > logDate) {
      notes.push(`${exam.title} henüz yapılmadı; sonucunu sınavdan sonra yazabilirsin.`);
      continue;
    }

    const max = result.maxScore !== null && Number.isFinite(result.maxScore) && result.maxScore > 0 ? result.maxScore : 100;
    const percent =
      result.score === null || !Number.isFinite(result.score)
        ? null
        : Math.min(100, Math.max(0, (result.score / max) * 100));
    const outcome =
      percent !== null
        ? outcomeForScore(percent)
        : result.outcome !== null && Number.isFinite(result.outcome)
          ? (Math.min(5, Math.max(1, Math.round(result.outcome))) as 1 | 2 | 3 | 4 | 5)
          : null;
    if (outcome === null) continue;

    const hard = new Set(result.hardTopicIds.filter((id) => topicById.has(id)));
    for (const topicId of new Set([...(scopedTopicIds[exam.id] ?? []), ...hard])) {
      if (!topicById.has(topicId)) continue;
      recordQuality(topicId, hard.has(topicId) ? HARD_TOPIC_QUALITY : outcome, logDate);
    }
    for (const task of tasks) {
      if (task.originExamId !== exam.id || task.source !== 'exam_cram' || !MOVABLE_STATUSES.has(task.status)) continue;
      // A mixed set's step leaves with its set; the removal covers the group.
      if (task.parentTaskId !== null && taskById.get(task.parentTaskId)?.originExamId === exam.id) continue;
      if (isCardPinned(leaderOf(task))) {
        notes.push(`"${task.title}" sabitlenmiş olduğu için sınav sonrası kapatılmadı.`);
        continue;
      }
      requestRemoval(task.id, 'Sınav geçti');
    }
    examResults.push({
      exam_id: exam.id,
      outcome,
      note: result.score === null || !Number.isFinite(result.score) ? null : `${result.score}/${max}`,
    });
  }

  // --- "Vize için plan çıkar": the sprint the exam screen would have built,
  // with the same rules — only in the last week, weakest topic first. Old
  // sprint tasks nobody has started make way for the new ones.
  const cramRows: NewTaskRow[] = [];
  const examLinks: ExamLinkRow[] = [];
  const examPlans: ScheduleFacts['examPlans'] = [];
  for (const request of extraction.examPlans.slice(0, MAX_EXAM_PLANS)) {
    const exam = examById.get(request.examId);
    if (!exam) {
      droppedReferences++;
      continue;
    }
    if (examPlans.some((plan) => plan.examId === exam.id)) continue;
    const daysLeft = diffInDays(logDate, exam.examDate);
    if (daysLeft < 0) {
      notes.push(`${exam.title} geçti; plan çıkarılmadı.`);
      continue;
    }
    if (daysLeft > CRAM_WINDOW_DAYS) {
      notes.push(
        `${exam.title} için ${daysLeft} gün var; sınav planı son ${CRAM_WINDOW_DAYS} güne kurulur. O zamana kadar haftalık plan işini görür.`,
      );
      continue;
    }
    const context = cramContexts.find((candidate) => candidate.examId === exam.id);
    if (!context) continue;

    const cram = buildCramPlan({
      today: logDate,
      examDate: exam.examDate,
      topics: context.topics,
      capacityByWeekday,
      dateBudgets,
      committedByDate: context.committedByDate,
      reviewsOpen,
      studyStyle,
    });
    notes.push(...cram.notes);
    const addOnly = addOnlySprintExamIds.includes(exam.id);
    // What the new plan would write, keyed so an old task that is the very
    // same work — same topic, kind and day; for a set the same day and topics —
    // is recognised. Asked twice, the sprint used to take its own untouched
    // tasks away and write their twins back: "4 kalkar, 4 yeni", nothing new.
    const itemKey = (topicId: string, type: TaskType, date: IsoDate) => `${topicId}|${type}|${date}`;
    const setKey = (date: IsoDate, topicIds: readonly string[]) => `set|${date}|${[...topicIds].sort().join(',')}`;
    const planned = new Set([
      ...cram.days.flatMap((day) => day.items).map((item) => itemKey(item.topicId, item.type, item.dueDate)),
      ...cram.mixedSets.map((set) => setKey(set.dueDate, set.parts.map((part) => part.topicId))),
    ]);
    const untouched = (t: CandidateTask) => t.status === 'pending' && t.completedCount === 0 && !isTaskPinned(t);
    const stillThere = new Set<string>();
    for (const task of tasks) {
      if (task.originExamId !== exam.id || task.source !== 'exam_cram') continue;
      // A set goes whole or not at all: its steps are never taken one by one,
      // and a set with a step already worked on or pinned stays.
      if (task.parentTaskId !== null) continue;
      const steps = tasks.filter((step) => step.parentTaskId === task.id);
      const anyPinned = isTaskPinned(task) || steps.some(isTaskPinned);
      if (anyPinned && !addOnly && task.status === 'pending' && task.completedCount === 0) {
        notes.push(`"${task.title}" sabitlenmiş olduğu için sınav planı yenilemesinde korundu.`);
        continue;
      }
      if (!untouched(task) || !steps.every(untouched)) continue;
      const key =
        steps.length > 0 ? setKey(task.dueDate, steps.map((step) => step.topicId)) : itemKey(task.topicId, task.type, task.dueDate);
      if (planned.has(key) && !stillThere.has(key)) {
        stillThere.add(key);
        continue;
      }
      // Add mode: every task already there stays.
      if (!addOnly) requestRemoval(task.id, 'Sınav planı yenilendi');
    }
    // Add mode: a step some open task already does for this exam's days is not added again.
    const openOn = (topicId: string, step: StudyStep, isReview: boolean): boolean =>
      tasks.some(
        (task) =>
          task.topicId === topicId &&
          MOVABLE_STATUSES.has(task.status) &&
          task.dueDate >= logDate &&
          task.dueDate <= exam.examDate &&
          (isReview ? task.type === REVIEW_TASK_TYPE : loopStepsOf(task).includes(step)),
      );
    const openSetOn = (date: IsoDate): boolean =>
      tasks.some(
        (task) => task.parentTaskId === null && task.type === 'mock_exam' && task.dueDate === date && MOVABLE_STATUSES.has(task.status),
      );
    const reviewTopics = new Set(cram.readiness.filter((topic) => topic.isReview).map((topic) => topic.id));
    let added = 0;
    let kept = stillThere.size;
    for (const item of cram.days.flatMap((day) => day.items)) {
      if (cramRows.length >= MAX_CRAM_TASKS || !topicById.has(item.topicId)) continue;
      if (stillThere.has(itemKey(item.topicId, item.type, item.dueDate))) continue;
      if (addOnly && openOn(item.topicId, item.step, reviewTopics.has(item.topicId))) {
        kept++;
        continue;
      }
      const id = crypto.randomUUID();
      cramRows.push({
        id,
        parent_task_id: null,
        topic_id: item.topicId,
        type: item.type,
        title: item.title,
        instructions: item.instructions,
        target_count: item.targetCount,
        estimated_minutes: item.estimatedMinutes,
        due_date: item.dueDate,
        source: 'exam_cram',
        rescheduled_from_task_id: null,
      });
      examLinks.push({ task_id: id, exam_id: exam.id });
      added++;
    }
    // Mixed sets: the set is the container, each topic a step under it, so
    // each topic's score reaches its own review schedule.
    let mixedSets = 0;
    for (const set of cram.mixedSets) {
      if (cramRows.length + 1 + set.parts.length > MAX_CRAM_TASKS) break;
      const parts = set.parts.filter((part) => topicById.has(part.topicId));
      const lead = parts[0];
      if (lead === undefined || parts.length < 2) continue;
      if (stillThere.has(setKey(set.dueDate, set.parts.map((part) => part.topicId)))) continue;
      if (addOnly && openSetOn(set.dueDate)) {
        kept++;
        continue;
      }
      const setId = crypto.randomUUID();
      cramRows.push({
        id: setId,
        parent_task_id: null,
        topic_id: lead.topicId,
        type: 'mock_exam',
        title: set.title,
        instructions: set.instructions,
        target_count: null,
        estimated_minutes: set.estimatedMinutes,
        due_date: set.dueDate,
        source: 'exam_cram',
        rescheduled_from_task_id: null,
      });
      examLinks.push({ task_id: setId, exam_id: exam.id });
      for (const part of parts) {
        const stepId = crypto.randomUUID();
        cramRows.push({
          id: stepId,
          parent_task_id: setId,
          topic_id: part.topicId,
          type: 'problem_set',
          title: part.title,
          instructions: part.instructions,
          target_count: part.problems,
          estimated_minutes: part.minutes,
          due_date: set.dueDate,
          source: 'exam_cram',
          rescheduled_from_task_id: null,
        });
        examLinks.push({ task_id: stepId, exam_id: exam.id });
      }
      added++;
      mixedSets++;
    }
    examPlans.push({ examId: exam.id, tasks: added, days: cram.days.length, mixedSets, kept });
  }

  // --- "Fizik ödevi acil" — and "artık acil değil". Urgency belongs to the
  // card the student sees, not to one of its steps.
  const urgentByLeader = new Map<string, boolean>();
  const priorities: PriorityRow[] = [];
  for (const request of extraction.priorities.slice(0, MAX_PRIORITIES)) {
    const task = taskById.get(request.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    const leader = taskById.get(leaderOf(task)) ?? task;
    if (urgentByLeader.has(leader.id)) continue;
    urgentByLeader.set(leader.id, request.urgent);
    if (leader.isPriority !== request.urgent) priorities.push({ task_id: leader.id, is_priority: request.urgent });
  }
  /** Urgent work keeps its day when a day has to shed some. */
  const isUrgent = (task: CandidateTask): boolean =>
    urgentByLeader.get(leaderOf(task)) ?? taskById.get(leaderOf(task))?.isPriority ?? task.isPriority;

  // --- "Yarın 9'da hatırlat". The phone schedules it; the server only makes
  // sure the day and the hour are real ones.
  const reminders: CheckinReminder[] = [];
  for (const request of extraction.reminders.slice(0, MAX_REMINDERS)) {
    const text = clamp(request.text, 120);
    if (text === null || !Number.isFinite(request.daysAhead)) continue;
    const clock = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(request.time?.trim() ?? '');
    reminders.push({
      date: addDays(logDate, Math.min(MAX_REMINDER_DAYS_AHEAD, Math.max(0, Math.round(request.daysAhead)))),
      time: clock ? `${clock[1]!.padStart(2, '0')}:${clock[2]}` : DEFAULT_REMINDER_TIME,
      text,
    });
  }

  // --- Tasks the student asks to drop outright.
  for (const removal of extraction.taskRemovals.slice(0, MAX_REMOVALS)) {
    requestRemoval(removal.taskId, clamp(removal.reason, 200));
  }

  // "Geciken işleri kapat": everything open and overdue, as whole cards. The
  // SQL keeps its usual rule — untouched work is deleted with a snapshot,
  // anything with progress, notes or time on it is only set aside.
  const backlog: ScheduleFacts['backlog'] = [];
  const isOverdue = (task: CandidateTask): boolean => MOVABLE_STATUSES.has(task.status) && task.dueDate < logDate;
  const backlogActions = new Set(extraction.backlogActions.map((request) => request.action));
  if (backlogActions.has('close')) {
    const leaders = new Set(tasks.filter((task) => isOverdue(task) && !handledTaskIds.has(task.id)).map(leaderOf));
    let closedCount = 0;
    for (const leader of leaders) {
      if (isCardPinned(leader)) {
        notes.push(`"${taskById.get(leader)?.title}" sabitlenmiş olduğu için geciken işlerde kapatılmadı.`);
        continue;
      }
      requestRemoval(leader, 'Geciken iş kapatıldı');
      closedCount++;
    }
    backlog.push({ action: 'close', tasks: closedCount });
  }

  const taskRemovals: TaskRemovalRow[] = [...removalIds].map(([task_id, info]) => ({
    task_id,
    reason: info.reason,
    keep_loop: info.keepLoop,
    ...(info.suppressUntil ? { suppress_until: info.suppressUntil } : {}),
  }));

  // --- Days the student cannot work.
  //
  // "Pazar gününü boşalt, o gün hiçbir şey yapamam, o günün görevlerini bugünden
  // başlayarak dağıt" is three instructions in one sentence: empty that day,
  // keep the work, and start putting it back from today. None of it is a
  // deletion, so none of it belongs anywhere else in this file.
  //
  // The model says WHICH day; which day each task lands on is worked out here,
  // against the student's own capacity — that is not a judgement a language
  // model gets to make.
  const clampAhead = (days: number): number => Math.min(CLEAR_WINDOW_DAYS, Math.max(0, Math.round(days)));
  /** "Cumadan pazartesiye kadar": every day of a stretch; a missing or backwards end means one day. */
  const stretch = (fromDays: number, untilDays: number | null): IsoDate[] => {
    const first = clampAhead(fromDays);
    const last = untilDays === null || !Number.isFinite(untilDays) ? first : Math.max(first, clampAhead(untilDays));
    return Array.from({ length: last - first + 1 }, (_, index) => addDays(logDate, first + index));
  };

  const closedWeekdays = new Set<number>(blockedWeekdays);
  const newlyClosedWeekdays = new Set<number>();
  const clearedDates = new Set<IsoDate>();
  /** null = they did not say, and the day the report covers is as early as it gets. */
  let statedSpreadFrom: number | null = null;

  for (const clearance of extraction.dayClearances.slice(0, MAX_CLEARANCES)) {
    if (!Number.isFinite(clearance.daysAhead)) continue;
    for (const date of stretch(clearance.daysAhead, clearance.untilDaysAhead)) {
      clearedDates.add(date);

      // "Pazarları hiç çalışamam" is not a fact about this Sunday: it closes the
      // weekday itself, here and on the profile, so next week's plan knows too.
      if (clearance.everyWeek) {
        const weekday = isoWeekday(date);
        newlyClosedWeekdays.add(weekday);
        closedWeekdays.add(weekday);
        for (let ahead = 0; ahead <= CLEAR_WINDOW_DAYS; ahead++) {
          const day = addDays(logDate, ahead);
          if (isoWeekday(day) === weekday) clearedDates.add(day);
        }
      }
    }

    if (clearance.spreadFromDaysAhead !== null && Number.isFinite(clearance.spreadFromDaysAhead)) {
      const from = clampAhead(clearance.spreadFromDaysAhead);
      statedSpreadFrom = statedSpreadFrom === null ? from : Math.min(statedSpreadFrom, from);
    }
  }

  // "Pazarları artık çalışabiliyorum" lifts the standing rule — for the spread
  // below as much as for next week's plan. A report that closes and reopens the
  // same weekday contradicts itself, and the stricter reading wins.
  const reopenedWeekdays = new Set<number>();
  for (const reopen of extraction.reopenedWeekdays.slice(0, 7)) {
    if (!Number.isFinite(reopen.daysAhead)) continue;
    const weekday = isoWeekday(addDays(logDate, clampAhead(reopen.daysAhead)));
    if (newlyClosedWeekdays.has(weekday) || reopenedWeekdays.has(weekday)) continue;
    if (!blockedWeekdays.includes(weekday)) {
      notes.push(`${weekdayName(weekday)} zaten kapalı bir gün değildi.`);
      continue;
    }
    reopenedWeekdays.add(weekday);
    closedWeekdays.delete(weekday);
  }

  // "Yarın sadece 1 saatim var": that day's own limit, in place of what it
  // usually holds. "Hafif olsun" names no number, and the model may not invent
  // one — the share below is the app's, applied the same way every time.
  const budgetByDate = new Map<IsoDate, number>();
  for (const load of extraction.dayLoads.slice(0, MAX_DAY_LOADS)) {
    if (!Number.isFinite(load.daysAhead)) continue;
    for (const date of stretch(load.daysAhead, load.untilDaysAhead)) {
      const usual = capacityByWeekday?.[isoWeekday(date)] ?? DEFAULT_DAILY_CAPACITY;
      budgetByDate.set(
        date,
        load.minutes !== null && Number.isFinite(load.minutes)
          ? Math.min(600, Math.max(0, Math.round(load.minutes)))
          : Math.max(MIN_LIGHT_DAY_MINUTES, Math.round((usual * LIGHT_DAY_SHARE) / 5) * 5),
      );
    }
  }

  // "17–20 Aralık günde 1 saatim var": a budget that stays (H6). It moves
  // what no longer fits now, like dayLoads, and is saved so every later plan,
  // the board and the day list keep using it. null gives the day back.
  const dateBudgetChanges: { date: IsoDate; minutes: number | null }[] = [];
  const storedBudget = new Map<IsoDate, number>(Object.entries(dateBudgets));
  for (const budget of extraction.dayBudgets.slice(0, MAX_DAY_LOADS)) {
    if (!Number.isFinite(budget.daysAhead)) continue;
    const first = Math.min(COMMAND_MAX_DAYS - 1, Math.max(0, Math.round(budget.daysAhead)));
    const last =
      budget.untilDaysAhead === null || !Number.isFinite(budget.untilDaysAhead)
        ? first
        : Math.min(first + DAY_BUDGET_STRETCH - 1, COMMAND_MAX_DAYS - 1, Math.max(first, Math.round(budget.untilDaysAhead)));
    const minutes =
      budget.minutes === null || !Number.isFinite(budget.minutes)
        ? null
        : Math.min(600, Math.max(0, Math.round(budget.minutes)));
    for (let ahead = first; ahead <= last; ahead++) {
      const date = addDays(logDate, ahead);
      const seen = dateBudgetChanges.findIndex((change) => change.date === date);
      if (seen >= 0) dateBudgetChanges.splice(seen, 1);
      dateBudgetChanges.push({ date, minutes });
      if (minutes === null) {
        storedBudget.delete(date);
        budgetByDate.delete(date);
      } else {
        storedBudget.set(date, minutes);
        budgetByDate.set(date, minutes);
      }
    }
  }
  for (const minutes of new Set(dateBudgetChanges.map((change) => change.minutes))) {
    const days = dateBudgetChanges.filter((change) => change.minutes === minutes).map((change) => change.date);
    notes.push(
      minutes === null
        ? `${dayStretchLabel(days)}: güne özel bütçe kaldırıldı, haftanın o gününün olağan bütçesi geçerli.`
        : `${dayStretchLabel(days)}: günlük bütçe ${minutes} dk olarak kaydedildi; planlar ve pano bunu kullanır.`,
    );
  }

  const moveByTaskId = new Map<string, IsoDate>();
  const moveMeta: Record<string, MoveMeta> = {};
  const recordMove = (taskId: string, to: IsoDate, meta: MoveMeta): void => {
    const original = taskById.get(taskId);
    if (original && original.dueDate === to) {
      moveByTaskId.delete(taskId);
      delete moveMeta[taskId];
      return;
    }
    moveByTaskId.set(taskId, to);
    moveMeta[taskId] = meta;
  };
  /**
   * Work the student reported on in the same breath still has to leave a closed
   * day: "5 soru çözdüm, pazarı boşalt" leaves five questions to do, and they
   * cannot be done on a day the student says is impossible. What counts is the
   * status the task ends this check-in with, not the one it started with.
   */
  const canMove = (task: CandidateTask): boolean => {
    if (removalIds.has(task.id)) return false;
    const update = taskUpdates.find((row) => row.task_id === task.id);
    return update === undefined ? MOVABLE_STATUSES.has(task.status) : MOVABLE_STATUSES.has(update.new_status);
  };
  const dayOfTask = (task: CandidateTask): IsoDate => moveByTaskId.get(task.id) ?? task.dueDate;
  /** Homework has a real deadline behind it; a generated study step does not. */
  const hasDeadline = (task: CandidateTask): boolean => task.source === 'homework' || task.source === 'ai_attachment';
  /** Days whose budget MAS deep work narrowed while this report placed work: said out loud at the end. */
  const narrowedBySide = new Map<IsoDate, number>();
  const capacityOn = (date: IsoDate): number => {
    const own = budgetByDate.get(date) ?? storedBudget.get(date);
    if (own !== undefined) return own;
    const usual = capacityByWeekday?.[isoWeekday(date)] ?? DEFAULT_DAILY_CAPACITY;
    const side = Math.max(0, sideReservedByDate[date] ?? 0);
    if (side <= 0 || usual <= 0) return usual;
    narrowedBySide.set(date, side);
    return academicBudget(usual, side);
  };
  /** Days nothing may be moved onto: emptied, closed for good, or given up as missed. */
  const offLimits = (date: IsoDate): boolean =>
    clearedDates.has(date) || missedDates.has(date) || closedWeekdays.has(isoWeekday(date));

  const knownCourses = new Set([...courses.map((course) => course.id), ...topics.map((topic) => topic.courseId)]);

  // A single task the student named: their day wins, no arithmetic needed.
  //
  // It moves as the card it is. A container takes its steps along — "fizik
  // ödevini cumaya al" leaving the parts on their old days would be half a
  // move — and a step of a learning card takes the whole card, because the
  // concept page and the Feynman page are one sitting. A part of homework may
  // move on its own: "grafiği cumaya al" is exactly that.
  const explicitMoves = new Set<string>();
  const moveTo = (task: CandidateTask, date: IsoDate, reason?: string): void => {
    explicitMoves.add(task.id);
    recordMove(task.id, date, reason ? { cause: 'requested', reason } : { cause: 'requested' });
  };
  for (const move of extraction.taskReschedules.slice(0, MAX_MOVES)) {
    const task = taskById.get(move.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (!canMove(task) || !Number.isFinite(move.dueInDays)) continue;
    const date = addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(move.dueInDays))));
    const leader = taskById.get(leaderOf(task)) ?? task;
    const wholeCard = hasListedSteps.has(task.id) || leader.type === 'learning';
    const riders = wholeCard ? (cardMembers.get(leader.id) ?? [task]).filter(canMove) : [task];
    for (const rider of riders) moveTo(rider, date);
  }

  // Asked for by step: only that row moves, and it stays part of its card. A
  // container is not a step, so naming one still moves everything under it.
  for (const move of stepMoves.slice(0, MAX_MOVES)) {
    const task = taskById.get(move.taskId);
    if (!task) {
      droppedReferences++;
      continue;
    }
    if (!canMove(task) || !Number.isFinite(move.dueInDays)) continue;
    const date = addDays(logDate, Math.min(MAX_DAYS_AHEAD, Math.max(0, Math.round(move.dueInDays))));
    const riders = hasListedSteps.has(task.id) ? (cardMembers.get(task.id) ?? [task]).filter(canMove) : [task];
    for (const rider of riders) moveTo(rider, date);
  }

  /** The part of a card that can still go elsewhere: not done, not removed, not placed by the student. */
  const movingPart = (leader: string): CandidateTask[] =>
    (cardMembers.get(leader) ?? []).filter((member) => canMove(member) && !explicitMoves.has(member.id));
  /** A card costs what its steps cost; a container with listed steps adds nothing of its own. */
  const minutesOf = (members: readonly CandidateTask[]): number => {
    const own = members
      .filter((member) => !hasListedSteps.has(member.id))
      .reduce((sum, member) => sum + (member.estimatedMinutes ?? ASSUMED_TASK_MINUTES), 0);
    return own > 0 ? own : ASSUMED_TASK_MINUTES;
  };
  const lateTitles = new Set<string>();

  /**
   * Puts whole cards onto the given days through the spread a cleared day has
   * always used: deadlines first, the first day with room, and — when no day
   * has any — the emptiest one, because the day they came off is not an option.
   *
   * Cards, not rows: a learning task's two steps placed one by one could land
   * on different days, and the one sitting they stand for would be split.
   */
  const moveCards = (
    leaders: Iterable<string>,
    days: readonly IsoDate[],
    reason?: string,
    strategy: ClearanceStrategy = 'first_fit',
  ): { overflowMinutes: number } => {
    const cards = [...new Set(leaders)]
      .slice(0, MAX_MOVES)
      .map((leader) => ({ leader, members: movingPart(leader) }))
      .filter((card) => card.members.length > 0);
    if (cards.length === 0) return { overflowMinutes: 0 };
    if (days.length === 0) {
      notes.push('Taşınacak boş gün kalmadı; bazı görevler yerinde kaldı.');
      return { overflowMinutes: 0 };
    }

    const moving = new Set(cards.flatMap((card) => card.members.map((member) => member.id)));
    // What each day already owes, so the spread does not pile work onto a day
    // that is full of its own.
    const committed = new Map<IsoDate, number>();
    for (const task of tasks) {
      if (!canMove(task) || moving.has(task.id) || hasListedSteps.has(task.id)) continue;
      const day = dayOfTask(task);
      committed.set(day, (committed.get(day) ?? 0) + (task.estimatedMinutes ?? ASSUMED_TASK_MINUTES));
    }

    const budgets: DayBudget[] = days.map((date) => ({
      date,
      capacityMinutes: capacityOn(date),
      committedMinutes: committed.get(date) ?? 0,
    }));
    const cleared: ClearedTask[] = cards.map(({ leader, members }) => {
      const deadlines = members.filter(hasDeadline).map((member) => member.dueDate).sort();
      return {
        id: leader,
        // A deadline is where the work was due, wherever it sits today.
        dueDate: deadlines[0] ?? dayOfTask(members[0]!),
        estimatedMinutes: minutesOf(members),
        hasDeadline: deadlines.length > 0,
        pinned: members.some(isTaskPinned),
      };
    });

    const spread = planDayClearance({ days: budgets, tasks: cleared, strategy });
    for (const placement of spread.placements) {
      for (const member of movingPart(placement.taskId)) {
        recordMove(member.id, placement.date, reason ? { cause: 'requested', reason } : { cause: 'requested' });
      }
    }
    for (const leader of spread.lateTaskIds) {
      const title = taskById.get(leader)?.title;
      if (title) lateTitles.add(title);
    }
    return { overflowMinutes: spread.overflowMinutes };
  };

  // A learning pair grouped in this report is one sitting, so one day: the
  // day the student gave, else the earlier of the two — pulling work forward
  // beats pushing it back — but never a day already behind them when one of
  // the pair is still ahead.
  for (const pair of pairsToJoin) {
    const members = pair.map((id) => taskById.get(id)).filter((task): task is CandidateTask => task !== undefined);
    const movable = members.filter(canMove);
    if (movable.length < 2) continue;
    const stated = movable.filter((member) => explicitMoves.has(member.id)).map(dayOfTask).sort()[0];
    const days = movable.map(dayOfTask).sort();
    const earliest = days[0]!;
    const day = stated ?? (earliest < logDate && days.some((d) => d >= logDate) ? logDate : earliest);
    for (const member of movable) moveTo(member, day);
  }

  // "Salı ile perşembenin görevlerini değiştir": whole cards trade days. Work
  // due on the earlier day cannot go to the later one past its deadline, so
  // it stays and is named.
  const swaps: ScheduleFacts['swaps'] = [];
  for (const swap of extraction.daySwaps.slice(0, MAX_SWAPS)) {
    if (!Number.isFinite(swap.firstDaysAhead) || !Number.isFinite(swap.secondDaysAhead)) continue;
    const first = addDays(logDate, clampAhead(swap.firstDaysAhead));
    const second = addDays(logDate, clampAhead(swap.secondDaysAhead));
    if (first === second) continue;
    const leadersOn = (date: IsoDate): string[] => [
      ...new Set(
        tasks
          .filter((task) => canMove(task) && !explicitMoves.has(task.id) && dayOfTask(task) === date)
          .map(leaderOf),
      ),
    ];
    const plan = [
      ...leadersOn(first).map((leader) => ({ leader, to: second })),
      ...leadersOn(second).map((leader) => ({ leader, to: first })),
    ];
    for (const { leader, to } of plan) {
      const members = movingPart(leader);
      if (members.some(isTaskPinned)) {
        notes.push(`"${taskById.get(leader)?.title}" sabitlenmiş olduğu için gün değişiminde yerinde kaldı.`);
        continue;
      }
      if (members.some((member) => isDeadlineSource(member) && member.dueDate < to)) {
        notes.push(`"${taskById.get(leader)?.title}" teslimi ${relativeDay(to, logDate)} günden önce olduğu için yerinde kaldı.`);
        continue;
      }
      for (const member of members) moveTo(member, to, 'günler yer değiştirdi');
    }
    swaps.push({ first, second });
  }

  // "Konu sırasına göre diz, günlerdeki görev sayısı aynı kalsın": the days
  // keep their number of cards and only the cards trade places — the earliest
  // topic week takes the earliest slot, and within a topic the loop's order
  // holds. Deadlines and urgent work keep their days; the repair below then
  // keeps every quiz from coming before its own Feynman page.
  const syllabusOrders: ScheduleFacts['syllabusOrders'] = [];
  const orderedDates = new Set<IsoDate>();
  for (const order of extraction.syllabusOrders.slice(0, MAX_STRETCH_OPS)) {
    if (!Number.isFinite(order.fromDaysAhead)) continue;
    const window = stretch(order.fromDaysAhead, order.untilDaysAhead ?? order.fromDaysAhead + DEFAULT_STRETCH_DAYS);
    const from = window[0]!;
    const until = window.at(-1)!;
    const onlyCourses = new Set(order.courseIds.filter((id) => knownCourses.has(id)));
    const leaders = [
      ...new Set(
        tasks
          .filter((task) => {
            const day = dayOfTask(task);
            if (
              !canMove(task) ||
              explicitMoves.has(task.id) ||
              isUrgent(task) ||
              isTaskPinned(task) ||
              day < from ||
              day > until
            ) {
              return false;
            }
            const course = courseOf(task);
            return onlyCourses.size === 0 || (course !== null && onlyCourses.has(course));
          })
          .map(leaderOf),
      ),
    ].filter((leader) => {
      const members = movingPart(leader);
      return members.length > 0 && !members.some(isDeadlineSource);
    });

    const slots = leaders.map((leader) => dayOfTask(taskById.get(leader)!)).sort();
    // Syllabus order, then the loop's own order within a topic — never the
    // alphabet. Cards that rank the same share a run of slots, and within it a
    // card keeps the day it already has whenever that day is in the run: the
    // fewest moves that honour the order.
    const topicOf = (leader: string) => topicById.get(taskById.get(leader)!.topicId);
    const stepOf = (leader: string) =>
      Math.min(...(cardMembers.get(leader) ?? [taskById.get(leader)!]).map((m) => KEEP_RANK[m.type] ?? DEFAULT_KEEP_RANK));
    const compare = (a: string, b: string): number => {
      const topicA = topicOf(a);
      const topicB = topicOf(b);
      const bySyllabus =
        topicA && topicB ? bySyllabusOrder(topicA, topicB) : Number(topicA === undefined) - Number(topicB === undefined);
      return bySyllabus || stepOf(a) - stepOf(b);
    };
    const currentDay = (leader: string) => dayOfTask(taskById.get(leader)!);
    const ordered = [...leaders].sort((a, b) => compare(a, b) || currentDay(a).localeCompare(currentDay(b)));

    const target = new Map<string, IsoDate>();
    for (let start = 0; start < ordered.length; ) {
      let end = start + 1;
      while (end < ordered.length && compare(ordered[start]!, ordered[end]!) === 0) end++;
      const run = ordered.slice(start, end);
      const free = slots.slice(start, end);
      const waiting: string[] = [];
      for (const leader of run) {
        const keep = free.indexOf(currentDay(leader));
        if (keep >= 0) {
          target.set(leader, currentDay(leader));
          free.splice(keep, 1);
        } else {
          waiting.push(leader);
        }
      }
      waiting.forEach((leader, index) => target.set(leader, free[index]!));
      start = end;
    }

    let moved = 0;
    for (const leader of ordered) {
      const to = target.get(leader)!;
      if (currentDay(leader) === to) continue;
      moved++;
      for (const member of movingPart(leader)) {
        recordMove(member.id, to, { cause: 'requested', reason: 'konu sırasına dizildi' });
      }
    }
    for (const date of window) orderedDates.add(date);
    syllabusOrders.push({ from, until, moved });
  }

  // Work off an emptied day, and off a day they say they never got to at all
  // ("bugün hiç çalışamadım"): kept, and spread over the days that can take it.
  const leaving = new Set<string>();
  const pinnedOnCleared = new Set<string>();
  for (const task of tasks) {
    if (!canMove(task) || explicitMoves.has(task.id)) continue;
    if (clearedDates.has(task.dueDate) || missedTaskIds.has(task.id)) {
      const leader = leaderOf(task);
      if (isCardPinned(leader)) {
        pinnedOnCleared.add(leader);
      } else {
        leaving.add(leader);
      }
    }
  }
  for (const leader of pinnedOnCleared) {
    notes.push(`"${taskById.get(leader)?.title}" sabitlenmiş olduğu için gün boşaltmada yerinde kaldı.`);
  }
  if (leaving.size > 0) {
    const days: IsoDate[] = [];
    for (let ahead = 0; ahead <= CLEAR_WINDOW_DAYS; ahead++) {
      const date = addDays(logDate, (statedSpreadFrom ?? 0) + ahead);
      if (!offLimits(date)) days.push(date);
    }
    moveCards(leaving, days, 'gün boşaltıldı');
  }

  // --- Whole courses set aside for a stretch.
  //
  // "Bu hafta kimyayı dondur" and "yarın sadece fiziğe çalışacağım" are one
  // instruction seen from two sides: some courses' work leaves some days. It
  // goes to the days right after the stretch, where it would have come next
  // anyway. Work due inside the stretch stays — pausing a course does not
  // pause the teacher who set the deadline.
  const holds: ScheduleFacts['holds'] = [];
  for (const hold of extraction.courseHolds.slice(0, MAX_HOLDS)) {
    if (!Number.isFinite(hold.fromDaysAhead)) continue;
    const listed = new Set(hold.courseIds.filter((id) => knownCourses.has(id)));
    if (listed.size === 0) {
      droppedReferences++;
      continue;
    }
    const window = stretch(hold.fromDaysAhead, hold.untilDaysAhead);
    const from = window[0]!;
    const until = window.at(-1)!;
    const covers = (task: CandidateTask): boolean => {
      const course = courseOf(task);
      const named = course !== null && listed.has(course);
      return hold.mode === 'pause' ? named : !named;
    };
    holds.push({ mode: hold.mode, courseIds: [...listed], from, until });

    const leaders = new Set<string>();
    for (const task of tasks) {
      const day = dayOfTask(task);
      if (!canMove(task) || explicitMoves.has(task.id) || day < from || day > until || !covers(task)) continue;
      leaders.add(leaderOf(task));
    }
    for (const leader of [...leaders]) {
      const members = movingPart(leader);
      if (members.some(isTaskPinned)) {
        leaders.delete(leader);
        notes.push(`"${taskById.get(leader)?.title}" sabitlenmiş olduğu için yerinde kaldı.`);
      } else if (members.some((member) => hasDeadline(member) && member.dueDate <= until)) {
        leaders.delete(leader);
        notes.push(`"${taskById.get(leader)?.title}" teslimi bu aralıkta olduğu için yerinde kaldı.`);
      } else if (members.some(isUrgent)) {
        leaders.delete(leader);
        notes.push(`"${taskById.get(leader)?.title}" acil işaretli olduğu için yerinde kaldı.`);
      }
    }

    const after: IsoDate[] = [];
    const lastOffset = diffInDays(logDate, until);
    for (let ahead = lastOffset + 1; ahead <= lastOffset + CLEAR_WINDOW_DAYS; ahead++) {
      const date = addDays(logDate, ahead);
      if (!offLimits(date)) after.push(date);
    }
    const spread = moveCards(leaders, after, 'ders bekletme', 'balanced');
    if (spread.overflowMinutes > 0) {
      notes.push(
        `Ders bekletme sonrasında tüm işler kapasiteye sığmadı (${spread.overflowMinutes} dk taşma); en boş günlere dağıtıldı.`,
      );
    }
  }
  /** A set-aside course's work must not drift back into its stretch in the repair below. */
  const heldBack = (task: CandidateTask): boolean =>
    holds.some((hold) => {
      if (dayOfTask(task) > hold.until) return false;
      const course = courseOf(task);
      const named = course !== null && hold.courseIds.includes(course);
      return hold.mode === 'pause' ? named : !named;
    });

  // --- A day with a time limit keeps what fits, earliest in the cycle first.
  //
  // What leaves is what costs least to move — a quiz before the page it tests —
  // and never work due that very day or a day the student chose themselves.
  for (const [date, budget] of [...budgetByDate].sort(([a], [b]) => a.localeCompare(b))) {
    if (offLimits(date)) continue;
    const onDay = new Map<string, CandidateTask[]>();
    for (const task of tasks) {
      if (!canMove(task) || dayOfTask(task) !== date) continue;
      onDay.set(leaderOf(task), [...(onDay.get(leaderOf(task)) ?? []), task]);
    }
    const cards = [...onDay.entries()].map(([leader, members]) => ({
      leader,
      minutes: minutesOf(members),
      pinned: members.some(isTaskPinned),
      fixed: members.some(
        (member) =>
          explicitMoves.has(member.id) ||
          isUrgent(member) ||
          isTaskPinned(member) ||
          (hasDeadline(member) && member.dueDate <= date),
      ),
      rank: Math.min(...members.map((member) => KEEP_RANK[member.type] ?? DEFAULT_KEEP_RANK)),
    }));
    cards.sort(
      (a, b) =>
        Number(b.fixed) - Number(a.fixed) || a.rank - b.rank || a.minutes - b.minutes || a.leader.localeCompare(b.leader),
    );

    let used = 0;
    const overflow: string[] = [];
    for (const card of cards) {
      if (card.fixed || used + card.minutes <= budget) used += card.minutes;
      else overflow.push(card.leader);
    }
    if (cards.some((card) => card.fixed) && used > budget) {
      notes.push(
        cards.some((card) => card.pinned)
          ? `${relativeDay(date, logDate)} için söylediğin süre sabitlenmiş görevlere yetmiyor; sabit görevler yerinde kaldı.`
          : `${relativeDay(date, logDate)} için söylediğin süre, o gün teslimi olan işe yetmiyor.`,
      );
    }

    const later: IsoDate[] = [];
    for (let ahead = diffInDays(logDate, date) + 1; ahead <= CLEAR_WINDOW_DAYS; ahead++) {
      const day = addDays(logDate, ahead);
      if (!offLimits(day)) later.push(day);
    }
    moveCards(overflow, later, 'gün süresi sınırı');
  }

  // --- "Geciken işleri dağıt": overdue cards into the coming week, the same
  // way an emptied day's work is spread — deadlines first, room first.
  if (backlogActions.has('spread') && !backlogActions.has('close')) {
    const rawLeaders = new Set(
      tasks.filter((task) => canMove(task) && !explicitMoves.has(task.id) && dayOfTask(task) < logDate).map(leaderOf),
    );
    const leaders = new Set<string>();
    for (const leader of rawLeaders) {
      if (isCardPinned(leader)) {
        notes.push(`"${taskById.get(leader)?.title}" sabitlenmiş olduğu için geciken iş dağıtımında yerinde kaldı.`);
        continue;
      }
      leaders.add(leader);
    }
    const days: IsoDate[] = [];
    for (let ahead = 0; ahead <= DEFAULT_STRETCH_DAYS; ahead++) {
      const date = addDays(logDate, ahead);
      if (!offLimits(date)) days.push(date);
    }
    moveCards(leaders, days, 'geciken işler dağıtıldı');
    backlog.push({ action: 'spread', tasks: leaders.size });
  }

  // "Haftayı düzenle": the repair below, over a whole stretch rather than only
  // what this report touched — and loose concept/Feynman pairs that end up on
  // one day become one learning card.
  const tidies: ScheduleFacts['tidies'] = [];
  const tidyDates = new Set<IsoDate>();
  for (const tidy of extraction.weekTidies.slice(0, MAX_STRETCH_OPS)) {
    if (!Number.isFinite(tidy.fromDaysAhead)) continue;
    const window = stretch(tidy.fromDaysAhead, tidy.untilDaysAhead ?? tidy.fromDaysAhead + DEFAULT_STRETCH_DAYS);
    for (const date of window) tidyDates.add(date);
    tidies.push({ from: window[0]!, until: window.at(-1)!, paired: 0 });
  }

  // --- How much a day should carry, and the order the cycle has to keep.
  //
  // Clearing a day is a move, and a move that ignores the study cycle is how a
  // quiz ends up on the same day as the Feynman page it is meant to test. So
  // every move this check-in makes — the student's own, the clearance spread,
  // and any day they gave a size to — goes through one repair pass before it
  // is written down.
  const targetByDate = new Map<IsoDate, number>();
  for (const target of extraction.dayTargets.slice(0, MAX_DAY_TARGETS)) {
    if (!Number.isFinite(target.daysAhead) || !Number.isFinite(target.maxMainTasks)) continue;
    const date = addDays(logDate, clampAhead(target.daysAhead));
    targetByDate.set(date, Math.min(MAX_MAIN_TASKS_PER_DAY, Math.max(0, Math.round(target.maxMainTasks))));
  }

  if (
    clearedDates.size > 0 ||
    targetByDate.size > 0 ||
    moveByTaskId.size > 0 ||
    budgetByDate.size > 0 ||
    tidyDates.size > 0
  ) {
    /** What a day carries once this report's moves are made: its open work, steps counted, frames not. */
    const loadOn = (date: IsoDate): number =>
      tasks
        .filter((task) => canMove(task) && !hasListedSteps.has(task.id) && dayOfTask(task) === date)
        .reduce((sum, task) => sum + (task.estimatedMinutes ?? ASSUMED_TASK_MINUTES), 0);
    const shapeDays: ShapeDay[] = [];
    for (let ahead = 0; ahead <= CLEAR_WINDOW_DAYS; ahead++) {
      const date = addDays(logDate, ahead);
      if (offLimits(date)) continue;
      // A day whose limit is lifted holds what it holds: nothing leaves it for
      // being full, and nothing from elsewhere is piled onto it either.
      const capacityMinutes = uncapped.has(date) ? Math.max(capacityOn(date), loadOn(date)) : capacityOn(date);
      shapeDays.push({ date, capacityMinutes, maxMainTasks: targetByDate.get(date) ?? null });
    }

    // The repair stays inside what this report actually touched. A topic whose
    // order was already crooked yesterday is not this check-in's business —
    // that is what the week tidier is for, and it asks first.
    const affectedTopics = new Set<string>();
    const affectedDates = new Set<IsoDate>([
      ...clearedDates,
      ...targetByDate.keys(),
      ...budgetByDate.keys(),
      ...orderedDates,
      ...tidyDates,
    ]);
    for (const [taskId, date] of moveByTaskId) {
      affectedDates.add(date);
      const task = taskById.get(taskId);
      if (task) affectedTopics.add(task.topicId);
    }
    for (const task of tasks) {
      if (clearedDates.has(task.dueDate)) affectedTopics.add(task.topicId);
    }

    const shapeTasks: ShapeTask[] = tasks.map((task) => ({
      id: task.id,
      topicId: task.topicId,
      // A finished step is done, not a step to keep in order: a concept page
      // finished on Sunday has no say in which day its Feynman page is on. It
      // used to, and moving that Feynman page warned that the pair was split.
      step: task.status === 'pending' || task.status === 'in_progress' ? studyStepOf(task.type) : null,
      // The clearance spread has already had its say; the repair starts there.
      dueDate: dayOfTask(task),
      // A container's time is its steps' time; counting it again made a
      // one-hour learning card weigh ninety minutes.
      estimatedMinutes: hasListedSteps.has(task.id) ? 0 : (task.estimatedMinutes ?? ASSUMED_TASK_MINUTES),
      parentId: task.parentTaskId,
      hasDeadline: hasDeadline(task),
      pinned: isTaskPinned(task),
      // Work already sitting on its own deadline has nowhere left to go: later
      // is past it, and the repair never pulls work earlier.
      // A day the student named is theirs: "bunu bugüne al" used to be undone
      // here when today was full, and the task landed on Saturday instead.
      isMovable:
        canMove(task) &&
        !explicitMoves.has(task.id) &&
        !heldBack(task) &&
        !isUrgent(task) &&
        !isTaskPinned(task) &&
        !(hasDeadline(task) && dayOfTask(task) >= task.dueDate) &&
        (affectedTopics.has(task.topicId) || affectedDates.has(dayOfTask(task))),
    }));

    const shapeReasonText = (reason: ShapeMove['reason']): string => {
      switch (reason) {
        case 'capacity':
          return 'kapasite aşımı nedeniyle kaydırıldı';
        case 'day_cap':
          return 'günlük görev sınırı nedeniyle kaydırıldı';
        case 'pair':
          return 'konsept ve Feynman aynı güne alındı';
        case 'quiz_after_feynman':
          return studyStyle === 'feynman'
            ? 'öğrenme sırası: sınav Feynman sonrasına alındı'
            : 'öğrenme sırası: sorular konu çalışmasının sonrasına alındı';
        case 'advanced_after_quiz':
          return studyStyle === 'feynman'
            ? 'öğrenme sırası: ileri sorular sınav sonrasına alındı'
            : 'öğrenme sırası: zor sorular 10 sorunun sonrasına alındı';
        case 'advanced_after_study':
          return 'öğrenme sırası: zor sorular konu çalışmasının sonrasına alındı';
      }
    };

    const shaped = planWeekShape({
      today: logDate,
      days: shapeDays,
      tasks: shapeTasks,
      groupExistingPairs: tidyDates.size > 0,
      studyStyle,
    });
    for (const move of shaped.moves) {
      recordMove(move.taskId, move.to, {
        cause: 'side_effect',
        reason: shapeReasonText(move.reason),
      });
    }
    notes.push(...shaped.notes);

    // Pairs the repair left on one day, inside a stretch the student asked to
    // tidy: one sitting, so one learning card — made the same way a grouping
    // in the report makes one, and undone the same way.
    for (const pairing of shaped.pairings) {
      if (!tidyDates.has(pairing.date)) continue;
      const pair = [pairing.conceptTaskId, pairing.feynmanTaskId].map((id) => taskById.get(id));
      if (pair.some((task) => !task || groupedChildIds.has(task.id) || !isLoose(task))) continue;
      if (openContainer(pair as CandidateTask[], null) === null) continue;
      const tidy = tidies.find((entry) => entry.from <= pairing.date && pairing.date <= entry.until);
      if (tidy) tidy.paired++;
    }
  }

  // A learning card is one sitting: its container stands on the day its
  // steps are, whichever of the moves above put them there — unless the
  // container itself is pinned.
  for (const container of tasks) {
    if (container.type !== 'learning' || !hasListedSteps.has(container.id) || ungrouped.has(container.id)) continue;
    if (!canMove(container)) continue;
    const stepDays = (cardMembers.get(container.id) ?? [])
      .filter((member) => member.id !== container.id && canMove(member))
      .map(dayOfTask)
      .sort();
    const day = stepDays[0];
    if (day === undefined || day === dayOfTask(container)) continue;
    if (isTaskPinned(container) && !explicitMoves.has(container.id)) {
      notes.push(`"${container.title}" sabitlenmiş olduğu için kapsayıcı takip taşımasına alınmadı.`);
      continue;
    }
    recordMove(container.id, day, { cause: 'side_effect', reason: 'kapsayıcı adımı izledi' });
  }
  for (const title of lateTitles) notes.push(`"${title}" teslim tarihinden önce yer bulamadı; teslimden sonraya kondu.`);

  const taskMoves: TaskMoveRow[] = [...moveByTaskId].map(([task_id, due_date]) => ({ task_id, due_date }));

  // A task that moved cannot keep day-level decisions made for the days it has
  // left: a start day and a per-day split both point at a deadline that is no
  // longer there. They are dropped from the edit rather than written and then
  // overwritten, so the undo snapshot stays a true picture of what changed.
  for (const edit of taskEdits) {
    if (!moveByTaskId.has(edit.task_id)) continue;
    delete edit.fields['starts_on'];
    delete edit.fields['day_allocations'];
  }

  // "Elimde bu konudan zor sorular var" — the one fact that unlocks advanced work.
  const topicFlags: TopicFlagRow[] = [];
  const flaggedTopics = new Set<string>();
  for (const flag of extraction.advancedMaterialTopics.slice(0, MAX_TOPIC_FLAGS)) {
    if (!topicById.has(flag.topicId) || flaggedTopics.has(flag.topicId)) {
      if (!topicById.has(flag.topicId)) droppedReferences++;
      continue;
    }
    flaggedTopics.add(flag.topicId);
    topicFlags.push({ topic_id: flag.topicId, has_advanced_material: flag.hasAdvancedMaterial });
  }

  const topicReviews: TopicReviewRow[] = [];
  // What this report finishes, per topic: a loop that ends tonight starts its
  // schedule tonight, exactly as the tap that ends it would.
  const stepsDoneNow = new Map<string, StudyStep[]>();
  const credit = (topicId: string, task: LoopTaskFacts) =>
    stepsDoneNow.set(topicId, [...(stepsDoneNow.get(topicId) ?? []), ...loopStepsOf(task)]);
  for (const update of taskUpdates) {
    const task = taskById.get(update.task_id);
    if (task && update.new_status === 'completed') credit(task.topicId, task);
  }
  for (const work of extraWork) credit(work.topic_id, { type: work.type });

  for (const [topicId, quality] of worstQualityByTopic) {
    const topic = topicById.get(topicId);
    if (!topic) continue; // task's topic outside the candidate window: skip SRS, keep task update
    const seenOn = reviewDateByTopic.get(topicId) ?? logDate;
    const finishedBefore = isLoopFinished(topic.loopSteps, studyStyle, topic.loopStyle);
    // Still in its loop: what the report says is learning, and the schedule
    // waits for the loop to end — the same rule as a tap in the app.
    const stepsNow = [...topic.loopSteps, ...(stepsDoneNow.get(topicId) ?? [])];
    if (!finishedBefore && !isLoopFinished(stepsNow, studyStyle)) continue;
    // The loop ends in this report: the schedule starts. Otherwise the same
    // rules as a tap: a session already counted today — say, ticked off this
    // afternoon — is not counted again tonight.
    const decision: ReviewDecision = finishedBefore
      ? scheduleReview(topic.srs, quality, {
          reviewedOn: seenOn,
          dueOn: topic.nextReviewOn ?? null,
          lastReviewedOn: topic.lastReviewedOn ?? null,
        })
      : startAfterLoop(topic.srs, quality, seenOn, studyStyle);
    if (!decision.counted) continue;
    const detail = reviewDetailByTopic.get(topicId) ?? NO_DETAIL;
    // Never schedule a review in the past: a three-day-old session with a
    // one-day interval is due now, not yesterday.
    topicReviews.push({
      topic_id: topicId,
      ease_factor: decision.state.easeFactor,
      interval_days: decision.state.intervalDays,
      repetitions: decision.state.repetitions,
      next_review_on: decision.nextReviewOn < logDate ? logDate : decision.nextReviewOn,
      quality,
      reviewed_on: seenOn,
      confidence: detail.confidence,
      correct_count: detail.correctCount,
      attempted_count: detail.attemptedCount,
      early: decision.early,
      task_id: detail.taskId,
    });
  }

  let spread = 0;
  const dueByDraftId = new Map<string, IsoDate>();
  if (drafts.length > MAX_NEW_TASKS) {
    const capMsg = `Bir çağrıda en fazla ${MAX_NEW_TASKS} yeni görev oluşturulabilir; ${drafts.length - MAX_NEW_TASKS} taslak sınır nedeniyle eklenmedi.`;
    notes.push(capMsg);
    const droppedDraftIds = new Set(
      drafts
        .slice(MAX_NEW_TASKS)
        .map((d) => d.id)
        .filter((id): id is string => typeof id === 'string'),
    );
    for (const [k, outcome] of Object.entries(studyStepOutcomes)) {
      if (outcome.taskId && droppedDraftIds.has(outcome.taskId)) {
        studyStepOutcomes[Number(k)] = { status: 'rejected', reason: capMsg };
      }
    }
    for (const [k, outcome] of Object.entries(plannedWorkOutcomes)) {
      if (outcome.taskId && droppedDraftIds.has(outcome.taskId)) {
        plannedWorkOutcomes[Number(k)] = { status: 'rejected', reason: capMsg };
      }
    }
  }
  const newTasks: NewTaskRow[] = [
    ...drafts.slice(0, MAX_NEW_TASKS).map(({ fixed_due_date, follows_parent, id, parent_task_id, ...draft }) => {
      const taskId = id ?? crypto.randomUUID();
      const due =
        (follows_parent ? dueByDraftId.get(follows_parent) : undefined) ??
        fixed_due_date ??
        addDays(logDate, 1 + Math.floor(spread++ / MAX_NEW_TASKS_PER_DAY));
      dueByDraftId.set(taskId, due);
      return { ...draft, id: taskId, parent_task_id: parent_task_id ?? null, due_date: due };
    }),
    // A sprint has its own days and its own cap: it is not rescheduled work.
    ...cramRows,
    // Mixed sets asked for by name: on the day asked, container before its steps.
    ...askedSetRows,
    // A group's container stands where its steps end up — after every move
    // above, not where they were when the report began. It was computed from
    // the old days once, and a card was left on Monday with its steps on
    // Tuesday.
    ...containerDrafts.map(({ steps, ...draft }): NewTaskRow => {
      const days = steps
        .map((id) => taskById.get(id))
        .filter((task): task is CandidateTask => task !== undefined)
        .map(dayOfTask)
        .sort();
      return { ...draft, parent_task_id: null, due_date: days.at(-1) ?? logDate };
    }),
  ];

  // --- Standing rule `noNewTopicBeforeExam` (2.8): warn whenever a moved or
  // newly added non-extra study task for an untouched topic lands on the day
  // before an exam of its course.
  if (noNewTopicBeforeExam) {
    const activeExams = [...examById.values()].filter(
      (exam) => !deletedExamIds.has(exam.id) && exam.kind !== 'lab',
    );
    const eveByCourseAndDate = new Map<string, CandidateExam>();
    for (const exam of activeExams) {
      const eve = addDays(exam.examDate, -1);
      eveByCourseAndDate.set(`${exam.courseId}|${eve}`, exam);
    }
    const isUntouchedTopic = (topic: CandidateTopic): boolean => {
      if (topic.isGeneral) return false;
      const done = commandState?.loops[topic.id]?.done ?? topic.loopSteps;
      return done.length === 0;
    };
    const warnedEve = new Set<string>();
    const checkEve = (topicId: string, date: IsoDate, type: TaskType, isExtra: boolean | undefined): void => {
      if (isExtra || type === 'spaced_review' || type === 'mock_exam') return;
      const topic = topicById.get(topicId);
      if (!topic || !isUntouchedTopic(topic)) return;
      const exam = eveByCourseAndDate.get(`${topic.courseId}|${date}`);
      if (!exam) return;
      const key = `${exam.id}|${topic.id}`;
      if (warnedEve.has(key)) return;
      warnedEve.add(key);
      notes.push(
        `Sınav arifesi uyarısı (noNewTopicBeforeExam): "${topic.title}" henüz başlanmamış bir konu ve ${exam.title} sınavından bir gün öncesine (${date}) yerleştirildi.`,
      );
    };
    for (const [taskId, toDate] of moveByTaskId) {
      const task = taskById.get(taskId);
      if (task) checkEve(task.topicId, toDate, task.type, task.isExtra);
    }
    for (const row of newTasks) {
      checkEve(row.topic_id, row.due_date, row.type, row.is_extra);
    }
  }

  const attachmentFilings = fileAttachments({
    attachments,
    extraction,
    newTasks,
    filesOfNewWork,
    taskById,
    topicById,
    reportedTaskIds: [...named].filter((id) => handledTaskIds.has(id)).map((id) => {
      const task = taskById.get(id);
      return task ? leaderOf(task) : id;
    }),
    touchedTopicIds: [
      ...taskUpdates.flatMap((update) => {
        const task = taskById.get(update.task_id);
        return task && named.has(task.id) ? [task.topicId] : [];
      }),
      ...extraction.topicStruggles.map((struggle) => struggle.topicId),
      ...extraWork.map((work) => work.topic_id),
    ].filter((id) => topicById.has(id)),
    notes,
    countDropped: () => droppedReferences++,
  });

  // A day MAS deep work narrowed while this report spread work over the
  // days: said plainly, so a thin day does not read as the planner's whim.
  // A day the student emptied needs no explaining; the nearest few are enough.
  const narrowedDays = [...narrowedBySide]
    .filter(([date]) => !clearedDates.has(date) && !offLimits(date))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, MAX_SIDE_NOTES);
  for (const [date, minutes] of narrowedDays) notes.push(sideWorkNote(date, minutes));

  // --- Questions: which one, and for an agenda which day. The answer is not
  // written here — it has to read the plan as it stands once all of the above
  // has been applied.
  const questions: PlanQuestion[] = [];
  for (const request of extraction.infoRequests.slice(0, MAX_QUESTIONS)) {
    // "Neler var?" asked in an evening report is about the next day.
    const offset = request.daysAhead !== null && Number.isFinite(request.daysAhead) ? request.daysAhead : 1;
    const date = request.kind === 'day_agenda' ? addDays(logDate, clampAhead(offset)) : null;
    if (questions.some((question) => question.kind === request.kind && question.date === date)) continue;
    questions.push({ kind: request.kind, date });
  }

  // A day asked to carry more than it can: done as asked, but said so. The
  // day's load is net of this same call — work removed from it or moved off it
  // no longer counts, work moved onto it does (bug report H7).
  const netChange = new Map<IsoDate, number>(minutesAdded);
  const shift = (date: IsoDate, minutes: number) => netChange.set(date, (netChange.get(date) ?? 0) + minutes);
  const containers = containerTaskIds(tasks);
  const openMinutes = (taskId: string): { day: IsoDate; minutes: number } | null => {
    const task = taskById.get(taskId);
    if (!task || containers.has(task.id) || !MOVABLE_STATUSES.has(task.status)) return null;
    return { day: task.dueDate, minutes: task.estimatedMinutes ?? 0 };
  };
  const removedSteps = [...removalCascade(taskRemovals, tasks).values()].flat();
  for (const taskId of [...taskRemovals.map((removal) => removal.task_id), ...removedSteps]) {
    const work = openMinutes(taskId);
    if (work) shift(work.day, -work.minutes);
  }
  for (const move of taskMoves) {
    const work = openMinutes(move.task_id);
    if (!work || work.day === move.due_date) continue;
    shift(work.day, -work.minutes);
    shift(move.due_date, work.minutes);
  }
  for (const [date, extra] of [...minutesAdded].sort(([a], [b]) => a.localeCompare(b))) {
    const known = commandState?.days.find((d) => d.date === date);
    if (!known || uncapped.has(date) || extra <= 0) continue;
    const total = known.plannedMinutes + (netChange.get(date) ?? 0);
    const budget = dateBudgetChanges.find((change) => change.date === date)?.minutes ?? known.budgetMinutes;
    if (total > budget) {
      notes.push(`${relativeDay(date, logDate)} için planlı iş ${total} dk oldu; o günün bütçesi ${budget} dk.`);
    }
  }

  const bulkIds = new Set(bulkCompleted.map((outcome) => outcome.taskId));
  return {
    summary: clamp(extraction.summary, 500) ?? 'Check-in processed.',
    coveredDates: [...coveredDates].sort(),
    taskUpdates,
    completionDays,
    topicReviews,
    topicFlags,
    topicMistakes: [...mistakesByTopic.values()].flat(),
    struggles,
    newTasks,
    taskRemovals,
    taskEdits,
    taskGroups,
    taskNotes,
    timeLogs,
    examChanges,
    mistakeResolutions,
    taskMoves,
    blockWeekdays: [...newlyClosedWeekdays].sort((a, b) => a - b),
    reopenWeekdays: [...reopenedWeekdays].sort((a, b) => a - b),
    clearedDates: [...clearedDates].sort(),
    extraWork,
    taskUngroups,
    examScopes,
    examResults,
    priorities,
    pins,
    moveMeta,
    studyStepOutcomes,
    plannedWorkOutcomes,
    mixedSetOutcomes,
    customWorkOutcomes,
    taskEditOutcomes,
    examChangeOutcomes,
    examLinks,
    attachmentFilings,
    reminders,
    schedule: {
      missedDates: [...missedDates].sort(),
      dayBudgets: [...budgetByDate]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, minutes]) => ({ date, minutes })),
      holds,
      bulkCompletedTaskIds: taskUpdates
        .filter((update) => bulkIds.has(update.task_id) && update.new_status === 'completed')
        .map((update) => update.task_id),
      examPlans,
      swaps,
      syllabusOrders,
      tidies,
      backlog,
    },
    questions,
    stepReasons,
    capacityWaiver,
    dateBudgetChanges,
    unwaivedDates: unwaivedDates.sort(),
    notes: [...new Set(notes)],
    unmatchedMentions: extraction.unmatchedMentions
      .slice(0, MAX_MENTIONS)
      .map((m) => clamp(m, 200))
      .filter((m): m is string => m !== null),
    droppedReferences,
  };
}

/** One file may be kept in a few places — never more, each copy is the student's storage. */
const MAX_PLACES_PER_FILE = 3;

/**
 * Where each attached file is kept, so the student never attaches it twice.
 *
 * In order: the new task read out of it (or that the report says it belongs
 * to), then the task or topic the model placed it on. A file the model left
 * unplaced goes to the only thing it can be about — the one task this report
 * created from the files or the report, else the one task the report talked
 * about, else the one topic it touched. Anything less certain is not guessed:
 * the student is told instead.
 *
 * One copy per topic: a task's screen lists its topic's material too, so a
 * second copy on the same topic would only be the same file twice.
 */
function fileAttachments(input: {
  attachments: readonly CandidateAttachment[];
  extraction: CheckinExtraction;
  newTasks: readonly NewTaskRow[];
  filesOfNewWork: ReadonlyMap<string, readonly string[]>;
  taskById: ReadonlyMap<string, CandidateTask>;
  topicById: ReadonlyMap<string, CandidateTopic>;
  /** Cards the report gave an outcome for, by name (not "hepsini bitirdim"). */
  reportedTaskIds: readonly string[];
  touchedTopicIds: readonly string[];
  notes: string[];
  countDropped: () => void;
}): AttachmentFilingRow[] {
  const { attachments, extraction, newTasks, filesOfNewWork, taskById, topicById, notes } = input;
  if (attachments.length === 0) return [];
  const known = new Set(attachments.map((file) => file.id));
  const created = new Map(newTasks.map((task) => [task.id, task]));
  const targets = new Map<string, AttachmentFilingRow[]>();
  const place = (row: AttachmentFilingRow): void => {
    const current = targets.get(row.attachment_id) ?? [];
    if (current.length >= MAX_PLACES_PER_FILE) return;
    if (current.some((existing) => existing.topic_id === row.topic_id)) return;
    targets.set(row.attachment_id, [...current, row]);
  };

  // A task read out of a file, or new work the report says the file is for.
  for (const [taskId, fileIds] of filesOfNewWork) {
    const task = created.get(taskId);
    if (!task) continue; // over the cap for new work: not created, nothing to keep it on
    for (const fileId of fileIds) {
      if (!known.has(fileId)) {
        input.countDropped();
        continue;
      }
      place({ attachment_id: fileId, task_id: task.id, topic_id: task.topic_id, via: 'new_task' });
    }
  }

  // What the model said about the rest: an existing task, or a topic.
  for (const placement of (extraction.attachmentPlacements ?? []).slice(0, attachments.length * MAX_PLACES_PER_FILE)) {
    if (!known.has(placement.fileId)) {
      input.countDropped();
      continue;
    }
    const task = placement.taskId === null ? undefined : taskById.get(placement.taskId);
    if (task) {
      place({ attachment_id: placement.fileId, task_id: task.id, topic_id: task.topicId, via: 'placed' });
      continue;
    }
    const topic = placement.topicId === null ? undefined : topicById.get(placement.topicId);
    if (topic) {
      place({ attachment_id: placement.fileId, task_id: null, topic_id: topic.id, via: 'placed' });
      continue;
    }
    if (placement.taskId !== null || placement.topicId !== null) input.countDropped();
  }

  // Unplaced: only where there is exactly one thing it can be about.
  const workFromReport = newTasks.filter((task) => task.parent_task_id === null && filesOfNewWork.has(task.id));
  const reported = [...new Set(input.reportedTaskIds)].filter((id) => taskById.has(id));
  const touched = [...new Set(input.touchedTopicIds)];
  const onlyNew = workFromReport.length === 1 ? workFromReport[0] : undefined;
  const onlyReported = onlyNew === undefined && reported.length === 1 ? taskById.get(reported[0]!) : undefined;
  const onlyTopic =
    onlyNew === undefined && onlyReported === undefined && workFromReport.length === 0 && reported.length <= 1 && touched.length === 1
      ? touched[0]
      : undefined;
  for (const file of attachments) {
    if (targets.has(file.id)) continue;
    if (onlyNew) {
      place({ attachment_id: file.id, task_id: onlyNew.id, topic_id: onlyNew.topic_id, via: 'inferred' });
    } else if (onlyReported) {
      place({ attachment_id: file.id, task_id: onlyReported.id, topic_id: onlyReported.topicId, via: 'inferred' });
    } else if (onlyTopic !== undefined) {
      place({ attachment_id: file.id, task_id: null, topic_id: onlyTopic, via: 'inferred' });
    } else {
      notes.push(
        `"${file.filename}" dosyasının hangi göreve ait olduğunu anlayamadım; değerlendirmede görevi ya da konuyu ` +
          'adıyla söylersen oraya eklerim, ya da görev ekranındaki Ekler\'den ekleyebilirsin.',
      );
    }
  }

  return attachments.flatMap((file) => targets.get(file.id) ?? []);
}
