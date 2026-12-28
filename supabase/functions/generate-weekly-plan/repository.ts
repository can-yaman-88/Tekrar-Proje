import { z } from 'zod';
import type { IsoDate, TaskType } from '../_shared/contracts/enums.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { HttpError } from '../_shared/errors.ts';
import { addDays } from '../_shared/domain/dates.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { StudyStep } from '../_shared/contracts/enums.contract.ts';
import { loopStepState, loopStepsOf, REVIEW_TASK_TYPE, sittingCopy } from '../_shared/domain/study-loop.ts';
import type { StudyStyle } from '../_shared/domain/study-style.ts';
import { resolveTermStarts } from '../_shared/domain/term.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import {
  type CapacityProfile,
  localDateIn,
  LOOKBACK_WEEKS,
  parseCapacityOverrides,
  resolveCapacity,
  sideWorkReservations,
} from '../_shared/domain/capacity.ts';
import type { PlanCourseMinutes, PlanDirectives, PlanInterpretation, PlanRemovedTask } from '../_shared/contracts/weekly-plan.contract.ts';
import {
  isScheduleBlockInRange,
  isTeachingSession,
  parseScheduleKind,
  type ScheduleBlock,
  scheduleBusyMinutesByWeekday,
  type ScheduleException,
  shortTime,
} from '../_shared/domain/schedule.ts';
import { readSideLoad } from '../_shared/mas-load.ts';
import { preferencesOf, readPreferences } from '../_shared/preferences.ts';
import { DAY_CAPACITY_SELECT, type DayCapacityRow, dateBudgets, toDayCapacityChanges } from '../_shared/domain/day-budgets.ts';
import { readDirectives } from './directives.ts';
import type { ClassLoad, CourseClassDays, PlanCommitment, PlanExam, PlanGeneralCourse, PlanSlot, PlanTopic } from './planner.ts';

const RECENT_FAILURE_DAYS = 21;
/** PostgREST returns at most this many rows per request; a term's tasks need several. */
const PAGE_SIZE = 1000;
const MAX_TASK_PAGES = 20;
/** A homework with no estimate still costs something. */
const DEFAULT_HOMEWORK_MINUTES = 45;
const MAX_TOPICS = 300;

const ApplyResultSchema = z.object({ deleted: z.number().int(), inserted: z.number().int() });
const RemovableIdsSchema = z.array(z.string());

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

export interface PlanContext {
  topics: PlanTopic[];
  exams: PlanExam[];
  /** Courses planned without topics (courses.general_study) that have no sitting in the week yet. */
  generalCourses: PlanGeneralCourse[];
  /** Minutes of class per ISO weekday, labs included: they still fill the day. */
  classLoad: ClassLoad;
  /** Teaching days per course, labs excluded: the planner puts work on these. */
  courseClassDays: CourseClassDays;
  /** Minutes the student tends to manage on each weekday, and where each number came from. */
  capacity: CapacityProfile;
  /** The week's days that have a budget of their own (H6): it replaces the weekday's number. */
  dateBudgets: Record<IsoDate, number>;
  /** Homework with its own deadline, which the plan has to make room for. */
  commitments: PlanCommitment[];
  /** Monday of week 1 per course — its own, or the semester's shared one. */
  termStartByCourse: Record<string, IsoDate | null>;
  /** Every course, for reading the student's request against. */
  courses: { id: string; label: string; name: string }[];
  /** The generated tasks this plan would replace — exactly what applying deletes. */
  removable: { ids: string[]; tasks: PlanRemovedTask[] };
  /** Open cards that stay in range — any source: check-ins, homework, touched plan work. */
  kept: number;
  /** Those cards by name, so the preview can show what the plan works around. */
  existing: PlanRemovedTask[];
  /** Open work that stays, per day: the plan fills what is left. */
  booked: { minutesByDate: Record<IsoDate, number>; cardsByDate: Record<IsoDate, number> };
  /** MAS deep work on each day of the week (read-only): it comes off the study budget. */
  sideReservedByDate: Record<IsoDate, number>;
  /** False when the student turned Aralıklı tekrar off: no review is planned. */
  reviewsOpen: boolean;
  /** How the student studies a topic (profiles.study_style). */
  studyStyle: StudyStyle;
}

/** A standing directive as stored, with the words it was saved under. */
export interface StandingDirective {
  id: string;
  label: string;
  directives: PlanDirectives;
}

