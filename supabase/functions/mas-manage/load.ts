// What the MAS command box reads, all as the student (RLS): their MAS lists,
// and — read-only — the study side's coming week. Nothing here writes; the
// glass-wall test fails the build if a study table is ever written from MAS.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { type RadarCategory, RadarCategorySchema } from '../_shared/contracts/mas.contract.ts';
import { addDays } from '../_shared/domain/dates.ts';
import { type DistributionSlot, handleMonths, milestoneProgress, monthEndOf, monthStartOf } from '../_shared/domain/mas-goals.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { EXAM_DAYS, type MasContext, type MasContextGoal, type MasContextMilestone, STUDY_DAYS } from './assist.ts';
import type { BreakdownContext, MilestoneTasksContext } from './plan.ts';
import type { ScratchContext } from './scratch.ts';

const MAX_PROJECTS = 30;
const MAX_OPEN_TASKS = 80;
const MAX_RADAR = 15;
const MAX_STUDY_TASKS = 60;
const MAX_GOALS = 12;

const GOAL_STATUSES = new Set(['active', 'completed', 'archived']);
const MILESTONE_STATUSES = new Set(['pending', 'active', 'completed']);
const TASK_STATUSES = new Set(['todo', 'done', 'skipped']);

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

/**
 * This month's and next month's goals (M1…) and their milestones (W1…), each
 * with the minutes its linked tasks hold. A database without the goals
 * migration yet reads as no goals: the command box still answers.
 */
