import type { StudyStep } from '@contracts/enums.contract';
import { effectiveLoopSteps, loopStepsOf } from '@domain/study-loop';
import { isStudyStyle } from '@domain/study-style';
import { BaseRepository } from '@shared/api/repository';
import { fromPostgrestError } from '@shared/lib/errors';
import { z } from 'zod';
import type { Topic } from '../domain/topic';

const StudyCycleChangeSchema = z.object({
  topics: z.number().int(),
  tasks_removed: z.number().int(),
  tasks_kept: z.number().int(),
});

/** What switching topics in or out of the loop did. */
export interface StudyCycleChange {
  topics: number;
  /** Untouched generated tasks deleted with the switch. */
  tasksRemoved: number;
  /** Open tasks on those topics that stay: the student's own, or already started. */
  tasksKept: number;
}

const TopicBatchSchema = z.object({ created_ids: z.array(z.string()).default([]) });

/** A topic typed or pasted by the student. */
export interface NewTopic {
  title: string;
  weekNumber: number | null;
}

/** What can be changed of a topic by hand; a field left out stays as it is. */
export interface TopicPatch {
  title?: string;
  weekNumber?: number | null;
}

const TOPIC_SELECT =
  'id, course_id, title, week_number, position, ease_factor, interval_days, repetitions, next_review_on, last_reviewed_at, has_advanced_material, in_study_cycle, chapter, not_covered, loop_style';

export interface RadarTopic extends Topic {
  courseLabel: string;
}

/** One topic with what its screen needs to say which course it belongs to. */
export interface TopicDetail extends RadarTopic {
  courseName: string;
  /** The study steps that are done: on every task of the topic, and those kept from a finished task that was removed. */
  completedSteps: readonly StudyStep[];
}

/** Pre-concept briefing + exact 3 pre-questions + optional student answers (4.1). */
export interface TopicBriefing {
  topicId: string;
  markdown: string;
  preQuestions: string[];
  answers: string[];
  updatedAt: string;
}

type TopicRecord = {
  id: string;
  course_id: string;
  title: string;
  week_number: number | null;
  position: number;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_on: string | null;
  last_reviewed_at: string | null;
  has_advanced_material: boolean;
  in_study_cycle: boolean;
  chapter?: string | null;
  not_covered?: boolean;
  loop_style?: string | null;
};

type Rollup = { open: number; failed: number; solved: number };

const toTopic = (row: TopicRecord, counts: Rollup = { open: 0, failed: 0, solved: 0 }): Topic => ({
  id: row.id,
  courseId: row.course_id,
  title: row.title,
  weekNumber: row.week_number,
  position: row.position,
  easeFactor: Number(row.ease_factor),
  repetitions: row.repetitions,
  intervalDays: row.interval_days,
  nextReviewOn: row.next_review_on,
  lastReviewedAt: row.last_reviewed_at,
  hasAdvancedMaterial: row.has_advanced_material,
  inStudyCycle: row.in_study_cycle,
  chapter: row.chapter ?? null,
  notCovered: row.not_covered ?? false,
  loopStyle: isStudyStyle(row.loop_style) ? row.loop_style : null,
  openTasks: counts.open,
  failedTasks: counts.failed,
  solvedProblems: counts.solved,
});


function rollupTasks(tasks: readonly { topic_id: string; status: string; completed_count: number }[]): Map<string, Rollup> {
  const rollup = new Map<string, Rollup>();
  for (const task of tasks) {
    const current = rollup.get(task.topic_id) ?? { open: 0, failed: 0, solved: 0 };
    if (task.status === 'pending' || task.status === 'in_progress') current.open++;
    if (task.status === 'failed') current.failed++;
    current.solved += task.completed_count;
    rollup.set(task.topic_id, current);
  }
  return rollup;
}

