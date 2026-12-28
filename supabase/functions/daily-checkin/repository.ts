import { z } from 'zod';
import { type DebriefCause, DebriefCauseSchema, DEBRIEF_CAUSE_LABEL } from '../_shared/contracts/session-coach.contract.ts';
import {
  type CheckinExtraction,
  CheckinExtractionSchema,
  type CheckinPreview,
  CheckinPreviewSchema,
  type DailyCheckinResponse,
} from '../_shared/contracts/daily-checkin.contract.ts';
import type { IsoDate, StudyStep } from '../_shared/contracts/enums.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import {
  academicBudget,
  type CapacitySource,
  DEFAULT_DAILY_CAPACITY,
  localDateIn,
  LOOKBACK_WEEKS,
  parseCapacityOverrides,
  planningBudget,
  resolveCapacity,
  sideWorkReservations,
} from '../_shared/domain/capacity.ts';
import {
  isScheduleBlockInRange,
  isTeachingSession,
  parseScheduleKind,
  type ScheduleBlock,
  scheduleBusyMinutesOnDate,
  type ScheduleException,
  shortTime,
} from '../_shared/domain/schedule.ts';
import { readSideLoad, type SideTask } from '../_shared/mas-load.ts';
import { addDays, DEFAULT_TIMEZONE, isoWeekday } from '../_shared/domain/dates.ts';
import { plannedMinutesByDay } from '../_shared/domain/day-work.ts';
import {
  DAY_CAPACITY_SELECT,
  type DayCapacityRow,
  dateBudgets as resolveDateBudgets,
  toDayCapacityChanges,
  waivedDays,
} from '../_shared/domain/day-budgets.ts';
import { CRAM_WINDOW_DAYS } from '../_shared/domain/cram-plan.ts';
import { type AppModuleId, isModuleOpen } from '../_shared/domain/modules.ts';
import { readPreferences } from '../_shared/preferences.ts';
import { effectiveLoopSteps, loopStepState, loopStepsOf, REVIEW_TASK_TYPE } from '../_shared/domain/study-loop.ts';
import type { StudyStyle } from '../_shared/domain/study-style.ts';
import type { ExamFormat, ExamPointTableEntry } from '../_shared/contracts/daily-checkin.contract.ts';
import { isTaughtBy, resolveTermStarts, teachingWeekOf } from '../_shared/domain/term.ts';
import { HttpError } from '../_shared/errors.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../_shared/files/quota.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { selectCandidateTasks } from './candidates.ts';
import type {
  AttachmentFilingRow,
  CandidateCourse,
  CandidateExam,
  CandidateMistake,
  CandidateSessionNote,
  CandidateTask,
  CandidateTopic,
  CapacityWaiver,
  CheckinPlan,
  CommandDay,
  CommandState,
  CramContext,
  TopicLoopState,
} from './planner.ts';
import { COMMAND_DAYS, COMMAND_MAX_DAYS } from './planner.ts';
import { isOwnStoragePath } from '../_shared/storage-path.ts';

/** A crashed invocation leaves a log in `processing`; after this it may be re-claimed. */
const STALE_PROCESSING_MS = 5 * 60_000;
const TASK_LOOKBACK_DAYS = 14;
/**
 * Far enough ahead to cover the week the student is talking about. "Bu haftaki
 * İngilizce görevlerini sil" is impossible to obey if Friday's tasks were
 * never shown to the model.
 */
const TASK_LOOKAHEAD_DAYS = 14;
/** What the prompt carries; `selectCandidateTasks` decides which ones. */
const MAX_TASKS = 100;
/** What is read to choose from — the whole window, for any real student. */
const MAX_TASK_ROWS = 400;
const MAX_TOPICS = 300;
const MAX_COURSES = 40;
const MAX_EXAMS = 30;
const MAX_OPEN_MISTAKES = 40;
/** Yarış Mühendisi notes of one day: a long day is a handful. */
const MAX_SESSION_NOTES = 20;
/** How far ahead an earlier report's lifted limit is looked for: the window every day-moving field works in. */
const UNCAPPED_LOOKAHEAD_DAYS = 14;
/** The MAS tasks a report is shown: the coming week. */
const SIDE_TASK_DAYS = 7;
/** How far ahead MAS deep work is taken off the study budget: as far as a check-in moves work. */
const SIDE_RESERVATION_DAYS = 30;
/** PostgREST returns at most this many rows per request. */
const PAGE_SIZE = 1000;
const MAX_LOOP_TASK_PAGES = 20;
/** Far enough back to know whether a topic was already counted on a reported day. */
const REVIEW_HISTORY_DAYS = 30;
/**
 * Results come back weeks after the exam ("geçen ayki vizeden 65 aldım"), so a
 * month of past exams stays on the list for a result to land on.
 */
const EXAM_LOOKBACK_DAYS = 30;
/** "Az önceki raporu geri al" means a recent one; last week's is the history screen's job. */
const UNDO_WINDOW_MS = 48 * 60 * 60_000;
/** Failures older than this say nothing about readiness — the exam screen's rule. */
const RECENT_FAILURE_DAYS = 30;

const TASK_COLUMNS =
  'id, topic_id, title, type, status, due_date, target_count, completed_count, estimated_minutes, instructions, source, parent_task_id, origin_exam_id, is_priority, pinned, is_extra, score_passed';
const MAX_ATTACHMENTS = 5;
/** How long a list waits for the student's yes: "yarın" in it means a day near the report. */
const PREVIEW_LIFE_MS = 2 * 24 * 60 * 60_000;
const ATTACHMENT_BUCKET = 'checkin-attachments';
/** Where a check-in file is kept for its task or topic: the bucket the app's own attachments live in. */
const KEPT_BUCKET = 'attachments';
/** The student's attachment space, as the bucket's upload policy counts it. */
const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** topic_loop_steps() rows as each topic's finished steps. */
export const loopStepsByTopic = (
  rows: readonly { topic_id: string; concept_done: boolean; feynman_done: boolean; quiz_done: boolean }[] | null,
): Map<string, StudyStep[]> =>
  new Map(
    (rows ?? []).map((row): [string, StudyStep[]] => [
      row.topic_id,
      [
        ...(row.concept_done ? (['concept_note'] as const) : []),
        ...(row.feynman_done ? (['feynman'] as const) : []),
        ...(row.quiz_done ? (['quiz'] as const) : []),
      ],
    ]),
  );

/** "Hafta_3-slaytlar.pdf" → "Hafta 3-slaytlar": the name the app gives a file it is handed. */
export function titleFromFilename(filename: string): string {
  const base = filename.split('/').pop() ?? '';
  const withoutExtension = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
  return withoutExtension.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200).trim() || 'Dosya';
}

type TaskRow = {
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
};

const toCandidate = (t: TaskRow): CandidateTask => ({
  id: t.id,
  topicId: t.topic_id,
  title: t.title,
  type: t.type,
  status: t.status,
  dueDate: t.due_date,
  targetCount: t.target_count,
  completedCount: t.completed_count,
  estimatedMinutes: t.estimated_minutes,
  instructions: t.instructions,
  source: t.source,
  parentTaskId: t.parent_task_id,
  originExamId: t.origin_exam_id,
  isPriority: t.is_priority,
  pinned: Boolean(t.pinned),
  isExtra: Boolean(t.is_extra),
  scorePassed: t.score_passed ?? null,
});

