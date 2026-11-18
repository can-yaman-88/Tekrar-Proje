import type { IsoDate, StudyStep, TaskStatus, TaskType } from '@contracts/enums.contract';
import type { ProgressCourse } from '@domain/progress';
import { loopFinishedOn, stepsDoneBy } from '@domain/study-loop';
import { BaseRepository } from '@shared/api/repository';
import { addDays, localDateOf } from '@shared/lib/date';

/** PostgREST returns at most this many rows per request; a term's tasks need several. */
const PAGE_SIZE = 1000;
const MAX_TASK_PAGES = 20;
/** Failures older than this say nothing about readiness — the exam screen's rule. */
const RECENT_FAILURE_DAYS = 30;

interface FinishedTaskRow {
  topic_id: string;
  type: TaskType;
  status: TaskStatus;
  due_date: IsoDate;
  completed_at: string | null;
  completed_count: number;
  correct_count: number | null;
}

/**
 * Everything the trajectory screen needs, in scoped reads.
 *
 * The heavy lifting is in `@domain/progress`; this only gathers rows and turns
 * task history into "which steps of this topic are done, when was its loop
 * first finished, and how did its last scored work go".
 */
export class ProgressRepository extends BaseRepository {
  async loadCourses(today: IsoDate): Promise<ProgressCourse[]> {
    const [topics, tasks, exams, links, mistakes] = await Promise.all([
      this.execute(
        'progress.topics',
        this.db
          .from('topics')
          .select(
            'id, course_id, title, ease_factor, repetitions, next_review_on, course:courses!topics_course_fk(id, name, code)',
          )
          // A course is finished when its study topics are; an introduction week never would be.
          .eq('in_study_cycle', true)
          .limit(400),
      ),
      this.loadFinishedAndFailed(),
      this.execute(
        'progress.exams',
        this.db
          .from('exams')
          .select('id, course_id, title, exam_date, kind')
          .gte('exam_date', today)
          .in('kind', ['midterm', 'final', 'other'])
          .order('exam_date', { ascending: true }),
      ),
      this.execute('progress.examTopics', this.db.from('exam_topics').select('exam_id, topic_id')),
      this.execute('progress.openMistakes', this.db.from('topic_mistakes').select('topic_id').is('resolved_at', null)),
    ]);

    const stepsByTopic = new Map<string, Set<StudyStep>>();
    /** The first day each step of a topic was done; the loop's finish is read from these. */
    const firstDoneOn = new Map<string, Map<StudyStep, IsoDate>>();
    const failures = new Map<string, number>();
    const latestScored = new Map<string, { at: string; accuracy: number }>();
    const accuracyByCourse = new Map<string, { correct: number; attempted: number }>();
    const courseOfTopic = new Map(topics.map((topic) => [topic.id, topic.course_id]));
    const recentFrom = addDays(today, -RECENT_FAILURE_DAYS);

    for (const task of tasks) {
      if (task.status === 'failed') {
        if (task.due_date >= recentFrom) failures.set(task.topic_id, (failures.get(task.topic_id) ?? 0) + 1);
        continue;
      }

      if (task.correct_count !== null && task.completed_count > 0) {
        const courseId = courseOfTopic.get(task.topic_id);
        if (courseId) {
          const current = accuracyByCourse.get(courseId) ?? { correct: 0, attempted: 0 };
          current.correct += task.correct_count;
          current.attempted += task.completed_count;
          accuracyByCourse.set(courseId, current);
        }
        const scored = latestScored.get(task.topic_id);
        if (task.completed_at !== null && (!scored || task.completed_at > scored.at)) {
          latestScored.set(task.topic_id, {
            at: task.completed_at,
            accuracy: Math.min(1, task.correct_count / task.completed_count),
          });
        }
      }

      // Finished work counts for the step it did the job of, whatever its type.
      const done = stepsDoneBy(task.type);
      if (done.length === 0) continue;
      const steps = stepsByTopic.get(task.topic_id) ?? new Set<StudyStep>();
      const first = firstDoneOn.get(task.topic_id) ?? new Map<StudyStep, IsoDate>();
      const day = task.completed_at ? localDateOf(task.completed_at) : null;
      for (const step of done) {
        steps.add(step);
        const earlier = first.get(step);
        if (day !== null && (earlier === undefined || day < earlier)) first.set(step, day);
      }
      stepsByTopic.set(task.topic_id, steps);
      firstDoneOn.set(task.topic_id, first);
    }

    const openMistakes = new Map<string, number>();
    for (const row of mistakes) openMistakes.set(row.topic_id, (openMistakes.get(row.topic_id) ?? 0) + 1);

    const topicsByExam = new Map<string, string[]>();
    for (const link of links) {
      topicsByExam.set(link.exam_id, [...(topicsByExam.get(link.exam_id) ?? []), link.topic_id]);
    }

    const nextExamByCourse = new Map<string, { title: string; date: IsoDate; topicIds: string[] }>();
    for (const exam of exams) {
      if (nextExamByCourse.has(exam.course_id)) continue; // already the earliest
      nextExamByCourse.set(exam.course_id, {
        title: exam.title,
        date: exam.exam_date,
        topicIds: topicsByExam.get(exam.id) ?? [],
      });
    }

    const byCourse = new Map<string, ProgressCourse>();
    for (const topic of topics) {
      const course = byCourse.get(topic.course_id) ?? {
        courseId: topic.course_id,
        courseLabel: topic.course.code ?? topic.course.name,
        topics: [],
        nextExam: nextExamByCourse.get(topic.course_id) ?? null,
        accuracy: accuracyByCourse.get(topic.course_id) ?? null,
      };
      byCourse.set(topic.course_id, {
        ...course,
        topics: [
          ...course.topics,
          {
            id: topic.id,
            completedSteps: [...(stepsByTopic.get(topic.id) ?? [])],
            // The day the loop was first finished. It used to be the day of the
            // topic's latest step, so a review last week made a topic finished
            // a month ago count towards this week's pace.
            finishedOn: loopFinishedOn(firstDoneOn.get(topic.id) ?? new Map()),
            easeFactor: Number(topic.ease_factor),
            repetitions: topic.repetitions,
            nextReviewOn: topic.next_review_on,
            recentFailures: failures.get(topic.id) ?? 0,
            lastAccuracy: latestScored.get(topic.id)?.accuracy ?? null,
            openMistakes: openMistakes.get(topic.id) ?? 0,
          },
        ],
      });
    }

    return [...byCourse.values()].sort((a, b) => a.courseLabel.localeCompare(b.courseLabel, 'tr'));
  }

  /**
   * Every finished or failed task, page by page. One request stops at a
   * thousand rows, silently: a term passes that, and finished topics would
   * drop out of the count without a word.
   */
  private async loadFinishedAndFailed(): Promise<FinishedTaskRow[]> {
    const rows: FinishedTaskRow[] = [];
    for (let page = 0; page < MAX_TASK_PAGES; page++) {
      const data = await this.execute(
        'progress.tasks',
        this.db
          .from('tasks')
          .select('topic_id, type, status, due_date, completed_at, completed_count, correct_count')
          .in('status', ['completed', 'failed'])
          .order('id', { ascending: true })
          .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1),
      );
      rows.push(...data);
      if (data.length < PAGE_SIZE) break;
    }
    return rows;
  }
}

export const progressRepository = new ProgressRepository();