export class TopicRepository extends BaseRepository {
  /** Every topic in the study loop with a review date or a weakness signal, across all courses. */
  async listReviewRadar(): Promise<RadarTopic[]> {
    const rows = await this.execute(
      'topics.listReviewRadar',
      this.db
        .from('topics')
        .select(`${TOPIC_SELECT}, course:courses!topics_course_fk(name, code, archived_at)`)
        .eq('in_study_cycle', true)
        .eq('is_general', false)
        .eq('not_covered', false)
        .order('next_review_on', { ascending: true, nullsFirst: false })
        .order('week_number', { ascending: true, nullsFirst: false })
        .order('position', { ascending: true })
        .limit(200),

    );
    const active = rows.filter((row) => !row.course.archived_at);
    if (active.length === 0) return [];

    const tasks = await this.execute(
      'topics.radarRollups',
      this.db
        .from('tasks')
        .select('topic_id, status, completed_count')
        .in(
          'topic_id',
          active.map((r) => r.id),
        ),
    );

    const rollup = rollupTasks(tasks);
    return active.map((row) => ({
      ...toTopic(row, rollup.get(row.id)),
      courseLabel: row.course.code ?? row.course.name,
    }));
  }

  /** One topic, for its own screen: the schedule, the course, the rollups. */
  async getDetail(topicId: string): Promise<TopicDetail> {
    const row = await this.execute(
      'topics.getDetail',
      this.db
        .from('topics')
        .select(`${TOPIC_SELECT}, loop_preserved_steps, course:courses!topics_course_fk(name, code)`)
        .eq('id', topicId)
        .single(),
    );
    const tasks = await this.execute(
      'topics.detailRollups',
      this.db
        .from('tasks')
        .select('topic_id, status, completed_count, type, source, parent_task_id, is_extra')
        .eq('topic_id', topicId),
    );
    const done = tasks
      .filter((task) => task.status === 'completed')
      .flatMap((task) => loopStepsOf({ type: task.type, source: task.source, parentTaskId: task.parent_task_id, isExtra: task.is_extra }));
    return {
      ...toTopic(row, rollupTasks(tasks).get(row.id)),
      courseLabel: row.course.code ?? row.course.name,
      courseName: row.course.name,
      completedSteps: [...effectiveLoopSteps(done, row.loop_preserved_steps)],
    };
  }

  /** Topics of one course, in syllabus order (week + position), each with its task rollups. */
  async listForCourse(courseId: string): Promise<Topic[]> {
    const rows = await this.execute(
      'topics.listForCourse',
      this.db
        .from('topics')
        .select(TOPIC_SELECT)
        .eq('course_id', courseId)
        .eq('is_general', false)
        .order('week_number', { ascending: true, nullsFirst: false })
        .order('position', { ascending: true }),
    );
    if (rows.length === 0) return [];

    const tasks = await this.execute(
      'topics.rollups',
      this.db
        .from('tasks')
        .select('topic_id, status, completed_count')
        .in(
          'topic_id',
          rows.map((r) => r.id),
        ),
    );

    const rollup = rollupTasks(tasks);
    return rows.map((row) => toTopic(row, rollup.get(row.id)));
  }

  /**
   * Topics added, changed or deleted by hand, through the same undoable batch
   * the assistant uses: each one can be taken back in Geçmiş.
   */
  async addToCourse(courseId: string, topics: readonly NewTopic[]): Promise<string[]> {
    if (topics.length === 0) return [];
    const result = await this.execute(
      'topics.addToCourse',
      this.db.rpc('apply_topic_course_batch', {
        p_kind: 'manage_topics',
        p_label: topics.length === 1 ? `"${topics[0]?.title ?? ''}" konusu eklendi` : `${topics.length} konu eklendi`,
        p_actor: 'student',
        p_ops: { create: topics.map((topic) => ({ course_id: courseId, title: topic.title, week_number: topic.weekNumber })) },
      }),
    );
    const parsed = TopicBatchSchema.safeParse(result);
    return parsed.success ? parsed.data.created_ids : [];
  }