/** The earlier check-in a report took back. */
export interface UndoneReport {
  id: string;
  logDate: IsoDate;
}

const ApplyResultSchema = z.object({
  created_task_ids: z.array(z.uuid()),
  removed_task_ids: z.array(z.uuid()).default([]),
  moved_task_ids: z.array(z.uuid()).default([]),
});

export interface ApplyResult {
  createdTaskIds: string[];
  removedTaskIds: string[];
  movedTaskIds: string[];
  mistakesRecorded: number;
}

/** What the student's week can actually hold, and which days it cannot. */
export interface CapacityContext {
  capacityByWeekday: Record<number, number>;
  capacitySources?: Record<number, CapacitySource>;
  blockedWeekdays: number[];
  /** Days an earlier report let go over capacity ("kapasiteyi aşabilirsin"), still standing. */
  uncappedDates: IsoDate[];
  /** MAS deep work and timed routines on the coming days (read-only): deducted from study budget. */
  sideReservedByDate: Record<IsoDate, number>;
  /** Days with a budget of their own ("17–20 Aralık 60 dk"), standing: it replaces the weekday's number (H6). */
  dateBudgets?: Record<IsoDate, number>;
  /** Standing plan directive: warn when placing a new topic on the eve of its course's exam (2.8). */
  noNewTopicBeforeExam?: boolean;
  /** The student's IANA time zone (profiles.timezone): finished work counts on its local day. */
  timeZone?: string;
}

export interface ClaimedLog {
  id: string;
  logDate: IsoDate;
  rawText: string;
}

export interface CheckinAttachment {
  id: string;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface CheckinContext {
  tasks: CandidateTask[];
  topics: CandidateTopic[];
  /** Only so the report can move an exam or announce one. */
  courses: CandidateCourse[];
  exams: CandidateExam[];
  /** Book entries still open, so a report can close one. */
  openMistakes: CandidateMistake[];
  /** What the student wrote when the clock stopped that day (Yarış Mühendisi). */
  sessionNotes: CandidateSessionNote[];
  /** MAS tasks of the coming week, read-only context (G… in the prompt). */
  sideTasks: SideTask[];
  /** The parts of the app the student turned off: the planner makes no work for them. */
  hiddenModules: readonly AppModuleId[];
  /** How the student studies a topic: the planner makes and names loop work by it. */
  studyStyle: StudyStyle;
}

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

export class CheckinRepository {
  constructor(
    /** Service role: writes processing state. Always filtered by userId. */
    private readonly service: TypedClient,
    /** Caller's JWT: RLS-scoped reads. */
    private readonly user: TypedClient,
    private readonly userId: string,
  ) {}

  /**
   * Atomically moves the log to `processing` (a conditional UPDATE, so two
   * concurrent invocations cannot both win). Failed and stale logs are retryable.
   */
  async claim(dailyLogId: string): Promise<ClaimedLog> {
    const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();

    const { data, error } = await this.service
      .from('daily_logs')
      .update({ status: 'processing', error_message: null })
      .eq('id', dailyLogId)
      .eq('user_id', this.userId)
      .or(`status.in.(pending,failed),and(status.eq.processing,updated_at.lt.${staleBefore})`)
      .select('id, log_date, raw_text')
      .maybeSingle();

    if (error) throw dbError('claim', error);
    if (data) return { id: data.id, logDate: data.log_date, rawText: data.raw_text };

    const { data: existing, error: lookupError } = await this.user
      .from('daily_logs')
      .select('status')
      .eq('id', dailyLogId)
      .maybeSingle();
    if (lookupError) throw dbError('claim lookup', lookupError);
    if (!existing) throw new HttpError('not_found', 'Check-in not found.');
    throw new HttpError(
      'conflict',
      existing.status === 'succeeded' ? 'This check-in was already processed.' : 'This check-in is already being processed.',
    );
  }

