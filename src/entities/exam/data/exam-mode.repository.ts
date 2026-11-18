import type { IsoDate, StudyStep, TaskType } from '@contracts/enums.contract';
import { stepsDoneBy } from '@domain/study-loop';
import { toCourseRef } from '@entities/course';
import { BaseRepository } from '@shared/api/repository';
import type { Json } from '@shared/api/supabase';
import type { Exam } from '../domain/exam';

/** Failures older than this say nothing about today's readiness. */
const RECENT_FAILURE_DAYS = 30;

export interface ExamModeTopic {
  id: string;
  title: string;
  /** Syllabus place: equal-risk topics are planned in this order, never by name. */
  weekNumber: number | null;
  position: number;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewOn: IsoDate | null;
  completedSteps: StudyStep[];
  recentFailures: number;
  /** Right over attempted on the latest scored task, 0–1. */
  lastAccuracy: number | null;
  openMistakes: number;
}

export interface ExamModeContext {
  exam: Exam & { outcome: number | null; outcomeNote: string | null; reviewedAt: string | null };
  topics: ExamModeTopic[];
  /** Minutes other open work already holds on each day before the exam. */
  committedByDate: Record<IsoDate, number>;
  /** Cram tasks already created for this exam, and how many are still open. */
  cramTasks: { total: number; open: number };
}

export interface CramTaskInput {
  /** Chosen on the device when a step has to point at it (a mixed set). */
  id?: string;
  /** The set this step belongs to; it must be in the same call. */
  parent_id?: string | null;
  topic_id: string;
  type: TaskType;
  title: string;
  instructions: string;
  target_count: number | null;
  estimated_minutes: number;
  due_date: IsoDate;
}

