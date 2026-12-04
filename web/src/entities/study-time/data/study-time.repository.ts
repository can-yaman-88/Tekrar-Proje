import { BaseRepository } from '@shared/api/repository';
import { addDays } from '@shared/lib/date';
import type { StudyEntry, StudySource } from '../domain/study-time';

/** PostgREST caps a single response at 1000 rows; page until a short page arrives. */
const PAGE_SIZE = 1000;

const TASK_SESSION_SELECT =
  'id, task_id, started_at, ended_at, minutes, task:tasks!task_sessions_task_fk!inner(title, topic_id, topic:topics!tasks_topic_fk!inner(id, title, course_id, course:courses!topics_course_fk!inner(id, name, code)))';

const FOCUS_SESSION_SELECT =
  'id, started_at, ended_at, minutes, origin, course_id, topic_id, task_id, topic:topics!focus_sessions_topic_fk(id, title), course:courses!focus_sessions_course_fk(id, name, code), task:tasks!focus_sessions_task_fk(title)';

type Scope = { from: string; to?: string } | { courseId: string } | { topicId: string };

const labelOf = (course: { name: string; code: string | null }): string => course.code ?? course.name;

/** Local midnight on `day` as an ISO instant so UTC+ zones do not drop after-midnight sessions. */
const localDayStart = (day: string): string => {
  const parsed = new Date(`${day}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? `${day}T00:00:00` : parsed.toISOString();
};

async function readAllPages<T>(fetchPage: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await fetchPage(offset, offset + PAGE_SIZE - 1);
    all.push(...page);
    if (page.length < PAGE_SIZE) return all;
  }
}

/**
 * Study time from all clocks, in one shape: Tekrar's task stopwatch
 * (task_sessions, through the task to its topic and course) and Focus Timer /
 * manual entries (focus_sessions, with optional course, topic and task).
 */
export class StudyTimeRepository extends BaseRepository {
  async list(scope: Scope): Promise<StudyEntry[]> {
    const [tasks, timer] = await Promise.all([this.listTaskTime(scope), this.listTimerTime(scope)]);
    return [...tasks, ...timer].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private async listTaskTime(scope: Scope): Promise<StudyEntry[]> {
    const rows = await readAllPages((from, to) => {
      let query = this.db
        .from('task_sessions')
        .select(TASK_SESSION_SELECT)
        .not('minutes', 'is', null)
        .gt('minutes', 0);
      if ('from' in scope) {
        query = query.gte('started_at', localDayStart(scope.from));
        if (scope.to !== undefined) query = query.lt('started_at', localDayStart(addDays(scope.to, 1)));
      }
      if ('courseId' in scope) query = query.eq('task.topic.course_id', scope.courseId);
      if ('topicId' in scope) query = query.eq('task.topic_id', scope.topicId);
      return this.execute(
        'study_time.tasks',
        query.order('started_at', { ascending: false }).order('id', { ascending: false }).range(from, to),
      );
    });

    return rows.flatMap((row) => {
      const topic = row.task?.topic;
      if (!row.task || !topic?.course || row.minutes === null) return [];
      return [
        {
          id: `task:${row.id}`,
          source: 'task' as const,
          startedAt: row.started_at,
          endedAt: row.ended_at,
          minutes: row.minutes,
          courseId: topic.course.id,
          courseLabel: labelOf(topic.course),
          topicId: topic.id,
          topicTitle: topic.title,
          taskId: row.task_id,
          taskTitle: row.task.title,
        },
      ];
    });
  }

  private async listTimerTime(scope: Scope): Promise<StudyEntry[]> {
    const rows = await readAllPages((from, to) => {
      let query = this.db.from('focus_sessions').select(FOCUS_SESSION_SELECT);
      if ('from' in scope) {
        query = query.gte('started_at', localDayStart(scope.from));
        if (scope.to !== undefined) query = query.lt('started_at', localDayStart(addDays(scope.to, 1)));
      }
      if ('courseId' in scope) query = query.eq('course_id', scope.courseId);
      if ('topicId' in scope) query = query.eq('topic_id', scope.topicId);
      return this.execute(
        'study_time.timer',
        query.order('started_at', { ascending: false }).order('id', { ascending: false }).range(from, to),
      );
    });

    return rows.map((row) => {
      const source: StudySource = row.origin === 'tekrar' ? 'entry' : 'timer';
      return {
        id: `${source}:${row.id}`,
        source,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        minutes: row.minutes,
        courseId: row.course?.id ?? null,
        courseLabel: row.course ? labelOf(row.course) : null,
        topicId: row.topic?.id ?? null,
        topicTitle: row.topic?.title ?? null,
        taskId: row.task_id,
        taskTitle: row.task?.title ?? null,
      };
    });
  }
}

export const studyTimeRepository = new StudyTimeRepository();