  /**
   * `report` decides which tasks are shown when the window holds more than the
   * prompt can. `keepTopicIds` are topics the work names by id (a school
   * homework read off Moodle): they stay even outside the study loop.
   */
  async loadContext(logDate: IsoDate, report: string, options: { keepTopicIds?: Iterable<string> } = {}): Promise<CheckinContext> {
    const notesRead = this.loadSessionNotes(logDate);
    // MAS, read-only: the week's side work, so a full day is understood. Never fatal.
    const sideRead = readSideLoad(this.user, this.userId, {
      historyFrom: logDate,
      from: logDate,
      to: addDays(logDate, SIDE_TASK_DAYS - 1),
      timeZone: 'UTC',
    });
    const [tasksResult, topicsResult, coursesResult, examsResult, mistakesResult, reviewsResult, loopResult, preferences] =
      await Promise.all([
      this.user
        .from('tasks')
        .select(TASK_COLUMNS)
        // Closed tasks stay in scope so a later report can correct them.
        .in('status', ['pending', 'in_progress', 'completed', 'failed'])
        .gte('due_date', addDays(logDate, -TASK_LOOKBACK_DAYS))
        .lte('due_date', addDays(logDate, TASK_LOOKAHEAD_DAYS))
        .order('due_date', { ascending: true })
        .limit(MAX_TASK_ROWS),
      this.user
        .from('topics')
        .select(
          'id, course_id, title, week_number, position, ease_factor, interval_days, repetitions, next_review_on, last_reviewed_at, in_study_cycle, is_general, not_covered, chapter, loop_preserved_steps, loop_skipped_steps, loop_style, review_suppressed_until, course:courses!topics_course_fk(name, archived_at)',
        )
        .order('course_id')
        .order('week_number', { ascending: true, nullsFirst: false })
        .order('position', { ascending: true })
        .limit(MAX_TOPICS),
      this.user.from('courses').select('id, name').is('archived_at', null).order('name').limit(MAX_COURSES),
      this.user
        .from('exams')
        .select('id, course_id, kind, title, exam_date, start_time, weight_percent, duration_minutes, location, format, point_table')
        // A month back: late enough for a result, recent enough to stay short.
        .gte('exam_date', addDays(logDate, -EXAM_LOOKBACK_DAYS))
        .order('exam_date', { ascending: true })
        .limit(MAX_EXAMS),
      this.user
        .from('topic_mistakes')
        .select('id, topic_id, body')
        .is('resolved_at', null)
        .order('created_at', { ascending: false })
        .limit(MAX_OPEN_MISTAKES),
      this.user
        .from('topic_review_events')
        .select('topic_id, reviewed_on')
        .gte('reviewed_on', addDays(logDate, -REVIEW_HISTORY_DAYS))
        .order('reviewed_on', { ascending: false })
        .limit(1000),
      // Whether each topic is still in its loop: a report about one in its
      // loop is learning, not a review.
      this.user.rpc('topic_loop_steps'),
      readPreferences(this.user, this.userId),
    ]);

    if (tasksResult.error) throw dbError('load tasks', tasksResult.error);
    if (topicsResult.error) throw dbError('load topics', topicsResult.error);
    if (coursesResult.error) throw dbError('load courses', coursesResult.error);
    if (examsResult.error) throw dbError('load exams', examsResult.error);
    if (mistakesResult.error) throw dbError('load open mistakes', mistakesResult.error);
    if (reviewsResult.error) throw dbError('load review history', reviewsResult.error);
    if (loopResult.error) throw dbError('load loop steps', loopResult.error);
    const loopSteps = loopStepsByTopic(loopResult.data);

    // The last day each topic was counted, by a tap or an earlier report. Rows
    // come newest first, so the first one seen per topic is the one that counts.
    const lastReviewedOn = new Map<string, IsoDate>();
    for (const row of reviewsResult.data) {
      if (!lastReviewedOn.has(row.topic_id)) lastReviewedOn.set(row.topic_id, row.reviewed_on);
    }

    const activeCourseIds = new Set(coursesResult.data.map((c) => c.id));
    const activeTopicIds = new Set(
      topicsResult.data.filter((t) => activeCourseIds.has(t.course_id)).map((t) => t.id),
    );
    const activeTasks = tasksResult.data.filter((t) => activeTopicIds.has(t.topic_id)).map(toCandidate);
    const tasks = selectCandidateTasks({ rows: activeTasks, logDate, report, limit: MAX_TASKS });

    // A topic outside the study loop ("Dersin tanıtımı") or hidden general topic
    // ("Genel") is not offered to the model unless a task in scope or explicit
    // keepTopicIds points at it. Archived courses are excluded completely.
    const keep = new Set([...tasks.map((task) => task.topicId), ...(options.keepTopicIds ?? [])]);
    const topics = topicsResult.data.filter(
      (t) => activeCourseIds.has(t.course_id) && ((!t.is_general && t.in_study_cycle) || keep.has(t.id)),
    );

    // With Defter off its entries are neither shown to a reader nor closed by a report.
    const bookOpen = isModuleOpen(preferences.hiddenModules, 'notebook');
    return {
      tasks,
      topics: topics.map((t) => ({
        id: t.id,
        courseId: t.course_id,
        title: t.title,
        courseName: t.course.name,
        weekNumber: t.week_number,
        position: t.position,
        srs: { easeFactor: Number(t.ease_factor), intervalDays: t.interval_days, repetitions: t.repetitions },
        nextReviewOn: t.next_review_on,
        // Reviews from before the history existed only left a timestamp (UTC,
        // as the database reads it too).
        lastReviewedOn: lastReviewedOn.get(t.id) ?? t.last_reviewed_at?.slice(0, 10) ?? null,
        loopSteps: [...effectiveLoopSteps(loopSteps.get(t.id) ?? [], t.loop_preserved_steps)],
        loopStyle: t.loop_style,
        isGeneral: t.is_general,
        notCovered: t.not_covered,
        chapter: t.chapter,
        loopPreservedSteps: t.loop_preserved_steps,
        loopSkippedSteps: t.loop_skipped_steps,
        reviewSuppressedUntil: t.review_suppressed_until,
      })),
      courses: coursesResult.data.map((c) => ({ id: c.id, name: c.name })),
      exams: examsResult.data
        .filter((e) => activeCourseIds.has(e.course_id))
        .map((e) => ({
          id: e.id,
          courseId: e.course_id,
          kind: e.kind,
          title: e.title,
          examDate: e.exam_date,
          startTime: e.start_time,
          weightPercent: e.weight_percent === null ? null : Number(e.weight_percent),
          durationMinutes: e.duration_minutes,
          location: e.location,
          format: (e.format as ExamFormat | null) ?? null,
          pointTable: (e.point_table as ExamPointTableEntry[] | null) ?? null,
        })),
      openMistakes: mistakesResult.data
        .filter((m) => bookOpen && activeTopicIds.has(m.topic_id))
        .map((m) => ({ id: m.id, topicId: m.topic_id, body: m.body })),
      sessionNotes: await notesRead,
      sideTasks: (await sideRead).tasks,
      hiddenModules: preferences.hiddenModules,
      studyStyle: preferences.studyStyle,
    };
  }

  /**
   * The Yarış Mühendisi notes of the report date, oldest first. Never fatal:
   * a check-in is not refused because a note could not be read (or because
   * the database is from before them).
   */
  private async loadSessionNotes(logDate: IsoDate): Promise<CandidateSessionNote[]> {
    const { data, error } = await this.user
      .from('session_debriefs')
      .select('task_id, topic_id, body, cause, estimate_minutes, actual_minutes, task:tasks!session_debriefs_task_fk(title)')
      .eq('local_date', logDate)
      .order('created_at', { ascending: true })
      .limit(MAX_SESSION_NOTES);
    if (error) {
      console.warn(JSON.stringify({ event: 'session_notes_unavailable', code: error.code, message: error.message }));
      return [];
    }
    return data.map((row) => ({
      taskId: row.task_id,
      taskTitle: row.task?.title ?? null,
      topicId: row.topic_id,
      body: row.body,
      cause: DebriefCauseSchema.safeParse(row.cause).success ? DEBRIEF_CAUSE_LABEL[row.cause as DebriefCause] : null,
      estimate: row.estimate_minutes,
      actual: row.actual_minutes,
    }));
  }