  async updateByHand(topicId: string, patch: TopicPatch, title: string): Promise<void> {
    await this.execute(
      'topics.updateByHand',
      this.db.rpc('apply_topic_course_batch', {
        p_kind: 'manage_topics',
        p_label: `"${title}" konusu düzenlendi`,
        p_actor: 'student',
        p_ops: {
          update: [
            {
              topic_id: topicId,
              ...(patch.title === undefined ? {} : { title: patch.title }),
              ...(patch.weekNumber === undefined ? {} : { week_number: patch.weekNumber }),
            },
          ],
        },
      }),
    );
  }

  /** Deleting a topic takes its tasks and reviews with it; undoing the batch brings them back. */
  async removeMany(topicIds: readonly string[], label: string): Promise<void> {
    if (topicIds.length === 0) return;
    await this.execute(
      'topics.removeMany',
      this.db.rpc('apply_topic_course_batch', {
        p_kind: 'manage_topics',
        p_label: label,
        p_actor: 'student',
        p_ops: { delete: [...topicIds] },
      }),
    );
  }

  /** The course's hidden "Genel" topic, made on first use: where a task without a topic hangs. */
  async generalTopicOf(courseId: string): Promise<string> {
    return this.execute('topics.generalTopicOf', this.db.rpc('course_general_topic', { p_course_id: courseId }));
  }

  /** "Elimde bu konudan zor sorular var" — the switch that unlocks advanced work. */
  async setAdvancedMaterial(topicId: string, hasAdvancedMaterial: boolean): Promise<void> {
    await this.execute(
      'topics.setAdvancedMaterial',
      this.db
        .from('topics')
        .update({ has_advanced_material: hasAdvancedMaterial })
        .eq('id', topicId)
        .select('id')
        .single(),
    );
  }

  /**
   * Puts topics in or out of the study loop. Taking them out also deletes the
   * work the app made for them that nobody has touched; what stays is counted.
   */
  async setInStudyCycle(topicIds: readonly string[], inStudyCycle: boolean): Promise<StudyCycleChange> {
    const result = await this.execute(
      'topics.setInStudyCycle',
      this.db.rpc('set_topics_in_study_cycle', { p_topic_ids: [...topicIds], p_in_cycle: inStudyCycle }),
    );
    const parsed = StudyCycleChangeSchema.safeParse(result);
    if (!parsed.success) return { topics: topicIds.length, tasksRemoved: 0, tasksKept: 0 };
    return {
      topics: parsed.data.topics,
      tasksRemoved: parsed.data.tasks_removed,
      tasksKept: parsed.data.tasks_kept,
    };
  }

  /** Pre-concept study briefing for one topic, or null when none has been written yet. */
  async getBriefing(topicId: string): Promise<TopicBriefing | null> {
    const { data, error } = await this.db
      .from('topic_briefings')
      .select('topic_id, markdown, pre_questions, answers, updated_at')
      .eq('topic_id', topicId)
      .maybeSingle();
    if (error?.code === '42P01') return null;
    if (error) throw fromPostgrestError(error, 'topic_briefings.get');
    if (!data) return null;
    return {
      topicId: data.topic_id,
      markdown: data.markdown,
      preQuestions: data.pre_questions,
      answers: data.answers.length === 3 ? data.answers : [0, 1, 2].map((i) => data.answers[i] ?? ''),
      updatedAt: data.updated_at,
    };
  }

  /** Saves the student's optional answers to the 3 pre-questions on the Feynman task. */
  async saveBriefingAnswers(topicId: string, answers: readonly string[]): Promise<void> {
    const normalized = [0, 1, 2].map((i) => (answers[i] ?? '').trim().slice(0, 1000));
    await this.execute(
      'topic_briefings.saveAnswers',
      this.db
        .from('topic_briefings')
        .update({ answers: normalized })
        .eq('topic_id', topicId)
        .select('topic_id')
        .single(),
    );
  }
}

export const topicRepository = new TopicRepository();