export interface NewRun {
  weekStart: IsoDate;
  weekEnd: IsoDate;
  day: IsoDate | null;
  mode: 'replace' | 'add';
  source: 'manual' | 'auto';
  requestText: string | null;
  directives: PlanDirectives;
  interpretation: PlanInterpretation;
  standing: { label: string; directives: PlanDirectives } | null;
  plan: PlanTaskRow[];
  expectedRemovals: string[];
  summary: {
    tasks: number;
    removed: PlanRemovedTask[];
    kept: number;
    courseMinutes: PlanCourseMinutes[];
    notes: string[];
  };
}

/**
 * One row of the plan, in the column names `apply_weekly_plan` expects.
 * A type alias rather than an interface: only aliases satisfy `Json`.
 */
export type PlanTaskRow = {
  id: string;
  parent_task_id: string | null;
  topic_id: string;
  type: TaskType;
  title: string;
  instructions: string;
  target_count: number | null;
  estimated_minutes: number | null;
  due_date: IsoDate;
  plan_reason: string | null;
};

/**
 * Turns placed steps into task rows, gathering the concept page and the
 * Feynman page of one topic under a single learning task.
 *
 * The container carries no minutes and no question count on purpose: the week
 * view lists containers and steps side by side, so a container with an
 * estimate would have every grouped day count its work twice — and the same
 * number would later be fed back into the learned capacity.
 *
 * Its day is the last of its steps': the sitting is finished when its second
 * half is, and a container that claimed to be due earlier would only nag.
 */