  /**
   * How much this student gets done on each weekday.
   *
   * Only needed when a day has to be emptied, but it is the same calculation
   * the weekly planner runs — a day cleared by the check-in and a day filled by
   * the planner must not disagree about what the student can manage.
   */
  async loadCapacity(logDate: IsoDate): Promise<CapacityContext> {
    const historyStart = addDays(logDate, -LOOKBACK_WEEKS * 7);
    const [finishedResult, sessionsResult, timerResult, looseTimerResult, profileResult, waiversResult, directivesResult, dayChangesResult] =
      await Promise.all([
      this.user
        .from('tasks')
        .select('id, parent_task_id, completed_at, estimated_minutes')
        .eq('status', 'completed')
        // A day of slack on either side: the cut is made on the local calendar below.
        .gte('completed_at', `${addDays(historyStart, -1)}T00:00:00Z`)
        .lt('completed_at', `${addDays(logDate, 1)}T00:00:00Z`)
        .limit(2000),
      this.user
        .from('task_sessions')
        .select('task_id, started_at, minutes')
        .gte('started_at', `${addDays(historyStart, -1)}T00:00:00Z`)
        .not('minutes', 'is', null)
        .limit(2000),
      // Focus Timer stretches filed under a task count as measured work on it.
      this.user
        .from('focus_sessions')
        .select('task_id, started_at, minutes')
        .gte('started_at', `${addDays(historyStart, -1)}T00:00:00Z`)
        .not('task_id', 'is', null)
        .limit(2000),
      // Focus Timer stretches under a course or topic (no task) count as loose study; no-course time does not.
      this.user
        .from('focus_sessions')
        .select('started_at, minutes')
        .gte('started_at', `${addDays(historyStart, -1)}T00:00:00Z`)
        .is('task_id', null)
        .not('course_id', 'is', null)
        .limit(2000),
      this.user
        .from('profiles')
        .select('blocked_weekdays, capacity_overrides, timezone')
        .eq('id', this.userId)
        .maybeSingle(),
      // Limits lifted by reports that stand: an undone report gives its days back.
      this.user
        .from('daily_logs')
        .select('capacity_free_from, capacity_free_until, created_at')
        .eq('status', 'succeeded')
        .is('reverted_at', null)
        .gte('capacity_free_until', logDate)
        .lte('capacity_free_from', addDays(logDate, UNCAPPED_LOOKAHEAD_DAYS)),
      // Standing rules (2.8): check if noNewTopicBeforeExam is active.
      this.user
        .from('plan_standing_directives')
        .select('directives')
        .order('created_at', { ascending: true }),
      // A day's own budget and waivers taken back (H6).
      this.user
        .from('day_capacity_changes')
        .select(DAY_CAPACITY_SELECT)
        .gte('day', logDate)
        .lte('day', addDays(logDate, COMMAND_MAX_DAYS))
        .order('created_at', { ascending: true })
        .limit(2000),
    ]);
    if (dayChangesResult.error) throw dbError('load day budgets', dayChangesResult.error);
    const dayChanges = toDayCapacityChanges(dayChangesResult.data as unknown as DayCapacityRow[]);

    if (finishedResult.error) throw dbError('load finished tasks', finishedResult.error);
    if (waiversResult.error) throw dbError('load capacity waivers', waiversResult.error);
    if (sessionsResult.error) throw dbError('load sessions', sessionsResult.error);
    if (timerResult.error) throw dbError('load focus timer sessions', timerResult.error);
    if (looseTimerResult.error) throw dbError('load loose focus timer sessions', looseTimerResult.error);
    if (profileResult.error) throw dbError('load profile', profileResult.error);
    if (directivesResult.error) throw dbError('load standing directives', directivesResult.error);

    const noNewTopicBeforeExam = (directivesResult.data ?? []).some((row) => {
      const d = row.directives;
      return typeof d === 'object' && d !== null && !Array.isArray(d) && (d as Record<string, unknown>).noNewTopicBeforeExam === true;
    });

    const timeZone = profileResult.data?.timezone ?? 'UTC';
    const blockedWeekdays = (profileResult.data?.blocked_weekdays ?? []).filter(
      (weekday) => weekday >= 1 && weekday <= 7,
    );
    // MAS, read-only: finished deep work is productive time, and deep work on
    // the coming days holds part of them.
    const sideWindowEnd = addDays(logDate, SIDE_RESERVATION_DAYS);
    const side = await readSideLoad(this.user, this.userId, { historyFrom: historyStart, from: logDate, to: sideWindowEnd, timeZone });
    const capacity = resolveCapacity({
      today: logDate,
      sideWork: side.sideWork,
      finished: finishedResult.data.flatMap((task) =>
        task.completed_at === null
          ? []
          : [
              {
                taskId: task.id,
                parentTaskId: task.parent_task_id,
                finishedOn: localDateIn(task.completed_at, timeZone),
                estimatedMinutes: task.estimated_minutes,
              },
            ],
      ),
      timed: [...sessionsResult.data, ...timerResult.data].flatMap((session) =>
        session.minutes === null || session.task_id === null
          ? []
          : [{ taskId: session.task_id, startedOn: localDateIn(session.started_at, timeZone), minutes: session.minutes }],
      ),
      looseStudy: looseTimerResult.data.map((session) => ({
        startedOn: localDateIn(session.started_at, timeZone),
        minutes: session.minutes,
      })),
      blockedWeekdays,
      overrides: parseCapacityOverrides(profileResult.data?.capacity_overrides),
    });

    const uncappedDates = waivedDays(
      waiversResult.data.flatMap((waiver) =>
        waiver.capacity_free_from === null || waiver.capacity_free_until === null
          ? []
          : [{ from: waiver.capacity_free_from, until: waiver.capacity_free_until, createdAt: waiver.created_at }],
      ),
      dayChanges,
      logDate,
    );

    // A closed day is worth nothing, whatever the history says about it.
    return {
      capacityByWeekday: { ...capacity.minutesByWeekday },
      capacitySources: Object.fromEntries(capacity.days.map((day) => [day.weekday, day.source])),
      blockedWeekdays,
      uncappedDates: [...uncappedDates].sort(),
      sideReservedByDate: sideWorkReservations(side.tasks, logDate, sideWindowEnd),
      dateBudgets: resolveDateBudgets(dayChanges),
      noNewTopicBeforeExam,
      timeZone,
    };
  }