export async function loadGoals(user: TypedClient, today: IsoDate): Promise<{ goals: MasContextGoal[]; milestones: MasContextMilestone[] }> {
  const [first, second] = handleMonths(today);
  const goals = await user
    .from('mas_monthly_goals')
    .select('id, month_date, created_at, status, title, project_id, target_total_minutes, project:mas_projects!mas_monthly_goals_project_fk(title)')
    .gte('month_date', first)
    .lte('month_date', second)
    .neq('status', 'archived')
    .order('month_date', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(MAX_GOALS);
  if (goals.error) {
    console.warn(JSON.stringify({ event: 'mas_goals_unavailable', code: goals.error.code, message: goals.error.message }));
    return { goals: [], milestones: [] };
  }
  const goalIds = goals.data.map((goal) => goal.id);
  if (goalIds.length === 0) return { goals: [], milestones: [] };

  const weeks = await user
    .from('mas_weekly_milestones')
    .select('id, monthly_goal_id, week_number, week_start, week_end, title, allocated_minutes, is_exam_week, exam_summary, status')
    .in('monthly_goal_id', goalIds)
    .order('week_start', { ascending: true });
  if (weeks.error) throw dbError('load milestones', weeks.error);
  const weekIds = weeks.data.map((week) => week.id);
  const linked = weekIds.length
    ? await user.from('mas_tasks').select('milestone_id, status, estimated_minutes').in('milestone_id', weekIds).limit(2000)
    : null;
  if (linked?.error) throw dbError('load milestone tasks', linked.error);
  const linkedTasks = (linked?.data ?? []).flatMap((task) =>
    TASK_STATUSES.has(task.status)
      ? [{ milestoneId: task.milestone_id, status: task.status as 'todo' | 'done' | 'skipped', estimatedMinutes: task.estimated_minutes }]
      : [],
  );

  return {
    goals: goals.data.map((goal) => ({
      id: goal.id,
      monthDate: goal.month_date,
      createdAt: goal.created_at,
      status: (GOAL_STATUSES.has(goal.status) ? goal.status : 'active') as MasContextGoal['status'],
      title: goal.title,
      projectId: goal.project_id,
      projectTitle: goal.project?.title ?? null,
      targetTotalMinutes: goal.target_total_minutes,
    })),
    milestones: weeks.data.map((week) => {
      const status = (MILESTONE_STATUSES.has(week.status) ? week.status : 'pending') as MasContextMilestone['status'];
      const progress = milestoneProgress({ id: week.id, allocatedMinutes: week.allocated_minutes, status }, linkedTasks);
      return {
        id: week.id,
        goalId: week.monthly_goal_id,
        weekNumber: week.week_number,
        weekStart: week.week_start,
        weekEnd: week.week_end,
        title: week.title,
        allocatedMinutes: week.allocated_minutes,
        isExamWeek: week.is_exam_week,
        examSummary: week.exam_summary,
        status,
        doneMinutes: progress.doneMinutes,
        plannedMinutes: progress.plannedMinutes,
      };
    }),
  };
}

export async function loadMasContext(user: TypedClient, today: IsoDate): Promise<MasContext> {
  const studyEnd = addDays(today, STUDY_DAYS - 1);
  const [projects, tasks, radar, study, exams, plan] = await Promise.all([
    user.from('mas_projects').select('id, title, status').neq('status', 'completed').order('created_at').limit(MAX_PROJECTS),
    user
      .from('mas_tasks')
      .select('id, title, project_id, scheduled_date, estimated_minutes, consumes_capacity')
      .eq('status', 'todo')
      .order('scheduled_date', { ascending: true, nullsFirst: false })
      .limit(MAX_OPEN_TASKS),
    user
      .from('mas_inbox_radar')
      .select('id, category, subject, ai_summary')
      .eq('triage_status', 'pending')
      .order('received_at', { ascending: false })
      .limit(MAX_RADAR),
    // Study side, read-only.
    user
      .from('tasks')
      .select('id, title, due_date, estimated_minutes, parent_task_id, topic:topics!tasks_topic_fk(title, course:courses!topics_course_fk(name, code))')
      .in('status', ['pending', 'in_progress'])
      .gte('due_date', today)
      .lte('due_date', studyEnd)
      .order('due_date', { ascending: true })
      .limit(MAX_STUDY_TASKS * 2),
    user
      .from('exams')
      .select('id, title, exam_date, course:courses!exams_course_fk(name, code)')
      .gte('exam_date', today)
      .lte('exam_date', addDays(today, EXAM_DAYS))
      .order('exam_date', { ascending: true })
      .limit(20),
    loadGoals(user, today),
  ]);
  if (projects.error) throw dbError('load MAS projects', projects.error);
  if (tasks.error) throw dbError('load MAS tasks', tasks.error);
  if (radar.error) throw dbError('load radar', radar.error);
  if (study.error) throw dbError('load study tasks', study.error);
  if (exams.error) throw dbError('load exams', exams.error);

  const openByProject = new Map<string, number>();
  for (const task of tasks.data) {
    if (task.project_id) openByProject.set(task.project_id, (openByProject.get(task.project_id) ?? 0) + 1);
  }
  // A group task is only a frame: its steps carry the minutes.
  const containers = new Set(study.data.flatMap((task) => (task.parent_task_id ? [task.parent_task_id] : [])));
  const courseLabel = (course: { name: string; code: string | null }) => course.code ?? course.name;

  return {
    today,
    projects: projects.data.map((project) => ({
      id: project.id,
      title: project.title,
      status: project.status as 'active' | 'paused' | 'completed',
      openTasks: openByProject.get(project.id) ?? 0,
    })),
    // Open tasks from a week ago on, plus the undated ones.
    openTasks: tasks.data
      .filter((task) => task.scheduled_date === null || task.scheduled_date >= addDays(today, -7))
      .map((task) => ({
        id: task.id,
        title: task.title,
        scheduledDate: task.scheduled_date,
        projectId: task.project_id,
        estimatedMinutes: task.estimated_minutes,
        consumesCapacity: task.consumes_capacity,
      })),
    radar: radar.data.flatMap((alert) => {
      const category = RadarCategorySchema.safeParse(alert.category);
      return category.success
        ? [{ id: alert.id, category: category.data as RadarCategory, subject: alert.subject, summary: alert.ai_summary }]
        : [];
    }),
    studyTasks: study.data
      .filter((task) => !containers.has(task.id))
      .slice(0, MAX_STUDY_TASKS)
      .map((task) => ({
        id: task.id,
        title: task.title,
        dueDate: task.due_date,
        estimatedMinutes: task.estimated_minutes,
        course: courseLabel(task.topic.course),
        topic: task.topic.title,
      })),
    exams: exams.data.map((exam) => ({
      id: exam.id,
      title: exam.title,
      examDate: exam.exam_date,
      course: courseLabel(exam.course),
    })),
    goals: plan.goals,
    milestones: plan.milestones,
  };
}

const courseName = (course: { name: string; code: string | null }) => course.code ?? course.name;

/** "4 haftaya böl": the month's exams and study load (read-only), and the MAS deep work already on its days. */
export async function loadBreakdownContext(
  user: TypedClient,
  body: { today: IsoDate; monthDate: IsoDate; title: string; description: string | null; projectId: string | null; targetMinutes: number },
): Promise<BreakdownContext> {
  const start = monthStartOf(body.monthDate);
  const end = monthEndOf(body.monthDate);
  const [project, exams, study, deep] = await Promise.all([
    body.projectId ? user.from('mas_projects').select('title, status, paused_until').eq('id', body.projectId).maybeSingle() : null,
    // Study side, read-only.
    user
      .from('exams')
      .select('exam_date, title, course:courses!exams_course_fk(name, code)')
      .gte('exam_date', start)
      .lte('exam_date', end)
      .order('exam_date', { ascending: true })
      .limit(40),
    user
      .from('tasks')
      .select('id, due_date, estimated_minutes, parent_task_id')
      .in('status', ['pending', 'in_progress'])
      .gte('due_date', start)
      .lte('due_date', end)
      .limit(600),
    user
      .from('mas_tasks')
      .select('scheduled_date, estimated_minutes')
      .eq('consumes_capacity', true)
      .neq('status', 'skipped')
      .gte('scheduled_date', start)
      .lte('scheduled_date', end)
      .limit(600),
  ]);
  if (project?.error) throw dbError('load MAS project', project.error);
  if (body.projectId && !project?.data) throw new HttpError('not_found', 'Proje bulunamadı.');
  if (exams.error) throw dbError('load exams', exams.error);
  if (study.error) throw dbError('load study tasks', study.error);
  if (deep.error) throw dbError('load MAS tasks', deep.error);

  // A group task is only a frame: its steps carry the minutes.
  const containers = new Set(study.data.flatMap((task) => (task.parent_task_id ? [task.parent_task_id] : [])));
  return {
    today: body.today,
    monthDate: start,
    title: body.title,
    description: body.description,
    projectTitle: project?.data?.title ?? null,
    pausedUntil: project?.data?.status === 'paused' ? (project.data.paused_until ?? null) : null,
    targetMinutes: body.targetMinutes,
    exams: exams.data.map((exam) => ({ date: exam.exam_date, label: `${courseName(exam.course)} — ${exam.title}` })),
    studyDue: study.data
      .filter((task) => !containers.has(task.id))
      .map((task) => ({ date: task.due_date, minutes: task.estimated_minutes ?? 30 })),
    masDeep: deep.data.flatMap((task) => (task.scheduled_date ? [{ date: task.scheduled_date, minutes: task.estimated_minutes }] : [])),
  };
}

/** "Günlere dağıt": the milestone, its goal and project, and the tasks it already has. */
export async function loadMilestoneTasksContext(
  user: TypedClient,
  body: { today: IsoDate; milestoneId: string; slots: DistributionSlot[] },
): Promise<MilestoneTasksContext> {
  const [milestone, existing] = await Promise.all([
    user
      .from('mas_weekly_milestones')
      .select(
        'title, focus_note, week_number, week_start, week_end, exam_summary, ' +
          'goal:mas_monthly_goals!mas_weekly_milestones_goal_fk(title, description, project:mas_projects!mas_monthly_goals_project_fk(title))',
      )
      .eq('id', body.milestoneId)
      .maybeSingle(),
    user.from('mas_tasks').select('title').eq('milestone_id', body.milestoneId).neq('status', 'skipped').limit(20),
  ]);
  if (milestone.error) throw dbError('load milestone', milestone.error);
  if (!milestone.data) throw new HttpError('not_found', 'Kilometre taşı bulunamadı.');
  if (existing.error) throw dbError('load milestone tasks', existing.error);
  const week = milestone.data as unknown as {
    title: string;
    focus_note: string | null;
    week_number: number;
    week_start: IsoDate;
    week_end: IsoDate;
    exam_summary: string | null;
    goal: { title: string; description: string | null; project: { title: string } | null };
  };
  return {
    today: body.today,
    milestone: {
      title: week.title,
      focusNote: week.focus_note,
      weekNumber: week.week_number,
      weekStart: week.week_start,
      weekEnd: week.week_end,
      examSummary: week.exam_summary,
    },
    goal: { title: week.goal.title, description: week.goal.description },
    projectTitle: week.goal.project?.title ?? null,
    existing: existing.data.map((task) => task.title),
    slots: body.slots,
  };
}

const MAX_SCRATCH_PAGES = 40;
const MAX_SCRATCH_EXISTING = 120;

/** "Notlardan görev çıkar": the project, its pages (numbered for the model) and the tasks it already has. */
export async function loadScratchContext(
  user: TypedClient,
  body: { today: IsoDate; projectId: string; text: string },
): Promise<ScratchContext> {
  const [project, pages, existing] = await Promise.all([
    user.from('mas_projects').select('title').eq('id', body.projectId).maybeSingle(),
    user
      .from('mas_project_pages')
      .select('id, title, status')
      .eq('project_id', body.projectId)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(MAX_SCRATCH_PAGES),
    user
      .from('mas_tasks')
      .select('title')
      .eq('project_id', body.projectId)
      .neq('status', 'skipped')
      .order('created_at', { ascending: false })
      .limit(MAX_SCRATCH_EXISTING),
  ]);
  if (project.error) throw dbError('load MAS project', project.error);
  if (!project.data) throw new HttpError('not_found', 'Proje bulunamadı.');
  if (pages.error) throw dbError('load project pages', pages.error);
  if (existing.error) throw dbError('load project tasks', existing.error);
  return {
    today: body.today,
    projectTitle: project.data.title,
    pages: pages.data.map((page) => ({ id: page.id, title: page.title, done: page.status === 'done' })),
    existing: existing.data.map((task) => task.title),
    text: body.text,
  };
}