export function buildPlanRows(
  rows: readonly { slot: PlanSlot; title: string; instructions: string }[],
  style?: StudyStyle,
): PlanTaskRow[] {
  const groups = new Map<string, { slot: PlanSlot; title: string; instructions: string }[]>();
  for (const row of rows) {
    const key = row.slot.learningGroupKey;
    if (key === null) continue;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const parentIdByKey = new Map<string, string>();
  const out: PlanTaskRow[] = [];

  // Containers first: a step cannot reference a row that is not there yet, and
  // the array's order is the only thing SQL's two passes have to go on.
  for (const [key, members] of groups) {
    if (members.length < 2) continue; // a group of one is just a task
    const first = members[0];
    if (!first) continue;
    const id = crypto.randomUUID();
    parentIdByKey.set(key, id);
    out.push({
      id,
      parent_task_id: null,
      topic_id: first.slot.topicId,
      type: 'learning',
      ...sittingCopy(first.slot.topicTitle, style),
      target_count: null,
      estimated_minutes: null,
      due_date: members.reduce<IsoDate>(
        (latest, member) => (member.slot.dueDate > latest ? member.slot.dueDate : latest),
        first.slot.dueDate,
      ),
      plan_reason: first.slot.why.slice(0, 300) || null,
    });
  }

  for (const { slot, title, instructions } of rows) {
    out.push({
      id: crypto.randomUUID(),
      parent_task_id: slot.learningGroupKey === null ? null : (parentIdByKey.get(slot.learningGroupKey) ?? null),
      topic_id: slot.topicId,
      type: slot.type,
      title: title.slice(0, 200),
      instructions: instructions.slice(0, 2000),
      target_count: slot.targetCount,
      estimated_minutes: slot.estimatedMinutes,
      due_date: slot.dueDate,
      plan_reason: slot.why.slice(0, 300) || null,
    });
  }

  return out;
}

export class WeeklyPlanRepository {
  constructor(
    private readonly service: TypedClient,
    private readonly userId: string,
  ) {}

  /**
   * Today on the student's own calendar. The cron job runs at a fixed UTC hour
   * and the server's clock is UTC; which week "this week" is depends on where
   * the student is.
   */
  async localToday(): Promise<IsoDate> {
    const { data, error } = await this.service.from('profiles').select('timezone').eq('id', this.userId).maybeSingle();
    if (error) throw dbError('load timezone', error);
    return localDateIn(new Date().toISOString(), data?.timezone ?? 'UTC');
  }

  /**
   * Everything the planner scores on, in scoped reads. `replace` is the span
   * the plan rewrites — the whole week, or the one day planned again — and
   * `today` the first day work may land on. `additive` plans on top: nothing
   * in the span is replaceable, everything already there is work that stays.
   */
  async loadContext(
    weekStart: IsoDate,
    weekEnd: IsoDate,
    replace: { from: IsoDate; to: IsoDate; today: IsoDate; additive?: boolean } = {
      from: weekStart,
      to: weekEnd,
      today: weekStart,
    },
  ): Promise<PlanContext> {
    const [
      topicsResult,
      examsResult,
      linksResult,
      tasksResult,
      classResult,
      classExceptionsResult,
      sessionsResult,
      timerResult,
      looseTimerResult,
      profileResult,
      coursesResult,
      generalTopicsResult,
      removableResult,
    ] =
      await Promise.all([
        this.service
          .from('topics')
          .select(
            'id, title, course_id, week_number, position, ease_factor, repetitions, next_review_on, last_reviewed_at, has_advanced_material, loop_preserved_steps, loop_skipped_steps, loop_style, review_suppressed_until, course:courses!topics_course_fk(name, code, archived_at)',
          )
          .eq('user_id', this.userId)
          // "Dersin tanıtımı", "İşlenmedi" and hidden general topics stay out of weekly plans.
          .eq('in_study_cycle', true)
          .eq('not_covered', false)
          .eq('is_general', false)
          .limit(MAX_TOPICS),
        this.service
          .from('exams')
          .select('id, course_id, kind, title, exam_date')
          .eq('user_id', this.userId)
          .gte('exam_date', weekStart)
          .order('exam_date', { ascending: true }),
        this.service.from('exam_topics').select('exam_id, topic_id').eq('user_id', this.userId),
        this.loadAllTasks(),
        this.service
          .from('class_sessions')
          .select('id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until')
          .eq('user_id', this.userId),
        this.service
          .from('class_session_exceptions')
          .select('session_id, exception_date, cancelled')
          .eq('user_id', this.userId)
          .gte('exception_date', weekStart)
          .lte('exception_date', weekEnd),
        this.service
          .from('task_sessions')
          .select('task_id, started_at, minutes')
          .eq('user_id', this.userId)
          .gte('started_at', `${addDays(weekStart, -LOOKBACK_WEEKS * 7)}T00:00:00Z`)
          .not('minutes', 'is', null),
        // Focus Timer stretches filed under a task are measured work on it, like the stopwatch's.
        this.service
          .from('focus_sessions')
          .select('task_id, started_at, minutes')
          .eq('user_id', this.userId)
          .gte('started_at', `${addDays(weekStart, -LOOKBACK_WEEKS * 7)}T00:00:00Z`)
          .not('task_id', 'is', null),
        // Focus Timer stretches under a course or topic (no task) count as loose study; no-course time does not.
        this.service
          .from('focus_sessions')
          .select('started_at, minutes')
          .eq('user_id', this.userId)
          .gte('started_at', `${addDays(weekStart, -LOOKBACK_WEEKS * 7)}T00:00:00Z`)
          .is('task_id', null)
          .not('course_id', 'is', null),
        this.service
          .from('profiles')
          .select('blocked_weekdays, capacity_overrides, timezone, hidden_modules, study_style')
          .eq('id', this.userId)
          .maybeSingle(),
        this.service
          .from('courses')
          .select('id, name, code, term_start_date, general_study')
          .eq('user_id', this.userId)
          .is('archived_at', null),
        this.service.from('topics').select('id, course_id').eq('user_id', this.userId).eq('is_general', true),
        // The same definition apply_weekly_plan_run deletes by: what is planned
        // around here is exactly what applying removes. Adding removes nothing.
        replace.additive
          ? Promise.resolve({ data: [] as string[], error: null })
          : this.service.rpc('weekly_plan_removable_task_ids', {
              p_user_id: this.userId,
              p_from: replace.from,
              p_to: replace.to,
            }),
      ]);

    if (topicsResult.error) throw dbError('load topics', topicsResult.error);
    if (examsResult.error) throw dbError('load exams', examsResult.error);
    if (linksResult.error) throw dbError('load exam topics', linksResult.error);
    if (tasksResult.error) throw dbError('load tasks', tasksResult.error);
    if (classResult.error) throw dbError('load class schedule', classResult.error);
    if (classExceptionsResult.error) throw dbError('load class schedule exceptions', classExceptionsResult.error);
    if (sessionsResult.error) throw dbError('load study sessions', sessionsResult.error);
    if (timerResult.error) throw dbError('load focus timer sessions', timerResult.error);
    if (looseTimerResult.error) throw dbError('load loose focus timer sessions', looseTimerResult.error);
    if (profileResult.error) throw dbError('load profile', profileResult.error);
    if (coursesResult.error) throw dbError('load courses', coursesResult.error);
    if (generalTopicsResult.error) throw dbError('load general topics', generalTopicsResult.error);
    if (removableResult.error) throw dbError('load replaceable tasks', removableResult.error);

    const activeCourseIds = new Set(coursesResult.data.map((course) => course.id));
    const activeTopics = topicsResult.data.filter((t) => activeCourseIds.has(t.course_id));
    const activeExams = examsResult.data.filter((e) => activeCourseIds.has(e.course_id));
    const activeClassSessions: ScheduleBlock[] = classResult.data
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
    const classExceptions: ScheduleException[] = classExceptionsResult.data.map((ex) => ({
      sessionId: ex.session_id,
      exceptionDate: ex.exception_date,
      cancelled: ex.cancelled,
    }));

    const removableIds = RemovableIdsSchema.parse(removableResult.data ?? []);
    const removable = new Set(removableIds);

    const failures = new Map<string, number>();
    const completedSteps = new Map<string, Set<StudyStep>>();
    const openSteps = new Map<string, Set<StudyStep>>();
    const teacherMaterial = new Set<string>();
    const openReviews = new Set<string>();
    const recentFrom = addDays(weekStart, -RECENT_FAILURE_DAYS);

    // A container is only a frame: its steps carry the minutes, and the card
    // is counted once, on the container's day.
    const parentIds = new Set(
      tasksResult.data.flatMap((task) => (task.parent_task_id === null ? [] : [task.parent_task_id])),
    );
    const bookedMinutes: Record<IsoDate, number> = {};
    const bookedCards: Record<IsoDate, number> = {};
    const keptIds: string[] = [];
    /** Topics with plan work of the week that stays or is done: a course's one general sitting is not planned twice. */
    const plannedThisWeek = new Set<string>();

    for (const task of tasksResult.data) {
      // A task that is about to be replaced must not look like existing work.
      if (removable.has(task.id)) continue;
      if (task.source === 'ai_weekly_plan' && task.due_date >= weekStart && task.due_date <= weekEnd) plannedThisWeek.add(task.topic_id);

      const open = task.status === 'pending' || task.status === 'in_progress';
      const inRange = task.due_date >= replace.from && task.due_date <= replace.to;
      if (open && inRange && task.due_date >= replace.today) {
        if (task.parent_task_id === null) keptIds.push(task.id);
        if (task.parent_task_id === null) bookedCards[task.due_date] = (bookedCards[task.due_date] ?? 0) + 1;
        // Homework is booked by its deadline (commitments below), not by its day.
        const isCommitment = task.source === 'homework' || task.source === 'ai_attachment';
        if (!parentIds.has(task.id) && !isCommitment) {
          bookedMinutes[task.due_date] = (bookedMinutes[task.due_date] ?? 0) + (task.estimated_minutes ?? 0);
        }
      }

      if (task.status === 'failed' && task.due_date >= recentFrom) {
        failures.set(task.topic_id, (failures.get(task.topic_id) ?? 0) + 1);
      }
      // Material the student already has — a teacher's file or homework they
      // were set — stands in for the automation quiz on that topic.
      if (open && (task.source === 'ai_attachment' || task.source === 'homework')) {
        teacherMaterial.add(task.topic_id);
      }
      // A review waiting on the board, from the review job or an earlier plan.
      if (open && (task.source === 'spaced_repetition' || task.type === REVIEW_TASK_TYPE)) {
        openReviews.add(task.topic_id);
      }

      // Work counts for the step it does the job of, whatever kind of task it
      // is — finished or still waiting. Extra work, homework and a mixed set's
      // parts never reopen or fill the loop (loopStepsOf).
      const counted: readonly StudyStep[] =
        task.status === 'completed' || open
          ? loopStepsOf({ type: task.type, source: task.source, parentTaskId: task.parent_task_id, isExtra: task.is_extra })
          : [];
      if (counted.length === 0) continue;
      const bucket = task.status === 'completed' ? completedSteps : openSteps;
      const steps = bucket.get(task.topic_id) ?? new Set<StudyStep>();
      for (const step of counted) steps.add(step);
      bucket.set(task.topic_id, steps);
    }

    // What the student actually does, day by day, over the recent past — on
    // their own calendar, with their own numbers and closed days on top. The
    // app's capacity card runs the same function on the same rows.
    const timeZone = profileResult.data?.timezone ?? 'UTC';
    // MAS, read-only: finished deep work counts as productive time, and deep
    // work on the week's days comes off their study budget.
    const side = await readSideLoad(this.service, this.userId, {
      historyFrom: addDays(weekStart, -LOOKBACK_WEEKS * 7),
      from: weekStart,
      to: weekEnd,
      timeZone,
    });
    const dayChanges = await this.service
      .from('day_capacity_changes')
      .select(DAY_CAPACITY_SELECT)
      .eq('user_id', this.userId)
      .gte('day', weekStart)
      .lte('day', weekEnd)
      .order('created_at', { ascending: true });
    if (dayChanges.error) throw dbError('load day budgets', dayChanges.error);
    const weekDateBudgets = dateBudgets(toDayCapacityChanges(dayChanges.data as unknown as DayCapacityRow[]));
    const capacity = resolveCapacity({
      today: weekStart,
      sideWork: side.sideWork,
      finished: tasksResult.data.flatMap((task) =>
        task.status === 'completed' && task.completed_at
          ? [
              {
                taskId: task.id,
                parentTaskId: task.parent_task_id,
                finishedOn: localDateIn(task.completed_at, timeZone),
                estimatedMinutes: task.estimated_minutes,
              },
            ]
          : [],
      ),
      timed: [...(sessionsResult.data ?? []), ...(timerResult.data ?? [])].flatMap((session) =>
        session.minutes === null || session.task_id === null
          ? []
          : [{ taskId: session.task_id, startedOn: localDateIn(session.started_at, timeZone), minutes: session.minutes }],
      ),
      looseStudy: (looseTimerResult.data ?? []).map((session) => ({
        startedOn: localDateIn(session.started_at, timeZone),
        minutes: session.minutes,
      })),
      // "Pazarları hiç çalışamam" is a fact about the week, not a bad average.
      blockedWeekdays: (profileResult.data?.blocked_weekdays ?? []).filter((day) => day >= 1 && day <= 7),
      overrides: parseCapacityOverrides(profileResult.data?.capacity_overrides),
    });

    // The timetable: how busy each weekday is (attend=true blocks active this week,
    // including labs, training, work, other, minus cancelled exceptions), and which
    // days teach which course (course-linked lecture/recitation only).
    const classLoad: Record<number, number> = scheduleBusyMinutesByWeekday(
      activeClassSessions,
      classExceptions,
      weekStart,
    );
    const teachingDays = new Map<string, Set<number>>();
    for (const session of activeClassSessions) {
      if (!isTeachingSession(session) || session.courseId === null) continue;
      if (!isScheduleBlockInRange(session, weekStart, weekEnd)) continue;
      const days = teachingDays.get(session.courseId) ?? new Set<number>();
      days.add(session.weekday);
      teachingDays.set(session.courseId, days);
    }
    const courseClassDays: Record<string, number[]> = {};
    for (const [courseId, days] of teachingDays) courseClassDays[courseId] = [...days].sort((a, b) => a - b);

    // Homework still open and due inside the week: the plan must leave room
    // for it, or it will quietly plan over the student's deadlines.
    // A task with steps is only a container; its steps are the real work and
    // are counted in their own right.
    const commitments: PlanCommitment[] = tasksResult.data.flatMap((task) => {
      if (task.source !== 'homework' && task.source !== 'ai_attachment') return [];
      if (parentIds.has(task.id)) return [];
      if (task.status !== 'pending' && task.status !== 'in_progress') return [];
      if (task.due_date < weekStart || task.due_date > weekEnd) return [];

      const estimated = task.estimated_minutes ?? DEFAULT_HOMEWORK_MINUTES;
      const remaining =
        task.target_count === null || task.target_count === 0
          ? estimated
          : Math.round((estimated * Math.max(0, task.target_count - task.completed_count)) / task.target_count);
      if (remaining <= 0) return [];
      return [{ id: task.id, dueDate: task.due_date, startsOn: task.starts_on, remainingMinutes: remaining }];
    });

    const topicsByExam = new Map<string, string[]>();
    for (const link of linksResult.data) {
      topicsByExam.set(link.exam_id, [...(topicsByExam.get(link.exam_id) ?? []), link.topic_id]);
    }

    const courseLabel = (course: { name: string; code: string | null }) => course.code ?? course.name;

    // A course planned without topics: only while it really has none to study.
    const coursesWithTopics = new Set(activeTopics.map((topic) => topic.course_id));
    const generalTopicOf = new Map(generalTopicsResult.data.map((topic) => [topic.course_id, topic.id]));
    const generalCourses = coursesResult.data.flatMap((course): PlanGeneralCourse[] => {
      const topicId = generalTopicOf.get(course.id);
      if (!course.general_study || topicId === undefined) return [];
      if (coursesWithTopics.has(course.id) || plannedThisWeek.has(topicId)) return [];
      return [{ courseId: course.id, courseLabel: courseLabel(course), courseName: course.name, topicId }];
    });

    const preferences = preferencesOf(profileResult.data);
    return {
      reviewsOpen: isModuleOpen(preferences.hiddenModules, 'spaced_review'),
      studyStyle: preferences.studyStyle,
      generalCourses,
      classLoad,
      courseClassDays,
      capacity,
      dateBudgets: weekDateBudgets,
      commitments,
      courses: coursesResult.data.map((course) => ({ id: course.id, label: courseLabel(course), name: course.name })),
      removable: { ids: removableIds, tasks: await this.describeTasks(removableIds) },
      kept: keptIds.length,
      existing: await this.describeTasks(keptIds),
      booked: { minutesByDate: bookedMinutes, cardsByDate: bookedCards },
      sideReservedByDate: sideWorkReservations(side.tasks, weekStart, weekEnd),
      termStartByCourse: resolveTermStarts(
        coursesResult.data.map((course) => ({ id: course.id, termStartDate: course.term_start_date })),
      ),
      topics: activeTopics.map((t) => ({
        id: t.id,
        title: t.title,
        courseId: t.course_id,
        courseLabel: t.course.code ?? t.course.name,
        weekNumber: t.week_number,
        position: t.position,
        easeFactor: Number(t.ease_factor),
        repetitions: t.repetitions,
        nextReviewOn: t.next_review_on,
        lastReviewedAt: t.last_reviewed_at,
        completedSteps: loopStepState(completedSteps.get(t.id) ?? [], t.loop_preserved_steps).done,
        loopStyle: t.loop_style,
        skippedSteps: loopStepState(completedSteps.get(t.id) ?? [], t.loop_preserved_steps, t.loop_skipped_steps).skipped,
        openSteps: [...(openSteps.get(t.id) ?? [])],
        recentFailures: failures.get(t.id) ?? 0,
        hasAdvancedMaterial: t.has_advanced_material,
        hasTeacherMaterial: teacherMaterial.has(t.id),
        hasOpenReview: openReviews.has(t.id),
        reviewSuppressedUntil: t.review_suppressed_until,
      })),
      exams: activeExams.map((e) => ({
        id: e.id,
        courseId: e.course_id,
        kind: e.kind,
        title: e.title,
        examDate: e.exam_date,
        topicIds: topicsByExam.get(e.id) ?? [],
      })),
    };
  }

  /**
   * Every task the student has, page by page. A single request stops at a
   * thousand rows, and a term passes that — silently, which made finished
   * topics look untouched and planned them all over again.
   */
  private async loadAllTasks() {
    const rows = [];
    for (let page = 0; page < MAX_TASK_PAGES; page++) {
      const { data, error } = await this.service
        .from('tasks')
        .select(
          'id, topic_id, type, status, due_date, starts_on, source, target_count, completed_count, estimated_minutes, completed_at, parent_task_id, is_extra',
        )
        .eq('user_id', this.userId)
        .order('id', { ascending: true })
        .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
      if (error) return { data: null, error };
      rows.push(...data);
      if (data.length < PAGE_SIZE) break;
    }
    return { data: rows, error: null };
  }

  /**
   * Titles for the preview: what it replaces, and what it leaves standing.
   * When a container's steps are listed too, the container is only a frame
   * around them and is left out.
   */
  private async describeTasks(ids: readonly string[]): Promise<PlanRemovedTask[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.service
      .from('tasks')
      .select('id, title, due_date, parent_task_id, topic:topics!tasks_topic_fk(course:courses!topics_course_fk(name, code))')
      .eq('user_id', this.userId)
      .in('id', [...ids])
      .order('due_date', { ascending: true });
    if (error) throw dbError('load replaceable task titles', error);

    const frames = new Set(data.flatMap((task) => (task.parent_task_id === null ? [] : [task.parent_task_id])));
    return data
      .filter((task) => !frames.has(task.id))
      .map((task) => ({
        title: task.title,
        dueDate: task.due_date,
        courseLabel: task.topic.course.code ?? task.topic.course.name,
      }));
  }

  /** What the student asked of every week, oldest first; unreadable rows are skipped. */
  async loadStandingDirectives(): Promise<StandingDirective[]> {
    const { data, error } = await this.service
      .from('plan_standing_directives')
      .select('id, label, directives')
      .eq('user_id', this.userId)
      .order('created_at', { ascending: true });
    if (error) throw dbError('load standing directives', error);
    return data.flatMap((row) => {
      const directives = readDirectives(row.directives);
      return directives ? [{ id: row.id, label: row.label, directives }] : [];
    });
  }

  /** Records a plan as a preview: nothing on the board changes until it is applied (Faz 2b · 6.2: previews never expire). */
  async createRun(run: NewRun): Promise<string> {
    const { data, error } = await this.service
      .from('weekly_plan_runs')
      .insert({
        user_id: this.userId,
        week_start: run.weekStart,
        week_end: run.weekEnd,
        day: run.day,
        mode: run.mode,
        source: run.source,
        status: 'preview',
        request_text: run.requestText,
        directives: run.directives satisfies Json,
        interpretation: run.interpretation satisfies Json,
        standing: run.standing satisfies Json,
        plan: run.plan satisfies Json,
        expected_removals: run.expectedRemovals,
        summary: run.summary satisfies Json,
      })
      .select('id')
      .single();
    if (error) throw dbError('record plan run', error);
    return data.id;
  }

  /**
   * A preview keeps its tasks: one from before Aralıklı tekrar was turned off
   * may still hold reviews, and applying it would put them on the board.
   */
  private async refuseClosedReviews(runId: string): Promise<void> {
    const { hiddenModules } = await readPreferences(this.service, this.userId);
    if (isModuleOpen(hiddenModules, 'spaced_review')) return;
    const { data, error } = await this.service
      .from('weekly_plan_runs')
      .select('plan')
      .eq('id', runId)
      .eq('user_id', this.userId)
      .maybeSingle();
    if (error) throw dbError('load plan run', error);
    const planned = Array.isArray(data?.plan) ? (data.plan as { type?: unknown }[]) : [];
    if (planned.some((task) => task.type === 'spaced_review')) {
      throw new HttpError('conflict', 'Önizlemeden sonra “Aralıklı tekrar”ı kapattın; bu planda tekrar görevleri var. Planı yeniden önizle.');
    }
  }

  /**
   * Writes a previewed run. A preview made against a week that has changed
   * since — a task ticked, another plan applied — is refused, never forced.
   */
  async applyRun(runId: string): Promise<{ deleted: number; inserted: number }> {
    await this.refuseClosedReviews(runId);
    const { data, error } = await this.service.rpc('apply_weekly_plan_run', {
      p_user_id: this.userId,
      p_run_id: runId,
    });
    if (error) {
      if (/plan_stale/.test(error.message)) {
        throw new HttpError(
          'conflict',
          'Önizlemeden sonra hafta değişti (bir görev işaretlendi ya da başka bir plan uygulandı). Planı yeniden önizle.',
          { cause: error },
        );
      }
      if (/plan_expired|plan_not_preview|plan_not_found/.test(error.message)) {
        throw new HttpError('conflict', 'Bu önizleme artık uygulanabilir değil ya da zaten uygulandı. Planı yeniden önizle.', {
          cause: error,
        });
      }
      if (/too many standing directives/.test(error.message)) {
        throw new HttpError('conflict', 'En fazla 20 kalıcı talimat tutulabiliyor; önce eskilerden birini sil.', {
          cause: error,
        });
      }
      throw dbError('apply weekly plan', error);
    }

    const parsed = ApplyResultSchema.safeParse(data);
    if (!parsed.success) throw dbError('apply weekly plan (result)', parsed.error);
    return parsed.data;
  }
}