  /**
   * The whole situation, for a "/" command: where every topic stands in its
   * loop — read from every task it ever had, not the two weeks a report sees —
   * what each of the coming days can hold and already holds, and when each
   * course is taught. An ordinary report pays nothing for this.
   */
  async loadCommandState(
    logDate: IsoDate,
    topics: readonly CandidateTopic[],
    examIds: readonly string[],
    /** Days of state: the default window, longer when the call asks for a later day (commandHorizonDays). */
    horizonDays: number = COMMAND_DAYS,
  ): Promise<CommandState> {
    const windowDays = Math.min(COMMAND_MAX_DAYS, Math.max(1, Math.round(horizonDays)));
    const lastDay = addDays(logDate, windowDays - 1);
    const [tasks, coursesResult, sessionsResult, exceptionsResult, capacity, examTopics] = await Promise.all([
      this.loadLoopTasks(),
      this.user.from('courses').select('id, term_start_date').is('archived_at', null),
      this.user
        .from('class_sessions')
        .select('id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until'),
      this.user
        .from('class_session_exceptions')
        .select('session_id, exception_date, cancelled')
        .gte('exception_date', logDate)
        .lte('exception_date', lastDay),
      this.loadCapacity(logDate),
      this.loadExamTopics(examIds),
    ]);
    if (coursesResult.error) throw dbError('load term starts', coursesResult.error);
    if (sessionsResult.error) throw dbError('load class sessions', sessionsResult.error);
    if (exceptionsResult.error) throw dbError('load class session exceptions', exceptionsResult.error);

    const done = new Map<string, Set<StudyStep>>();
    const open = new Map<string, TopicLoopState['open'][number][]>();
    // How full each day is: one rule with get_state, the board and the telemetry (day-work.ts).
    const planned = plannedMinutesByDay(
      tasks.map((task) => ({
        id: task.id,
        dueDate: task.due_date,
        status: task.status,
        completedAt: task.completed_at,
        estimatedMinutes: task.estimated_minutes,
        parentTaskId: task.parent_task_id,
      })),
      (timestamp) => localDateIn(timestamp, capacity.timeZone ?? DEFAULT_TIMEZONE),
    );
    for (const task of tasks) {
      const facts = { type: task.type, source: task.source, parentTaskId: task.parent_task_id, isExtra: task.is_extra };
      if (task.status === 'completed') {
        const steps = done.get(task.topic_id) ?? new Set<StudyStep>();
        for (const step of loopStepsOf(facts)) steps.add(step);
        done.set(task.topic_id, steps);
        continue;
      }
      // Waiting work, by the step it does the job of — the weekly planner reads it the same way.
      if (!task.is_extra) {
        const entries = open.get(task.topic_id) ?? [];
        if (task.type === REVIEW_TASK_TYPE) entries.push({ taskId: task.id, step: 'review', dueDate: task.due_date });
        for (const step of loopStepsOf(facts)) entries.push({ taskId: task.id, step, dueDate: task.due_date });
        open.set(task.topic_id, entries);
      }
    }

    const termStarts = resolveTermStarts(
      coursesResult.data.map((course) => ({ id: course.id, termStartDate: course.term_start_date })),
    );
    const weekEnd = addDays(logDate, 7 - isoWeekday(logDate));
    const loops: Record<string, TopicLoopState> = {};
    for (const topic of topics) {
      const termStart = termStarts[topic.courseId] ?? null;
      loops[topic.id] = {
        ...loopStepState(done.get(topic.id) ?? [], topic.loopPreservedSteps, topic.loopSkippedSteps),
        style: topic.loopStyle,
        open: open.get(topic.id) ?? [],
        taught: isTaughtBy(topic.weekNumber, termStart, logDate)
          ? 'taught'
          : isTaughtBy(topic.weekNumber, termStart, weekEnd)
            ? 'this_week'
            : 'not_yet',
      };
    }

    const activeCourseIds = new Set(coursesResult.data.map((course) => course.id));
    const scheduleBlocks: ScheduleBlock[] = sessionsResult.data
      .filter((s) => s.course_id === null || activeCourseIds.has(s.course_id))
      .map((s) => ({
        id: s.id,
        courseId: s.course_id,
        title: s.title,
        kind: parseScheduleKind(s.kind, s.is_lab),
        weekday: s.weekday,
        startTime: shortTime(s.start_time),
        endTime: shortTime(s.end_time),
        location: s.location,
        isLab: s.is_lab,
        attend: s.attend,
        validFrom: s.valid_from,
        validUntil: s.valid_until,
      }));
    const scheduleExceptions: ScheduleException[] = exceptionsResult.data.map((ex) => ({
      sessionId: ex.session_id,
      exceptionDate: ex.exception_date,
      cancelled: ex.cancelled,
    }));

    const teaching = new Map<string, Set<number>>();
    for (const session of scheduleBlocks) {
      if (!isTeachingSession(session) || session.courseId === null) continue;
      if (!isScheduleBlockInRange(session, logDate, lastDay)) continue;
      teaching.set(session.courseId, (teaching.get(session.courseId) ?? new Set<number>()).add(session.weekday));
    }

    const closed = new Set(capacity.blockedWeekdays);
    const days: CommandDay[] = Array.from({ length: windowDays }, (_, i) => {
      const date = addDays(logDate, i);
      const weekday = isoWeekday(date);
      const rawMinutes = capacity.capacityByWeekday[weekday] ?? DEFAULT_DAILY_CAPACITY;
      const source = capacity.capacitySources?.[weekday] ?? (closed.has(weekday) ? 'blocked' : 'default');
      const busySchedule = scheduleBusyMinutesOnDate(scheduleBlocks, scheduleExceptions, date);
      const afterSchedule = planningBudget({ minutes: rawMinutes, source }, busySchedule);
      const own = capacity.dateBudgets?.[date];
      return {
        date,
        // The day's own budget when the student gave one (H6); otherwise what the
        // weekday's budget leaves once attending schedule blocks and MAS deep
        // work/timed routines are taken off.
        budgetMinutes:
          own !== undefined
            ? own
            : closed.has(weekday)
              ? 0
              : academicBudget(afterSchedule, capacity.sideReservedByDate[date] ?? 0),
        plannedMinutes: planned.get(date) ?? 0,
        uncapped: capacity.uncappedDates.includes(date),
        ...(own !== undefined ? { ownBudget: true } : {}),
      };
    });

    return {
      loops,
      days,
      teachingDays: Object.fromEntries([...teaching].map(([course, set]) => [course, [...set].sort((a, b) => a - b)])),
      termWeek: Object.fromEntries(
        Object.entries(termStarts).map(([course, start]) => [course, start === null ? null : teachingWeekOf(start, logDate)]),
      ),
      examTopics,
    };
  }

  /** Every open or finished task, page by page: a loop's first steps may be months old. */
  private async loadLoopTasks() {
    const rows = [];
    for (let page = 0; page < MAX_LOOP_TASK_PAGES; page++) {
      const { data, error } = await this.user
        .from('tasks')
        .select('id, topic_id, type, status, due_date, estimated_minutes, parent_task_id, is_extra, source, completed_at')
        .in('status', ['pending', 'in_progress', 'completed'])
        .order('id', { ascending: true })
        .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (error) throw dbError('load loop tasks', error);
      rows.push(...data);
      if (data.length < PAGE_SIZE) break;
    }
    return rows;
  }

  /** The topics each exam covers — only needed when the report gives a result. */
  async loadExamTopics(examIds: readonly string[]): Promise<Record<string, string[]>> {
    if (examIds.length === 0) return {};
    const { data, error } = await this.user.from('exam_topics').select('exam_id, topic_id').in('exam_id', [...examIds]);
    if (error) throw dbError('load exam topics', error);
    const byExam: Record<string, string[]> = {};
    for (const row of data) byExam[row.exam_id] = [...(byExam[row.exam_id] ?? []), row.topic_id];
    return byExam;
  }

