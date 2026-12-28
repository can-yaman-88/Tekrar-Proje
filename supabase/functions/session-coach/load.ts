// What the coach reads, always with the student's own client (RLS): the task,
// its topic and — for the briefing — what the topic cost them before.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { type DebriefCause, DebriefCauseSchema } from '../_shared/contracts/session-coach.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import { countOverruns } from '../_shared/domain/session-coach.ts';
import { isStudyStyle, ORIGINAL_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { CoachContext, CoachTask } from './coach.ts';

/** How far back earlier timing counts. */
const OVERRUN_LOOKBACK_DAYS = 60;
const MAX_TOPIC_TASKS = 300;

const dbError = (what: string, cause: unknown) => new HttpError('internal', `Database error during ${what}.`, { cause });

export interface CoachBase {
  task: CoachTask;
  topic: CoachContext['topic'];
  studyStyle: StudyStyle;
}

/** The task (or step), the group it belongs to and its topic. 404 when it is not the student's. */
export async function loadTask(client: TypedClient, taskId: string): Promise<CoachBase> {
  // Row level security leaves the client one profile to read: the student's own.
  const [{ data: task, error }, profile] = await Promise.all([
    client
      .from('tasks')
      .select(
        'id, title, type, source, instructions, estimated_minutes, parent_task_id, topic:topics!tasks_topic_fk(id, title, course:courses!topics_course_fk(name, code))',
      )
      .eq('id', taskId)
      .maybeSingle(),
    client.from('profiles').select('study_style').maybeSingle(),
  ]);
  if (error) throw dbError('load task', error);
  if (profile.error) throw dbError('load study style', profile.error);
  if (!task) throw new HttpError('not_found', 'Görev bulunamadı.');

  let groupTitle: string | null = null;
  if (task.parent_task_id) {
    const { data: parent, error: parentError } = await client.from('tasks').select('title').eq('id', task.parent_task_id).maybeSingle();
    if (parentError) throw dbError('load group', parentError);
    groupTitle = parent?.title ?? null;
  }
  const course = task.topic.course;
  return {
    task: {
      id: task.id,
      title: task.title,
      type: task.type,
      source: task.source,
      instructions: task.instructions,
      estimate: task.estimated_minutes,
      measured: 0,
      groupTitle,
    },
    topic: { id: task.topic.id, title: task.topic.title, course: course.code ? `${course.code} ${course.name}` : course.name },
    studyStyle: isStudyStyle(profile.data?.study_style) ? profile.data.study_style : ORIGINAL_STYLE,
  };
}

const cutoff = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

/** Postgres' "undefined table": a database from before session_debriefs. */
const UNDEFINED_TABLE = '42P01';

/** Everything the briefing reads about the topic. */
export async function loadBriefingContext(client: TypedClient, taskId: string): Promise<CoachContext> {
  const base = await loadTask(client, taskId);
  const topicId = base.topic.id;

  const [mistakes, reviews, notes, topicTasks] = await Promise.all([
    client
      .from('topic_mistakes')
      .select('id, body, concept, correction')
      .eq('topic_id', topicId)
      .is('resolved_at', null)
      .order('created_at', { ascending: false })
      .limit(5),
    client
      .from('topic_review_events')
      .select('reviewed_on, quality, confidence, correct_count, attempted_count')
      .eq('topic_id', topicId)
      .order('reviewed_on', { ascending: false })
      .limit(5),
    client
      .from('session_debriefs')
      .select('local_date, body, cause, estimate_minutes, actual_minutes, task:tasks!session_debriefs_task_fk(title)')
      .eq('topic_id', topicId)
      .order('created_at', { ascending: false })
      .limit(4),
    client.from('tasks').select('id, estimated_minutes, parent_task_id').eq('topic_id', topicId).limit(MAX_TOPIC_TASKS),
  ]);
  if (mistakes.error) throw dbError('load mistakes', mistakes.error);
  if (reviews.error) throw dbError('load reviews', reviews.error);
  if (notes.error && notes.error.code !== UNDEFINED_TABLE) throw dbError('load notes', notes.error);
  if (topicTasks.error) throw dbError('load topic tasks', topicTasks.error);

  // Measured time on the topic's tasks, both clocks.
  const ids = (topicTasks.data ?? []).map((task) => task.id);
  const minutesByTask = new Map<string, number>();
  if (ids.length > 0) {
    const since = cutoff(OVERRUN_LOOKBACK_DAYS);
    const [stopwatch, timer] = await Promise.all([
      client.from('task_sessions').select('task_id, minutes').in('task_id', ids).gte('started_at', since).not('minutes', 'is', null),
      client.from('focus_sessions').select('task_id, minutes').in('task_id', ids).gte('started_at', since),
    ]);
    if (stopwatch.error) throw dbError('load sessions', stopwatch.error);
    if (timer.error) throw dbError('load focus sessions', timer.error);
    for (const row of [...stopwatch.data, ...timer.data]) {
      if (row.task_id === null || row.minutes === null) continue;
      minutesByTask.set(row.task_id, (minutesByTask.get(row.task_id) ?? 0) + row.minutes);
    }
  }
  // A container's time is its steps'; the task about to start is not history yet.
  const containers = new Set((topicTasks.data ?? []).flatMap((task) => (task.parent_task_id ? [task.parent_task_id] : [])));
  const overruns = countOverruns(
    (topicTasks.data ?? [])
      .filter((task) => task.id !== taskId && !containers.has(task.id) && (minutesByTask.get(task.id) ?? 0) > 0)
      .map((task) => ({ estimate: task.estimated_minutes, minutes: minutesByTask.get(task.id) ?? 0 })),
  );

  return {
    task: { ...base.task, measured: minutesByTask.get(taskId) ?? 0 },
    topic: base.topic,
    studyStyle: base.studyStyle,
    mistakes: mistakes.data.map((row) => ({ id: row.id, body: row.body, concept: row.concept, correction: row.correction })),
    reviews: reviews.data.map((row) => ({
      on: row.reviewed_on as IsoDate,
      quality: row.quality,
      confidence: row.confidence,
      correct: row.correct_count,
      attempted: row.attempted_count,
    })),
    notes: (notes.error ? [] : notes.data).map((row) => ({
      on: row.local_date as IsoDate,
      body: row.body,
      cause: (DebriefCauseSchema.safeParse(row.cause).data ?? null) as DebriefCause | null,
      estimate: row.estimate_minutes,
      actual: row.actual_minutes,
      taskTitle: row.task?.title ?? null,
    })),
    overruns,
  };
}
