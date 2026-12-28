import type { IsoDate, StudyStep, TaskStatus, TaskType } from '@contracts/enums.contract';
import type { ProgressCourse } from '@domain/progress';
import { isStudyStyle, type StudyStyle } from '@domain/study-style';
import { effectiveLoopSteps, loopFinishedOn, loopStepsOf } from '@domain/study-loop';
import { BaseRepository } from '@shared/api/repository';
import { addDays, localDateOf } from '@shared/lib/date';

const PAGE_SIZE = 1000;
const MAX_TASK_PAGES = 20;
const RECENT_FAILURE_DAYS = 30;

interface FinishedTaskRow {
  topic_id: string;
  type: TaskType;
  status: TaskStatus;
  due_date: IsoDate;
  completed_at: string | null;
  completed_count: number;
  correct_count: number | null;
  source: string;
  parent_task_id: string | null;
  is_extra: boolean;
}

export interface ProgressCourseWithExam extends ProgressCourse {
  nextExamId: string | null;
}

export class ProgressRepository extends BaseRepository {
  /** @param studyStyle the student's own: it says which steps finish a topic. */
  async loadCourses(today: IsoDate, studyStyle: StudyStyle): Promise<ProgressCourseWithExam[]> {
    const [topics, tasks, exams, links, mistakes] = await Promise.all([
      this.execute(
        'progress.topics',
        this.db
          .from('topics')
          .select(
            'id, course_id, title, ease_factor, repetitions, next_review_on, loop_preserved_steps, loop_style, course:courses!topics_course_fk!inner(id, name, code)',
          )
          .eq('in_study_cycle', true)
          // In the database, not after it: archived courses must not use up the limit.
          .is('course.archived_at', null)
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

      // Only a finished task makes a loop step (a failed one never did); extra
      // work, homework and a mixed set's parts make none.
      const done =
        task.status === 'completed'
          ? loopStepsOf({ type: task.type, source: task.source, parentTaskId: task.parent_task_id, isExtra: task.is_extra })
          : [];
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

    return this.assembleCourses({
      studyStyle,
      topics,
      exams,
      links,
      mistakes,
      stepsByTopic,
      firstDoneOn,
      failures,
      latestScored,
      accuracyByCourse,
    });
  }

  private assembleCourses({
    studyStyle,
    topics,
    exams,
    links,
    mistakes,
    stepsByTopic,
    firstDoneOn,
    failures,
    latestScored,
    accuracyByCourse,
  }: {
    studyStyle: StudyStyle;
    topics: {
      id: string;
      course_id: string;
      title: string;
      ease_factor: number;
      repetitions: number;
      next_review_on: IsoDate | null;
      loop_preserved_steps: string[];
      loop_style: string | null;
      course: { id: string; name: string; code: string | null };
    }[];
    exams: { id: string; course_id: string; title: string; exam_date: IsoDate }[];
    links: { exam_id: string; topic_id: string }[];
    mistakes: { topic_id: string }[];
    stepsByTopic: Map<string, Set<StudyStep>>;
    firstDoneOn: Map<string, Map<StudyStep, IsoDate>>;
    failures: Map<string, number>;
    latestScored: Map<string, { at: string; accuracy: number }>;
    accuracyByCourse: Map<string, { correct: number; attempted: number }>;
  }): ProgressCourseWithExam[] {
    const openMistakes = new Map<string, number>();
    for (const row of mistakes) openMistakes.set(row.topic_id, (openMistakes.get(row.topic_id) ?? 0) + 1);

    const topicsByExam = new Map<string, string[]>();
    for (const link of links) {
      topicsByExam.set(link.exam_id, [...(topicsByExam.get(link.exam_id) ?? []), link.topic_id]);
    }

    const nextExamByCourse = new Map<string, { id: string; title: string; date: IsoDate; topicIds: string[] }>();
    for (const exam of exams) {
      if (nextExamByCourse.has(exam.course_id)) continue;
      nextExamByCourse.set(exam.course_id, {
        id: exam.id,
        title: exam.title,
        date: exam.exam_date,
        topicIds: topicsByExam.get(exam.id) ?? [],
      });
    }

    const byCourse = new Map<string, ProgressCourseWithExam>();
    for (const topic of topics) {
      const loopStyle = isStudyStyle(topic.loop_style) ? topic.loop_style : null;
      const next = nextExamByCourse.get(topic.course_id) ?? null;
      const course = byCourse.get(topic.course_id) ?? {
        courseId: topic.course_id,
        // "Termodinamik · MAK201": the name the student knows, the code beside it.
        courseLabel: topic.course.code ? `${topic.course.name} · ${topic.course.code}` : topic.course.name,
        topics: [],
        nextExam: next ? { title: next.title, date: next.date, topicIds: next.topicIds } : null,
        nextExamId: next?.id ?? null,
        accuracy: accuracyByCourse.get(topic.course_id) ?? null,
      };
      byCourse.set(topic.course_id, {
        ...course,
        topics: [
          ...course.topics,
          {
            id: topic.id,
            completedSteps: [...effectiveLoopSteps(stepsByTopic.get(topic.id) ?? [], topic.loop_preserved_steps)],
            finishedOn: loopFinishedOn(firstDoneOn.get(topic.id) ?? new Map(), studyStyle, loopStyle),
            loopStyle,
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

  private async loadFinishedAndFailed(): Promise<FinishedTaskRow[]> {
    const rows: FinishedTaskRow[] = [];
    for (let page = 0; page < MAX_TASK_PAGES; page++) {
      const data = await this.execute(
        'progress.tasks',
        this.db
          .from('tasks')
          .select('topic_id, type, status, due_date, completed_at, completed_count, correct_count, source, parent_task_id, is_extra')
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