  /**
   * What "vize için plan çıkar" needs: the exam's topics and how ready each one
   * is, read exactly as the exam screen reads them, plus the sprint tasks that
   * already exist so the new plan can replace the untouched ones.
   */
  async loadCramContexts(
    examIds: readonly string[],
    logDate: IsoDate,
  ): Promise<{ contexts: CramContext[]; sprintTasks: CandidateTask[] }> {
    if (examIds.length === 0) return { contexts: [], sprintTasks: [] };
    const topicsByExam = await this.loadExamTopics(examIds);
    const topicIds = [...new Set(Object.values(topicsByExam).flat())];
    // PostgREST cannot take an empty list; this id matches nothing.
    const none = ['00000000-0000-0000-0000-000000000000'];

    const [topicsResult, tasksResult, mistakesResult, windowResult] = await Promise.all([
      this.user
        .from('topics')
        .select('id, title, week_number, position, ease_factor, repetitions, next_review_on, loop_preserved_steps, loop_skipped_steps, loop_style')
        .in('id', topicIds.length > 0 ? topicIds : none)
        // On the exam's weeks but not on the paper: no sprint work for it.
        .eq('in_study_cycle', true)
        .eq('not_covered', false)
        .eq('is_general', false),
      this.user
        .from('tasks')
        .select(`${TASK_COLUMNS}, correct_count, completed_at`)
        .or(`topic_id.in.(${(topicIds.length > 0 ? topicIds : none).join(',')}),origin_exam_id.in.(${examIds.join(',')})`),
      this.user
        .from('topic_mistakes')
        .select('topic_id')
        .in('topic_id', topicIds.length > 0 ? topicIds : none)
        .is('resolved_at', null),
      // Everything already on the days a sprint can cover, any course.
      this.user
        .from('tasks')
        .select('id, parent_task_id, due_date, estimated_minutes, source, origin_exam_id')
        .in('status', ['pending', 'in_progress'])
        .gte('due_date', logDate)
        .lte('due_date', addDays(logDate, CRAM_WINDOW_DAYS)),
    ]);
    if (topicsResult.error) throw dbError('load cram topics', topicsResult.error);
    if (tasksResult.error) throw dbError('load cram tasks', tasksResult.error);
    if (mistakesResult.error) throw dbError('load cram mistakes', mistakesResult.error);
    if (windowResult.error) throw dbError('load cram window', windowResult.error);

    const recentFrom = addDays(logDate, -RECENT_FAILURE_DAYS);
    const completed = new Map<string, Set<StudyStep>>();
    const failures = new Map<string, number>();
    const latestScored = new Map<string, { at: string; accuracy: number }>();
    for (const task of tasksResult.data) {
      if (task.status === 'failed' && task.due_date >= recentFrom) {
        failures.set(task.topic_id, (failures.get(task.topic_id) ?? 0) + 1);
      }
      if (task.status !== 'completed') continue;
      // Read exactly as the exam screen reads it: finished work counts for the
      // step it did the job of (extra work, homework and mixed-set parts stay out).
      // A skipped step is not done: a sprint before the exam plans it again.
      const steps = completed.get(task.topic_id) ?? new Set<StudyStep>();
      for (const step of loopStepsOf({ type: task.type, source: task.source, parentTaskId: task.parent_task_id, isExtra: task.is_extra })) {
        steps.add(step);
      }
      completed.set(task.topic_id, steps);
      if (task.correct_count !== null && task.completed_count > 0 && task.completed_at !== null) {
        const current = latestScored.get(task.topic_id);
        if (!current || task.completed_at > current.at) {
          latestScored.set(task.topic_id, {
            at: task.completed_at,
            accuracy: Math.min(1, task.correct_count / task.completed_count),
          });
        }
      }
    }

    const openMistakes = new Map<string, number>();
    for (const row of mistakesResult.data) openMistakes.set(row.topic_id, (openMistakes.get(row.topic_id) ?? 0) + 1);

    // A container's steps carry its minutes; an exam's own sprint tasks are
    // what its new plan replaces, so they do not count against it.
    const parents = new Set(
      windowResult.data.flatMap((row) => (row.parent_task_id === null ? [] : [row.parent_task_id])),
    );
    const committedFor = (examId: string): Record<IsoDate, number> => {
      const byDate: Record<IsoDate, number> = {};
      for (const row of windowResult.data) {
        if (parents.has(row.id)) continue;
        if (row.source === 'exam_cram' && row.origin_exam_id === examId) continue;
        byDate[row.due_date] = (byDate[row.due_date] ?? 0) + (row.estimated_minutes ?? 0);
      }
      return byDate;
    };

    const topicById = new Map(topicsResult.data.map((topic) => [topic.id, topic]));
    const contexts = examIds.map(
      (examId): CramContext => ({
        examId,
        topics: (topicsByExam[examId] ?? []).flatMap((topicId) => {
          const topic = topicById.get(topicId);
          if (!topic) return [];
          return [
            {
              id: topic.id,
              title: topic.title,
              weekNumber: topic.week_number,
              position: topic.position,
              easeFactor: Number(topic.ease_factor),
              repetitions: topic.repetitions,
              nextReviewOn: topic.next_review_on,
              completedSteps: [...effectiveLoopSteps(completed.get(topic.id) ?? [], topic.loop_preserved_steps)],
              loopStyle: topic.loop_style,
              recentFailures: failures.get(topic.id) ?? 0,
              lastAccuracy: latestScored.get(topic.id)?.accuracy ?? null,
              openMistakes: openMistakes.get(topic.id) ?? 0,
            },
          ];
        }),
        committedByDate: committedFor(examId),
      }),
    );
    const sprintTasks = tasksResult.data
      .filter((task) => task.source === 'exam_cram' && task.origin_exam_id !== null && examIds.includes(task.origin_exam_id))
      .map(toCandidate);
    return { contexts, sprintTasks };
  }

  /**
   * "Az önceki değerlendirmeyi geri al": the processed check-in written just
   * before this one, within the last two days, undone with the student's own
   * rights through the same function the history screen uses.
   *
   * Only ever that one. A retry of this report must not reach past it: if the
   * first attempt already undid it and then failed, the second finds it undone
   * and stops, instead of taking back the report before it as well.
   */
  async undoPreviousReport(currentLogId: string): Promise<UndoneReport | null> {
    const previous = await this.findPreviousReport(currentLogId);
    if (!previous) return null;
    if (!previous.reverted) {
      const { error: revertError } = await this.user.rpc('revert_daily_checkin', { p_daily_log_id: previous.id });
      if (revertError) {
        console.error(JSON.stringify({ event: 'checkin_undo_previous_failed', message: revertError.message }));
        return null;
      }
    }
    return { id: previous.id, logDate: previous.logDate };
  }

  /** The report "az önceki raporu geri al" means, looked up and left alone. */
  async findPreviousReport(currentLogId: string): Promise<(UndoneReport & { reverted: boolean }) | null> {
    const since = new Date(Date.now() - UNDO_WINDOW_MS).toISOString();
    const { data: current, error: currentError } = await this.user
      .from('daily_logs')
      .select('created_at')
      .eq('id', currentLogId)
      .single();
    if (currentError) throw dbError('read current check-in', currentError);

    const { data, error } = await this.user
      .from('daily_logs')
      .select('id, log_date, reverted_at')
      .eq('status', 'succeeded')
      .neq('id', currentLogId)
      .lt('created_at', current.created_at)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw dbError('find previous check-in', error);
    return data ? { id: data.id, logDate: data.log_date, reverted: data.reverted_at !== null } : null;
  }

  /**
   * The list this report waits on, with what the model read: null when there
   * is none, when it is too old to be about the days it names, or when a newer
   * version of Tekrar reads it differently.
   */
  async waitingPreview(dailyLogId: string): Promise<{ reading: { model: string; extraction: CheckinExtraction }; preview: CheckinPreview } | null> {
    const { data, error } = await this.service
      .from('checkin_previews')
      .select('llm_model, extraction, preview')
      .eq('daily_log_id', dailyLogId)
      .eq('user_id', this.userId)
      .gte('created_at', new Date(Date.now() - PREVIEW_LIFE_MS).toISOString())
      .maybeSingle();
    if (error) throw dbError('load preview', error);
    if (!data) return null;
    const extraction = CheckinExtractionSchema.safeParse(data.extraction);
    const preview = CheckinPreviewSchema.safeParse(data.preview);
    if (!extraction.success || !preview.success) return null;
    return { reading: { model: data.llm_model, extraction: extraction.data }, preview: preview.data };
  }

  /** Nothing applied: the list is kept for the student's answer and the report goes back to waiting. */
  async holdForApproval(dailyLogId: string, reading: { model: string; extraction: CheckinExtraction }, preview: CheckinPreview): Promise<void> {
    const { error } = await this.service.from('checkin_previews').upsert({
      daily_log_id: dailyLogId,
      user_id: this.userId,
      llm_model: reading.model.slice(0, 200) || 'bilinmiyor',
      extraction: reading.extraction satisfies Json,
      preview: preview satisfies Json,
      created_at: new Date().toISOString(),
    });
    if (error) throw dbError('keep preview', error);
    const { error: statusError } = await this.service
      .from('daily_logs')
      .update({ status: 'pending' })
      .eq('id', dailyLogId)
      .eq('user_id', this.userId)
      .eq('status', 'processing');
    if (statusError) throw dbError('release', statusError);
    // Lists nobody answered are not kept past their life.
    const { error: pruneError } = await this.service
      .from('checkin_previews')
      .delete()
      .eq('user_id', this.userId)
      .lt('created_at', new Date(Date.now() - PREVIEW_LIFE_MS).toISOString());
    if (pruneError) console.warn(JSON.stringify({ event: 'checkin_preview_prune_failed', message: pruneError.message }));
  }