export class ExamModeRepository extends BaseRepository {
  /** Everything the exam screen needs: the exam, its topics, and their state. */
  async loadContext(examId: string, today: IsoDate): Promise<ExamModeContext> {
    const examRow = await this.execute(
      'exam_mode.exam',
      this.db
        .from('exams')
        .select(
          'id, kind, title, exam_date, start_time, outcome, outcome_note, reviewed_at, course:courses!exams_course_fk(id, name, code, color_hex)',
        )
        .eq('id', examId)
        .single(),
    );

    const links = await this.execute(
      'exam_mode.topicLinks',
      this.db.from('exam_topics').select('topic_id').eq('exam_id', examId),
    );
    const topicIds = links.map((link) => link.topic_id);

    const topicRows =
      topicIds.length === 0
        ? []
        : await this.execute(
            'exam_mode.topics',
            this.db
              .from('topics')
              .select('id, title, week_number, position, ease_factor, interval_days, repetitions, next_review_on')
              .in('id', topicIds)
              // On the exam's weeks but nothing to study: no sprint work, no readiness score.
              .eq('in_study_cycle', true),
          );

    // Tasks serve two purposes here: which steps are done, and what the sprint
    // has already created. Both come from one read.
    const none = '00000000-0000-0000-0000-000000000000';
    const [taskRows, mistakeRows, windowRows] = await Promise.all([
      this.execute(
        'exam_mode.tasks',
        this.db
          .from('tasks')
          .select('id, topic_id, type, status, due_date, source, origin_exam_id, correct_count, completed_count, completed_at')
          .or(`topic_id.in.(${topicIds.length > 0 ? topicIds.join(',') : none}),origin_exam_id.eq.${examId}`),
      ),
      this.execute(
        'exam_mode.openMistakes',
        this.db
          .from('topic_mistakes')
          .select('topic_id')
          .in('topic_id', topicIds.length > 0 ? topicIds : [none])
          .is('resolved_at', null),
      ),
      // Everything else already on the days before the exam, any course.
      this.execute(
        'exam_mode.windowTasks',
        this.db
          .from('tasks')
          .select('id, parent_task_id, due_date, estimated_minutes, source, origin_exam_id')
          .in('status', ['pending', 'in_progress'])
          .gte('due_date', today)
          .lt('due_date', examRow.exam_date),
      ),
    ]);

    const openMistakes = new Map<string, number>();
    for (const row of mistakeRows) openMistakes.set(row.topic_id, (openMistakes.get(row.topic_id) ?? 0) + 1);

    // This exam's own sprint tasks are what a new plan replaces, so they are
    // not "other work"; a container's steps carry its minutes.
    const parents = new Set(windowRows.flatMap((row) => (row.parent_task_id === null ? [] : [row.parent_task_id])));
    const committedByDate: Record<IsoDate, number> = {};
    for (const row of windowRows) {
      if (row.source === 'exam_cram' && row.origin_exam_id === examId) continue;
      if (parents.has(row.id)) continue;
      committedByDate[row.due_date] = (committedByDate[row.due_date] ?? 0) + (row.estimated_minutes ?? 0);
    }

    const recentFrom = new Date(Date.parse(`${today}T00:00:00Z`) - RECENT_FAILURE_DAYS * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const completed = new Map<string, Set<StudyStep>>();
    const failures = new Map<string, number>();
    const latestScored = new Map<string, { at: string; accuracy: number }>();
    let cramTotal = 0;
    let cramOpen = 0;

    for (const task of taskRows) {
      if (task.origin_exam_id === examId && task.source === 'exam_cram') {
        cramTotal += 1;
        if (task.status === 'pending' || task.status === 'in_progress') cramOpen += 1;
      }
      if (!topicIds.includes(task.topic_id)) continue;
      if (task.status === 'failed' && task.due_date >= recentFrom) {
        failures.set(task.topic_id, (failures.get(task.topic_id) ?? 0) + 1);
      }
      if (task.status !== 'completed') continue;
      // Finished work counts for the step it did the job of, whatever its type.
      const steps = completed.get(task.topic_id) ?? new Set<StudyStep>();
      for (const step of stepsDoneBy(task.type)) steps.add(step);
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

    return {
      exam: {
        id: examRow.id,
        kind: examRow.kind,
        title: examRow.title,
        examDate: examRow.exam_date,
        startTime: examRow.start_time,
        course: toCourseRef(examRow.course),
        topicCount: topicIds.length,
        outcome: examRow.outcome,
        outcomeNote: examRow.outcome_note,
        reviewedAt: examRow.reviewed_at,
      },
      topics: topicRows.map((row) => ({
        id: row.id,
        title: row.title,
        weekNumber: row.week_number,
        position: row.position,
        easeFactor: Number(row.ease_factor),
        intervalDays: row.interval_days,
        repetitions: row.repetitions,
        nextReviewOn: row.next_review_on,
        completedSteps: [...(completed.get(row.id) ?? [])],
        recentFailures: failures.get(row.id) ?? 0,
        lastAccuracy: latestScored.get(row.id)?.accuracy ?? null,
        openMistakes: openMistakes.get(row.id) ?? 0,
      })),
      committedByDate,
      cramTasks: { total: cramTotal, open: cramOpen },
    };
  }

  /** Replaces this exam's untouched sprint tasks with the current plan. */
  async applyCramPlan(
    examId: string,
    tasks: readonly CramTaskInput[],
  ): Promise<{ deleted: number; inserted: number; steps: number }> {
    const result = await this.execute(
      'exam_mode.applyCramPlan',
      this.db.rpc('apply_exam_cram_plan', { p_exam_id: examId, p_tasks: tasks as unknown as Json }),
    );
    const payload = result as { deleted?: number; inserted?: number; steps?: number } | null;
    return { deleted: payload?.deleted ?? 0, inserted: payload?.inserted ?? 0, steps: payload?.steps ?? 0 };
  }

  /**
   * Sends what the student said — how it went, which topics hurt. The review
   * schedule that follows from it is worked out in the database, not here.
   */
  async applyRetro(
    examId: string,
    outcome: number,
    note: string | null,
    flaggedTopicIds: readonly string[],
  ): Promise<{ topicsUpdated: number; tasksClosed: number }> {
    const result = await this.execute(
      'exam_mode.applyRetro',
      this.db.rpc('apply_exam_retro', {
        p_exam_id: examId,
        p_outcome: outcome,
        // Generated RPC arg types carry no nullability; the function itself takes
        // null for "no note", which is the common case.
        p_note: note as string,
        p_flagged_topic_ids: [...flaggedTopicIds],
      }),
    );
    const payload = result as { topics_updated?: number; tasks_closed?: number } | null;
    return { topicsUpdated: payload?.topics_updated ?? 0, tasksClosed: payload?.tasks_closed ?? 0 };
  }
}

export const examModeRepository = new ExamModeRepository();