  /** The report is applied: its list has done its work. */
  async clearPreview(dailyLogId: string): Promise<void> {
    const { error } = await this.service.from('checkin_previews').delete().eq('daily_log_id', dailyLogId).eq('user_id', this.userId);
    if (error) console.warn(JSON.stringify({ event: 'checkin_preview_clear_failed', message: error.message }));
  }

  /**
   * Keeps the response on the log. A phone that lost the connection reads it
   * back from here — the list, the answers and the reminders, not only counts.
   */
  /**
   * The answer the student saw, and the stretch this report lifted the
   * capacity limit for — kept on the report, so undoing it gives the limit back.
   */
  async saveResult(
    dailyLogId: string,
    result: DailyCheckinResponse,
    waiver: CapacityWaiver | null,
    days?: { dateBudgetChanges?: readonly { date: IsoDate; minutes: number | null }[]; unwaivedDates?: readonly IsoDate[] },
  ): Promise<void> {
    await this.saveDayCapacityChanges(dailyLogId, days);
    const { error } = await this.service
      .from('daily_logs')
      .update({
        result: result satisfies Json,
        capacity_free_from: waiver?.from ?? null,
        capacity_free_until: waiver?.until ?? null,
      })
      .eq('id', dailyLogId)
      .eq('user_id', this.userId);
    if (error) console.warn(JSON.stringify({ event: 'checkin_result_save_failed', message: error.message }));
  }

  /**
   * A day's own budget and waivers taken back (H6), kept on this report:
   * undoing it gives the days back, as with a capacity waiver.
   */
  async saveDayCapacityChanges(
    dailyLogId: string,
    days?: { dateBudgetChanges?: readonly { date: IsoDate; minutes: number | null }[]; unwaivedDates?: readonly IsoDate[] },
  ): Promise<void> {
    const rows = [
      ...(days?.dateBudgetChanges ?? []).map((change) => ({
        user_id: this.userId,
        day: change.date,
        kind: 'budget',
        minutes: change.minutes,
        daily_log_id: dailyLogId,
      })),
      ...(days?.unwaivedDates ?? []).map((date) => ({
        user_id: this.userId,
        day: date,
        kind: 'unwaive',
        minutes: null,
        daily_log_id: dailyLogId,
      })),
    ];
    if (rows.length === 0) return;
    const { error } = await this.service.from('day_capacity_changes').insert(rows);
    if (error) console.warn(JSON.stringify({ event: 'checkin_day_capacity_save_failed', message: error.message }));
  }

  /** Downloads every file attached to this check-in from the private bucket. */
  async loadAttachments(dailyLogId: string): Promise<CheckinAttachment[]> {
    const { data, error } = await this.user
      .from('daily_log_attachments')
      .select('id, storage_path, original_filename, mime_type')
      .eq('daily_log_id', dailyLogId)
      .order('created_at', { ascending: true })
      .limit(MAX_ATTACHMENTS);
    if (error) throw dbError('load attachments', error);

    const files: CheckinAttachment[] = [];
    for (const row of data) {
      // The service role follows any path: only the student's own (R-04).
      if (!isOwnStoragePath(this.userId, row.storage_path)) {
        console.error(JSON.stringify({ event: 'attachment_path_refused', id: row.id }));
        continue;
      }
      const { data: blob, error: downloadError } = await this.service.storage
        .from(ATTACHMENT_BUCKET)
        .download(row.storage_path);
      if (downloadError || !blob) {
        console.error(JSON.stringify({ event: 'attachment_download_failed', id: row.id }));
        continue;
      }
      files.push({
        id: row.id,
        filename: row.original_filename,
        mimeType: row.mime_type,
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    return files;
  }

  /**
   * Keeps a copy of each check-in file on the task or topic it belongs to.
   *
   * Storage cannot be written from SQL, so the file is copied here — the bytes
   * were downloaded for the model already — and the rows are recorded by
   * `file_checkin_attachments`. Best effort, like every side record: a file
   * that cannot be kept is named in a note, never a reason to fail the report.
   * A copy whose row was not recorded is removed again.
   */
  async fileAttachments(
    dailyLogId: string,
    filings: readonly AttachmentFilingRow[],
    files: readonly CheckinAttachment[],
  ): Promise<{ filed: AttachmentFilingRow[]; notes: string[] }> {
    if (filings.length === 0) return { filed: [], notes: [] };
    const notes: string[] = [];
    const byId = new Map(files.map((file) => [file.id, file]));

    const { data: usedBytes, error: usageError } = await this.service.rpc('attachment_bytes_used', {
      p_user: this.userId,
    });
    if (usageError) console.warn(JSON.stringify({ event: 'attachment_usage_read_failed', message: usageError.message }));
    let used = typeof usedBytes === 'number' ? usedBytes : 0;

    const uploaded: { row: AttachmentFilingRow; id: string; path: string; title: string }[] = [];
    for (const filing of filings) {
      const file = byId.get(filing.attachment_id);
      const extension = file ? EXTENSION_BY_MIME[file.mimeType] : undefined;
      if (!file || !extension) continue;
      if (used + file.bytes.byteLength > ATTACHMENT_QUOTA_BYTES) {
        notes.push(`"${file.filename}" eklenemedi: ek alanın (${ATTACHMENT_QUOTA_LABEL}) dolu. Eski ekleri silerek yer açabilirsin.`);
        continue;
      }
      const id = crypto.randomUUID();
      const path = `${this.userId}/${id}.${extension}`;
      const { error } = await this.service.storage
        .from(KEPT_BUCKET)
        .upload(path, file.bytes, { contentType: file.mimeType, upsert: false });
      if (error) {
        console.error(JSON.stringify({ event: 'attachment_keep_upload_failed', message: error.message }));
        notes.push(`"${file.filename}" göreve eklenemedi; görev ekranındaki Ekler'den ekleyebilirsin.`);
        continue;
      }
      used += file.bytes.byteLength;
      uploaded.push({ row: filing, id, path, title: titleFromFilename(file.filename) });
    }
    if (uploaded.length === 0) return { filed: [], notes };

    const { data, error } = await this.service.rpc('file_checkin_attachments', {
      p_user_id: this.userId,
      p_daily_log_id: dailyLogId,
      p_filings: uploaded.map((item) => ({
        id: item.id,
        checkin_attachment_id: item.row.attachment_id,
        task_id: item.row.task_id,
        topic_id: item.row.topic_id,
        storage_path: item.path,
        title: item.title,
      })) satisfies Json,
    });
    const result = error
      ? null
      : z.object({ filed_ids: z.array(z.uuid()), already_ids: z.array(z.uuid()).default([]) }).safeParse(data).data;
    if (error) console.error(JSON.stringify({ event: 'checkin_files_keep_failed', message: error.message }));
    const filedIds = new Set(result?.filed_ids ?? []);
    // Kept by an earlier attempt: there, just not by this copy.
    const alreadyIds = new Set(result?.already_ids ?? []);

    // A copy with no row is nobody's: it goes, so it never counts against their space.
    const orphans = uploaded.filter((item) => !filedIds.has(item.id)).map((item) => item.path);
    if (orphans.length > 0) {
      const { error: removeError } = await this.service.storage.from(KEPT_BUCKET).remove(orphans);
      if (removeError) {
        console.warn(JSON.stringify({ event: 'attachment_orphan_remove_failed', message: removeError.message }));
      }
    }
    for (const item of uploaded) {
      if (filedIds.has(item.id) || alreadyIds.has(item.id)) continue;
      const name = byId.get(item.row.attachment_id)?.filename ?? 'Ek';
      // One note per file, however many places it was meant for.
      const note = `"${name}" göreve eklenemedi; görev ekranındaki Ekler'den ekleyebilirsin.`;
      if (!notes.includes(note)) notes.push(note);
    }
    return { filed: uploaded.filter((item) => filedIds.has(item.id)).map((item) => item.row), notes };
  }

  /** Persists the plan through the transactional RPC; reports what it changed. */
  async apply(dailyLogId: string, model: string, plan: CheckinPlan): Promise<ApplyResult> {
    const { data, error } = await this.service.rpc('apply_daily_checkin', {
      p_user_id: this.userId,
      p_daily_log_id: dailyLogId,
      p_llm_model: model,
      p_summary: plan.summary,
      p_task_updates: plan.taskUpdates satisfies Json,
      p_topic_reviews: plan.topicReviews satisfies Json,
      p_new_tasks: plan.newTasks satisfies Json,
      p_topic_flags: plan.topicFlags satisfies Json,
      p_task_removals: plan.taskRemovals satisfies Json,
      p_task_moves: plan.taskMoves satisfies Json,
      p_block_weekdays: plan.blockWeekdays satisfies Json,
    });
    if (error) throw dbError('apply check-in', error);

    const parsed = ApplyResultSchema.safeParse(data);
    if (!parsed.success) throw dbError('apply check-in (result)', parsed.error);

    // "Pazarları artık çalışabiliyorum": a standing setting, lifted after the
    // transaction that records the day — a setting that failed to change is
    // not a reason to make them write the day again. The undo still covers it.
    if (plan.reopenWeekdays.length > 0) {
      const { error: reopenError } = await this.service.rpc('apply_checkin_reopen_weekdays', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_weekdays: plan.reopenWeekdays satisfies Json,
      });
      if (reopenError) {
        console.error(JSON.stringify({ event: 'checkin_reopen_failed', message: reopenError.message }));
      }
    }

    // "Grupları dağıt" before any grouping below, so one report can take a
    // group apart and put its pieces together differently.
    if (plan.taskUngroups.length > 0) {
      const { error: ungroupError } = await this.service.rpc('apply_checkin_ungroup', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_parent_ids: plan.taskUngroups satisfies Json,
      });
      if (ungroupError) {
        console.error(JSON.stringify({ event: 'checkin_ungroup_failed', message: ungroupError.message }));
      }
    }

    // Everything the student could have changed by hand — fields, grouping,
    // notes, time, exams, closed book entries. It runs after the transaction
    // that decides whether the check-in happened at all: a calendar entry the
    // report got wrong is not a reason to make them write the day again.
    const edits = {
      p_user_id: this.userId,
      p_daily_log_id: dailyLogId,
      p_task_edits: plan.taskEdits satisfies Json,
      p_task_groups: plan.taskGroups satisfies Json,
      p_task_notes: plan.taskNotes satisfies Json,
      p_time_logs: plan.timeLogs satisfies Json,
      p_exam_changes: plan.examChanges satisfies Json,
      p_mistake_resolutions: plan.mistakeResolutions satisfies Json,
    };
    const hasEdits =
      plan.taskEdits.length +
        plan.taskGroups.length +
        plan.taskNotes.length +
        plan.timeLogs.length +
        plan.examChanges.length +
        plan.mistakeResolutions.length >
      0;
    if (hasEdits) {
      const { error: editError } = await this.service.rpc('apply_checkin_edits', edits);
      if (editError) {
        console.error(JSON.stringify({ event: 'checkin_edits_failed', message: editError.message }));
      }
    }
    // The review history and the real days work was done on are side records
    // too: the schedule itself is already written, these only describe it.
    if (plan.topicReviews.length > 0) {
      const { error: reviewError } = await this.service.rpc('record_checkin_reviews', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_reviews: plan.topicReviews satisfies Json,
      });
      if (reviewError) {
        console.warn(JSON.stringify({ event: 'review_history_write_failed', message: reviewError.message }));
      }
    }
    if (plan.completionDays.length > 0) {
      const { error: backdateError } = await this.service.rpc('backdate_checkin_completions', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_completions: plan.completionDays satisfies Json,
      });
      if (backdateError) {
        console.warn(JSON.stringify({ event: 'completion_days_write_failed', message: backdateError.message }));
      }
    }

    // What an exam covers ("vize 1 ilk beş haftayı kapsıyor").
    if (plan.examScopes.length > 0) {
      const { error: scopeError } = await this.service.rpc('apply_checkin_exam_scopes', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_scopes: plan.examScopes satisfies Json,
      });
      if (scopeError) {
        console.error(JSON.stringify({ event: 'checkin_exam_scopes_failed', message: scopeError.message }));
      }
    }

    // Off-plan work, exam results, urgency and the sprint's link to its exam:
    // the same "after the day is recorded" rule as the edits above.
    const hasExtras =
      plan.extraWork.length + plan.examResults.length + plan.priorities.length + plan.examLinks.length > 0;
    if (hasExtras) {
      const { error: extrasError } = await this.service.rpc('apply_checkin_extras', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_extra_work: plan.extraWork satisfies Json,
        p_exam_results: plan.examResults satisfies Json,
        p_priorities: plan.priorities satisfies Json,
        p_exam_links: plan.examLinks satisfies Json,
      });
      if (extrasError) {
        console.error(JSON.stringify({ event: 'checkin_extras_failed', message: extrasError.message }));
      }
    }

    // The mistake book is a side record: worth keeping, never worth failing a
    // check-in over, so it is written after the transaction that matters.
    let mistakesRecorded = 0;
    if (plan.topicMistakes.length > 0) {
      const { data: added, error: mistakeError } = await this.service.rpc('apply_checkin_mistakes', {
        p_user_id: this.userId,
        p_daily_log_id: dailyLogId,
        p_mistakes: plan.topicMistakes satisfies Json,
      });
      if (mistakeError) {
        console.warn(JSON.stringify({ event: 'mistakes_write_failed', message: mistakeError.message }));
      } else {
        mistakesRecorded = typeof added === 'number' ? added : 0;
      }
    }

    return {
      createdTaskIds: parsed.data.created_task_ids,
      removedTaskIds: parsed.data.removed_task_ids,
      movedTaskIds: parsed.data.moved_task_ids,
      mistakesRecorded,
    };
  }

  /** Best effort: never masks the original error. */
  async markFailed(dailyLogId: string, message: string): Promise<void> {
    const { error } = await this.service
      .from('daily_logs')
      .update({ status: 'failed', error_message: message.slice(0, 500) })
      .eq('id', dailyLogId)
      .eq('user_id', this.userId)
      .eq('status', 'processing');
    if (error) console.error(JSON.stringify({ event: 'mark_failed_error', dailyLogId, message: error.message }));
  }
}
