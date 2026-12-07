import type { IsoDate } from '@contracts/enums.contract';
import {
  GmailConnectResponseSchema,
  GmailExchangeResponseSchema,
  GmailScanResponseSchema,
  GmailStatusResponseSchema,
  MAS_GOAL_DESCRIPTION_MAX,
  MAS_GOAL_TITLE_MAX,
  MAS_MILESTONE_NOTE_MAX,
  MAS_MILESTONE_TITLE_MAX,
  MAS_NOTE_MAX,
  MAS_PROJECT_TITLE_MAX,
  MAS_STRATEGY_NOTE_MAX,
  MAS_TITLE_MAX,
  MAS_ANCHOR_MAX,
  MAS_LINK_LABEL_MAX,
  MAS_PAGE_BODY_MAX,
  MAS_PAGE_TITLE_MAX,
  MAS_SCRATCHPAD_MAX,
  MAS_INTENTION_MAX,
  MAS_REFLECTION_MAX,
  MasAssistResponseSchema,
  MasBreakdownResponseSchema,
  MasMilestoneTasksResponseSchema,
  MasScratchTasksResponseSchema,
  type MasLinkKind,
  type MasPageStatus,
  type MasScratchTasksResponse,
  type GmailScanResponse,
  type GmailStatusResponse,
  type MasAssistResponse,
  type MasBreakdownResponse,
  type MasGoalStatus,
  type MasMilestoneStatus,
  type MasMilestoneTasksResponse,
  type MasPlannedWeek,
  type MasProjectStatus,
  type MasSourceKind,
  type MasTaskStatus,
  type RadarCategory,
  type RadarTriageStatus,
} from '@contracts/mas.contract';
import { clampMasMinutes } from '@domain/mas';
import { clampPriority, cleanChecklist, readChecklist, timeOfDay } from '@domain/mas-day';
import { invokeEdgeFunction, type TablesUpdate } from '@shared/api/supabase';
import { BaseRepository } from '@shared/api/repository';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import type { PostgrestError } from '@supabase/supabase-js';
import type {
  ClosedDay,
  FrozenTask,
  GmailLink,
  MasDayPlan,
  MasDayPlanChanges,
  MasRoutine,
  MasRoutineChanges,
  NewMasRoutine,
  MasGoal,
  MasLinkChanges,
  MasPageChanges,
  MasProjectLink,
  MasProjectPage,
  MasProjectPageDetail,
  MasWorkSession,
  NewMasLink,
  NewMasPage,
  RunningMasSession,
  MasGoalChanges,
  MasMilestone,
  MasMilestoneChanges,
  MasProject,
  MasProjectChanges,
  MasProjectStats,
  MasTask,
  MasTaskChanges,
  NewMasProject,
  NewMasTask,
  RadarAlert,
} from '../domain/mas';

/** Postgres' "undefined table" and PostgREST's "no such table in the schema cache". */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);
const NEEDS_DB_PUSH = 'MAS için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';
/** Postgres' "undefined column": a database that has MAS but not its monthly goals yet. */
const MISSING_COLUMN = new Set(['42703', 'PGRST204']);
/** False on a database without the MAS tables (db push pending); null until the first read. */
let masReady: boolean | null = null;
export const masTablesReady = (): boolean | null => masReady;
/** False on a database with MAS but without its monthly goals (the later db push pending). */
let goalsReady: boolean | null = null;
export const masGoalsReady = (): boolean | null => goalsReady;
/** False on a database without the project workshop (pages, links, the stopwatch: db push pending). */
let workshopReady: boolean | null = null;
export const masWorkshopReady = (): boolean | null => workshopReady;
/** False on a database without Günüm (times, routines, day plans: db push pending). */
let plannerReady: boolean | null = null;
export const masPlannerReady = (): boolean | null => plannerReady;
const NEEDS_PLANNER_PUSH = 'Günüm için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';
const newStepId = (): string => crypto.randomUUID().slice(0, 8);
const NEEDS_WORKSHOP_PUSH = 'Proje sayfaları için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';

const BASE_TASK_COLUMNS =
  'id, project_id, title, note, scheduled_date, due_date, estimated_minutes, consumes_capacity, status, completed_at, source_kind, source_radar_id, created_at';
const GOAL_TASK_COLUMNS = `${BASE_TASK_COLUMNS}, milestone_id`;
const WORKSHOP_TASK_COLUMNS = `${GOAL_TASK_COLUMNS}, page_id`;
const TASK_COLUMNS = `${WORKSHOP_TASK_COLUMNS}, start_time, priority, checklist, routine_id, routine_date`;
const ROUTINE_COLUMNS =
  'id, project_id, title, note, weekdays, start_time, estimated_minutes, consumes_capacity, priority, checklist, starts_on, ends_on, active, created_at';

const BASE_PROJECT_COLUMNS = 'id, title, status, color, created_at';
const PROJECT_COLUMNS = `${BASE_PROJECT_COLUMNS}, anchor_last, anchor_next, anchor_updated_at, paused_until`;
const PAGE_COLUMNS = 'id, project_id, title, status, position, created_at, updated_at';
const SESSION_COLUMNS = 'id, task_id, project_id, started_at, ended_at, minutes';

const GOAL_COLUMNS =
  'id, project_id, month_date, title, description, target_total_minutes, status, strategy_note, created_at, ' +
  'milestones:mas_weekly_milestones!mas_weekly_milestones_goal_fk(id, week_number, week_start, week_end, title, focus_note, weight_percent, allocated_minutes, is_exam_week, exam_summary, status)';

interface MilestoneRow {
  id: string;
  week_number: number;
  week_start: string;
  week_end: string;
  title: string;
  focus_note: string | null;
  weight_percent: number;
  allocated_minutes: number;
  is_exam_week: boolean;
  exam_summary: string | null;
  status: string;
}

interface GoalRow {
  id: string;
  project_id: string | null;
  month_date: string;
  title: string;
  description: string | null;
  target_total_minutes: number;
  status: string;
  strategy_note: string | null;
  created_at: string;
  milestones: MilestoneRow[] | null;
}

const GOAL_STATUSES: readonly MasGoalStatus[] = ['active', 'completed', 'archived'];
const MILESTONE_STATUSES: readonly MasMilestoneStatus[] = ['pending', 'active', 'completed'];

function toGoal(row: GoalRow): MasGoal {
  return {
    id: row.id,
    projectId: row.project_id,
    monthDate: row.month_date,
    title: row.title,
    description: row.description,
    targetTotalMinutes: row.target_total_minutes,
    status: GOAL_STATUSES.includes(row.status as MasGoalStatus) ? (row.status as MasGoalStatus) : 'active',
    strategyNote: row.strategy_note,
    createdAt: row.created_at,
    milestones: (row.milestones ?? [])
      .filter((week) => week.week_number >= 1 && week.week_number <= 4)
      .map(
        (week): MasMilestone => ({
          id: week.id,
          goalId: row.id,
          weekNumber: week.week_number as MasMilestone['weekNumber'],
          weekStart: week.week_start,
          weekEnd: week.week_end,
          title: week.title,
          focusNote: week.focus_note,
          weightPercent: week.weight_percent,
          allocatedMinutes: week.allocated_minutes,
          isExamWeek: week.is_exam_week,
          examSummary: week.exam_summary,
          status: MILESTONE_STATUSES.includes(week.status as MasMilestoneStatus) ? (week.status as MasMilestoneStatus) : 'pending',
        }),
      )
      .sort((a, b) => a.weekNumber - b.weekNumber),
  };
}

/** A goal and its four weeks, as save_monthly_goal_plan takes them. */
export interface GoalPlanInput {
  id: string;
  monthDate: IsoDate;
  title: string;
  description: string | null;
  projectId: string | null;
  targetMinutes: number;
  /** Null keeps the note already stored. */
  strategyNote: string | null;
  /** Null saves the goal alone, its weeks untouched. */
  weeks: readonly MasPlannedWeek[] | null;
}

/** A task "Günlere dağıt" writes, under the id the app chose. */
export interface MilestoneTaskInput {
  id: string;
  title: string;
  scheduledDate: IsoDate;
  estimatedMinutes: number;
}

interface TaskRow {
  id: string;
  project_id: string | null;
  title: string;
  note: string | null;
  scheduled_date: string | null;
  due_date: string | null;
  estimated_minutes: number;
  consumes_capacity: boolean;
  status: string;
  completed_at: string | null;
  source_kind: string;
  source_radar_id: string | null;
  created_at: string;
  milestone_id?: string | null;
  page_id?: string | null;
  start_time?: string | null;
  priority?: number;
  checklist?: unknown;
  routine_id?: string | null;
  routine_date?: string | null;
}

interface RoutineRow {
  id: string;
  project_id: string | null;
  title: string;
  note: string | null;
  weekdays: number[];
  start_time: string | null;
  estimated_minutes: number;
  consumes_capacity: boolean;
  priority: number;
  checklist: unknown;
  starts_on: string;
  ends_on: string | null;
  active: boolean;
  created_at: string;
}

const toRoutine = (row: RoutineRow): MasRoutine => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  note: row.note,
  weekdays: [...row.weekdays].sort((a, b) => a - b),
  startTime: timeOfDay(row.start_time),
  estimatedMinutes: row.estimated_minutes,
  consumesCapacity: row.consumes_capacity,
  priority: clampPriority(row.priority),
  checklist: readChecklist(row.checklist),
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  active: row.active,
  createdAt: row.created_at,
});

interface ProjectRow {
  id: string;
  title: string;
  status: string;
  color: string | null;
  created_at: string;
  anchor_last?: string | null;
  anchor_next?: string | null;
  anchor_updated_at?: string | null;
  paused_until?: string | null;
}

interface PageRow {
  id: string;
  project_id: string;
  title: string;
  status: string;
  position: number;
  created_at: string;
  updated_at: string;
}

interface SessionRow {
  id: string;
  task_id: string | null;
  project_id: string | null;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
}

const PAGE_STATUSES: readonly MasPageStatus[] = ['active', 'done'];
const LINK_KINDS: readonly MasLinkKind[] = ['repo', 'design', 'live', 'docs', 'other'];

const toPage = (row: PageRow): MasProjectPage => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  status: PAGE_STATUSES.includes(row.status as MasPageStatus) ? (row.status as MasPageStatus) : 'active',
  position: row.position,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toSession = (row: SessionRow): MasWorkSession => ({
  id: row.id,
  taskId: row.task_id,
  projectId: row.project_id,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  minutes: row.minutes,
});

const cleanAnchor = (text: string | null | undefined): string | null => text?.trim().slice(0, MAS_ANCHOR_MAX) || null;

const TASK_STATUSES: readonly MasTaskStatus[] = ['todo', 'done', 'skipped'];
const PROJECT_STATUSES: readonly MasProjectStatus[] = ['active', 'paused', 'completed'];

function toTask(row: TaskRow): MasTask {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    note: row.note,
    scheduledDate: row.scheduled_date,
    dueDate: row.due_date,
    estimatedMinutes: row.estimated_minutes,
    consumesCapacity: row.consumes_capacity,
    status: TASK_STATUSES.includes(row.status as MasTaskStatus) ? (row.status as MasTaskStatus) : 'todo',
    completedAt: row.completed_at,
    sourceKind: row.source_kind === 'gmail' ? 'gmail' : ('manual' satisfies MasSourceKind),
    sourceRadarId: row.source_radar_id,
    milestoneId: row.milestone_id ?? null,
    pageId: row.page_id ?? null,
    startTime: timeOfDay(row.start_time),
    priority: clampPriority(row.priority),
    checklist: readChecklist(row.checklist),
    routineId: row.routine_id ?? null,
    routineDate: row.routine_date ?? null,
    createdAt: row.created_at,
  };
}

/** The day planner's fields of a new task, left out when empty so an older database still takes it. */
function plannerFields(task: Pick<NewMasTask, 'startTime' | 'priority' | 'checklist' | 'scheduledDate'>) {
  const startTime = task.scheduledDate ? timeOfDay(task.startTime) : null;
  const priority = clampPriority(task.priority);
  const checklist = cleanChecklist(task.checklist, newStepId);
  return {
    ...(startTime ? { start_time: startTime } : {}),
    ...(priority ? { priority } : {}),
    ...(checklist.length > 0 ? { checklist } : {}),
  };
}

function toProject(row: ProjectRow): MasProject {
  return {
    id: row.id,
    title: row.title,
    status: PROJECT_STATUSES.includes(row.status as MasProjectStatus) ? (row.status as MasProjectStatus) : 'active',
    color: row.color,
    createdAt: row.created_at,
    anchorLast: row.anchor_last ?? null,
    anchorNext: row.anchor_next ?? null,
    anchorUpdatedAt: row.anchor_updated_at ?? null,
    pausedUntil: row.paused_until ?? null,
  };
}

const cleanTitle = (title: string, max: number): string => title.replace(/\s+/g, ' ').trim().slice(0, max);

function isMissing(error: PostgrestError | null): boolean {
  return error !== null && MISSING_TABLE.has(error.code);
}

export class MasRepository extends BaseRepository {
  private guard(error: PostgrestError | null, operation: string): void {
    if (isMissing(error)) {
      masReady = false;
      throw new AppError('validation', NEEDS_DB_PUSH);
    }
    if (error) throw fromPostgrestError(error, operation);
  }

  // --- Projects ------------------------------------------------------------

  async listProjects(): Promise<MasProject[]> {
    const read = (columns: string) => this.db.from('mas_projects').select(columns).order('created_at', { ascending: true }).limit(200);
    let { data, error } = await read(PROJECT_COLUMNS);
    // MAS is there but not the project workshop yet: the projects still load.
    if (error && MISSING_COLUMN.has(error.code)) {
      workshopReady = false;
      ({ data, error } = await read(BASE_PROJECT_COLUMNS));
    }
    if (isMissing(error)) {
      masReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listProjects');
    masReady = true;
    return (data as unknown as ProjectRow[]).map(toProject);
  }

  async createProject(project: NewMasProject): Promise<void> {
    const userId = await this.requireUserId();
    const title = cleanTitle(project.title, MAS_PROJECT_TITLE_MAX);
    if (!title) throw new AppError('validation', 'Projeye bir ad ver.');
    const { error } = await this.db.from('mas_projects').insert({ id: project.id, user_id: userId, title, color: project.color });
    this.guard(error, 'mas.createProject');
  }

  async updateProject(id: string, changes: MasProjectChanges): Promise<void> {
    const patch: TablesUpdate<'mas_projects'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_PROJECT_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Projeye bir ad ver.');
      patch.title = title;
    }
    if (changes.status !== undefined) patch.status = changes.status;
    if (changes.color !== undefined) patch.color = changes.color;
    if (changes.anchorLast !== undefined) patch.anchor_last = cleanAnchor(changes.anchorLast);
    if (changes.anchorNext !== undefined) patch.anchor_next = cleanAnchor(changes.anchorNext);
    const { error } = await this.db.from('mas_projects').update(patch).eq('id', id);
    this.guard(error, 'mas.updateProject');
  }

  /** The project's scratchpad (kept apart from the list: it can be long). */
  async scratchpad(projectId: string): Promise<string> {
    const { data, error } = await this.db.from('mas_projects').select('scratchpad').eq('id', projectId).maybeSingle();
    if (error && MISSING_COLUMN.has(error.code)) {
      workshopReady = false;
      return '';
    }
    this.guard(error, 'mas.scratchpad');
    return data?.scratchpad ?? '';
  }

  async saveScratchpad(projectId: string, text: string): Promise<void> {
    const { error } = await this.db.from('mas_projects').update({ scratchpad: text.slice(0, MAS_SCRATCHPAD_MAX) }).eq('id', projectId);
    this.guard(error, 'mas.saveScratchpad');
  }

  /**
   * "Dondur": the project sleeps (until a day, if given), keeps the next step,
   * and its open dated tasks go back to its pool. Answers with the tasks moved.
   */
  async freezeProject(id: string, until: IsoDate | null, next: string | null): Promise<FrozenTask[]> {
    const { data, error } = await this.db.rpc('freeze_mas_project', {
      p_project_id: id,
      ...(until ? { p_until: until } : {}),
      ...(next?.trim() ? { p_next: next.trim().slice(0, MAS_ANCHOR_MAX) } : {}),
    });
    this.guard(error, 'mas.freezeProject');
    const moved = (data as { moved?: unknown } | null)?.moved;
    return Array.isArray(moved)
      ? moved.flatMap((row) => {
          const one = row as { id?: unknown; scheduled_date?: unknown };
          return typeof one.id === 'string' && typeof one.scheduled_date === 'string' ? [{ id: one.id, scheduledDate: one.scheduled_date }] : [];
        })
      : [];
  }

  /** Wakes the project; with `restore` (a freeze's answer) its tasks get their days back. */
  async thawProject(id: string, restore: readonly FrozenTask[] | null): Promise<void> {
    const { error } = await this.db.rpc('thaw_mas_project', {
      p_project_id: id,
      ...(restore ? { p_restore: restore.map((task) => ({ id: task.id, scheduled_date: task.scheduledDate })) } : {}),
    });
    this.guard(error, 'mas.thawProject');
  }

  /** Its tasks stay, as everyday jobs (the database sets their project to empty). */
  async deleteProject(id: string): Promise<void> {
    const { error } = await this.db.from('mas_projects').delete().eq('id', id);
    this.guard(error, 'mas.deleteProject');
  }

  // --- Tasks ---------------------------------------------------------------

  /** Every open task, and every task scheduled or finished since `since`. */
  async listTasks(since: IsoDate): Promise<MasTask[]> {
    const read = (columns: string) =>
      this.db
        .from('mas_tasks')
        .select(columns)
        .or(`status.eq.todo,scheduled_date.gte.${since},completed_at.gte.${since}T00:00:00Z`)
        .order('scheduled_date', { ascending: true, nullsFirst: false })
        .limit(2000);
    let { data, error } = await read(TASK_COLUMNS);
    if (!error) plannerReady = true;
    // MAS is there but not Günüm, the project workshop (or its monthly goals) yet: the tasks still load.
    if (error && MISSING_COLUMN.has(error.code)) {
      plannerReady = false;
      ({ data, error } = await read(WORKSHOP_TASK_COLUMNS));
    }
    if (error && MISSING_COLUMN.has(error.code)) {
      workshopReady = false;
      ({ data, error } = await read(GOAL_TASK_COLUMNS));
    }
    if (error && MISSING_COLUMN.has(error.code)) {
      goalsReady = false;
      ({ data, error } = await read(BASE_TASK_COLUMNS));
    }
    if (isMissing(error)) {
      masReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listTasks');
    masReady = true;
    return (data as unknown as TaskRow[]).map(toTask);
  }

  async createTask(task: NewMasTask): Promise<void> {
    const userId = await this.requireUserId();
    const title = cleanTitle(task.title, MAS_TITLE_MAX);
    if (!title) throw new AppError('validation', 'Göreve bir ad ver.');
    const { error } = await this.db.from('mas_tasks').insert({
      id: task.id,
      user_id: userId,
      project_id: task.projectId,
      title,
      note: task.note?.trim().slice(0, MAS_NOTE_MAX) || null,
      scheduled_date: task.scheduledDate,
      due_date: task.dueDate,
      estimated_minutes: clampMasMinutes(task.estimatedMinutes),
      consumes_capacity: task.consumesCapacity,
      // Left out when empty, so a database without monthly goals (or pages) still takes the task.
      ...(task.milestoneId ? { milestone_id: task.milestoneId } : {}),
      ...(task.pageId ? { page_id: task.pageId } : {}),
      ...plannerFields(task),
    });
    // A replayed write of the same task is already there.
    if (error?.code === '23505') return;
    this.guard(error, 'mas.createTask');
  }

  /** Several tasks in one write ("Notlardan görev çıkar"); a replay lands once. */
  async createTasks(tasks: readonly NewMasTask[]): Promise<void> {
    if (tasks.length === 0) return;
    const userId = await this.requireUserId();
    const rows = tasks.map((task) => ({
      id: task.id,
      user_id: userId,
      project_id: task.projectId,
      title: cleanTitle(task.title, MAS_TITLE_MAX) || 'Görev',
      note: task.note?.trim().slice(0, MAS_NOTE_MAX) || null,
      scheduled_date: task.scheduledDate,
      due_date: task.dueDate,
      estimated_minutes: clampMasMinutes(task.estimatedMinutes),
      consumes_capacity: task.consumesCapacity,
      milestone_id: task.milestoneId,
      page_id: task.pageId ?? null,
      ...plannerFields(task),
    }));
    const { error } = await this.db.from('mas_tasks').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    this.guard(error, 'mas.createTasks');
  }

  async updateTask(id: string, changes: MasTaskChanges): Promise<void> {
    const patch: TablesUpdate<'mas_tasks'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Göreve bir ad ver.');
      patch.title = title;
    }
    if (changes.note !== undefined) patch.note = changes.note?.trim().slice(0, MAS_NOTE_MAX) || null;
    if (changes.projectId !== undefined) patch.project_id = changes.projectId;
    if (changes.scheduledDate !== undefined) patch.scheduled_date = changes.scheduledDate;
    if (changes.dueDate !== undefined) patch.due_date = changes.dueDate;
    if (changes.estimatedMinutes !== undefined) patch.estimated_minutes = clampMasMinutes(changes.estimatedMinutes);
    if (changes.consumesCapacity !== undefined) patch.consumes_capacity = changes.consumesCapacity;
    if (changes.milestoneId !== undefined && (changes.milestoneId !== null || goalsReady !== false)) patch.milestone_id = changes.milestoneId;
    if (changes.pageId !== undefined && (changes.pageId !== null || workshopReady !== false)) patch.page_id = changes.pageId;
    if (plannerReady !== false) {
      if (changes.startTime !== undefined) patch.start_time = timeOfDay(changes.startTime);
      if (changes.priority !== undefined) patch.priority = clampPriority(changes.priority);
      if (changes.checklist !== undefined) patch.checklist = cleanChecklist(changes.checklist, newStepId);
    }
    if (changes.status !== undefined) {
      patch.status = changes.status;
      // The moment it was ticked, not the moment the server heard of it.
      patch.completed_at = changes.status === 'done' ? new Date().toISOString() : null;
    }
    const { error } = await this.db.from('mas_tasks').update(patch).eq('id', id);
    this.guard(error, 'mas.updateTask');
  }

  async deleteTask(id: string): Promise<void> {
    const { error } = await this.db.from('mas_tasks').delete().eq('id', id);
    this.guard(error, 'mas.deleteTask');
  }

  /** "Geri al" after "Günlere dağıt": the tasks it just made go again. */
  async deleteTasks(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await this.db.from('mas_tasks').delete().in('id', [...ids]);
    this.guard(error, 'mas.deleteTasks');
  }

  // --- Monthly goals and weekly milestones ---------------------------------

  /** Goals of the months from `fromMonth` to `toMonth` (first days), each with its four weeks. */
  async listGoals(fromMonth: IsoDate, toMonth: IsoDate): Promise<MasGoal[]> {
    const { data, error } = await this.db
      .from('mas_monthly_goals')
      .select(GOAL_COLUMNS)
      .gte('month_date', fromMonth)
      .lte('month_date', toMonth)
      .order('month_date', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(200);
    if (isMissing(error)) {
      goalsReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listGoals');
    goalsReady = true;
    return (data as unknown as GoalRow[]).map(toGoal);
  }

  /** A goal and its four weeks in one go (save_monthly_goal_plan): created, planned again, or minutes changed. */
  async saveGoalPlan(plan: GoalPlanInput): Promise<void> {
    const title = cleanTitle(plan.title, MAS_GOAL_TITLE_MAX);
    if (!title) throw new AppError('validation', 'Hedefe bir ad ver.');
    const { error } = await this.db.rpc('save_monthly_goal_plan', {
      p_goal_id: plan.id,
      p_month_date: plan.monthDate,
      p_title: title,
      p_target_minutes: Math.round(plan.targetMinutes),
      ...(plan.projectId ? { p_project_id: plan.projectId } : {}),
      ...(plan.description?.trim() ? { p_description: plan.description.trim().slice(0, MAS_GOAL_DESCRIPTION_MAX) } : {}),
      ...(plan.strategyNote?.trim() ? { p_strategy_note: plan.strategyNote.trim().slice(0, MAS_STRATEGY_NOTE_MAX) } : {}),
      ...(plan.weeks
        ? {
            p_weeks: plan.weeks.map((week) => ({
              week_number: week.weekNumber,
              week_start: week.weekStart,
              week_end: week.weekEnd,
              title: cleanTitle(week.title, MAS_MILESTONE_TITLE_MAX),
              focus_note: week.focusNote?.trim().slice(0, MAS_MILESTONE_NOTE_MAX) || null,
              weight_percent: week.weightPercent,
              allocated_minutes: week.allocatedMinutes,
              is_exam_week: week.isExamWeek,
              exam_summary: week.examSummary,
            })),
          }
        : {}),
    });
    if (error?.code === '22023') {
      throw new AppError(
        'validation',
        /project/.test(error.message) ? 'Hedef bir projeye bağlı olmalı.' : 'Plan kaydedilemedi: haftaların payları ve dakikaları tutmuyor.',
      );
    }
    if (error?.code === '23505') throw new AppError('validation', 'Bu projenin o ay için zaten bir hedefi var; onu düzenle.');
    this.guard(error, 'mas.saveGoalPlan');
  }

  /** Words and status only: minutes and shares change through saveGoalPlan. */
  async updateGoal(id: string, changes: MasGoalChanges): Promise<void> {
    const patch: TablesUpdate<'mas_monthly_goals'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_GOAL_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Hedefe bir ad ver.');
      patch.title = title;
    }
    if (changes.description !== undefined) patch.description = changes.description?.trim().slice(0, MAS_GOAL_DESCRIPTION_MAX) || null;
    if (changes.strategyNote !== undefined) patch.strategy_note = changes.strategyNote?.trim().slice(0, MAS_STRATEGY_NOTE_MAX) || null;
    if (changes.status !== undefined) patch.status = changes.status;
    if (changes.projectId !== undefined && changes.projectId !== null) patch.project_id = changes.projectId;
    const { error } = await this.db.from('mas_monthly_goals').update(patch).eq('id', id);
    if (error?.code === '23505') throw new AppError('validation', 'Bu projenin o ay için zaten bir hedefi var.');
    this.guard(error, 'mas.updateGoal');
  }

  /** Its weeks go with it; their tasks stay, unlinked. */
  async deleteGoal(id: string): Promise<void> {
    const { error } = await this.db.from('mas_monthly_goals').delete().eq('id', id);
    this.guard(error, 'mas.deleteGoal');
  }

  async updateMilestone(id: string, changes: MasMilestoneChanges): Promise<void> {
    const patch: TablesUpdate<'mas_weekly_milestones'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_MILESTONE_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Kilometre taşına bir ad ver.');
      patch.title = title;
    }
    if (changes.focusNote !== undefined) patch.focus_note = changes.focusNote?.trim().slice(0, MAS_MILESTONE_NOTE_MAX) || null;
    if (changes.status !== undefined) patch.status = changes.status;
    const { error } = await this.db.from('mas_weekly_milestones').update(patch).eq('id', id);
    this.guard(error, 'mas.updateMilestone');
  }

  /** "Günlere görev olarak dağıt": the tasks, deep work on the goal's project, linked to the week. */
  async distributeMilestone(milestoneId: string, tasks: readonly MilestoneTaskInput[]): Promise<number> {
    const { data, error } = await this.db.rpc('distribute_milestone_to_tasks', {
      p_milestone_id: milestoneId,
      p_tasks: tasks.map((task) => ({
        id: task.id,
        title: cleanTitle(task.title, MAS_TITLE_MAX),
        scheduled_date: task.scheduledDate,
        estimated_minutes: clampMasMinutes(task.estimatedMinutes),
      })),
    });
    if (error?.code === '22023') throw new AppError('validation', 'Görevler kilometre taşının haftasına sığmadı. Sayfayı yenileyip yeniden dene.');
    this.guard(error, 'mas.distributeMilestone');
    const created = (data as { created?: unknown } | null)?.created;
    return typeof created === 'number' ? created : tasks.length;
  }

  async projectStats(): Promise<MasProjectStats[]> {
    const base = 'project_id, open_count, done_count, open_minutes, done_minutes, goal_count';
    const read = (columns: string) => this.db.from('mas_project_stats').select(columns).limit(200);
    let { data, error } = await read(`${base}, measured_minutes, unmeasured_done_minutes, pool_count, page_count, last_worked_at`);
    if (error && MISSING_COLUMN.has(error.code)) ({ data, error } = await read(base));
    if (isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'mas.projectStats');
    type StatsRow = Record<string, number | string | null>;
    const num = (row: StatsRow, key: string) => (typeof row[key] === 'number' ? (row[key] as number) : 0);
    return (data as unknown as StatsRow[]).flatMap((row) =>
      typeof row.project_id === 'string'
        ? [
            {
              projectId: row.project_id,
              openCount: num(row, 'open_count'),
              doneCount: num(row, 'done_count'),
              openMinutes: num(row, 'open_minutes'),
              doneMinutes: num(row, 'done_minutes'),
              goalCount: num(row, 'goal_count'),
              measuredMinutes: num(row, 'measured_minutes'),
              // An older database knows no sessions: every finished task's estimate is its time.
              unmeasuredDoneMinutes: 'unmeasured_done_minutes' in row ? num(row, 'unmeasured_done_minutes') : num(row, 'done_minutes'),
              poolCount: num(row, 'pool_count'),
              pageCount: num(row, 'page_count'),
              lastWorkedAt: typeof row.last_worked_at === 'string' ? row.last_worked_at : null,
            },
          ]
        : [],
    );
  }

  // --- Project pages -----------------------------------------------------------

  /** Every page of every project (without their writing), in each project's order. */
  async listPages(): Promise<MasProjectPage[]> {
    const { data, error } = await this.db
      .from('mas_project_pages')
      .select(PAGE_COLUMNS)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(2000);
    if (isMissing(error)) {
      workshopReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listPages');
    workshopReady = true;
    return data.map(toPage);
  }

  async getPage(id: string): Promise<MasProjectPageDetail | null> {
    const { data, error } = await this.db.from('mas_project_pages').select(`${PAGE_COLUMNS}, body`).eq('id', id).maybeSingle();
    if (isMissing(error)) {
      workshopReady = false;
      throw new AppError('validation', NEEDS_WORKSHOP_PUSH);
    }
    if (error) throw fromPostgrestError(error, 'mas.getPage');
    return data ? { ...toPage(data), body: data.body } : null;
  }

  async createPage(page: NewMasPage): Promise<void> {
    const userId = await this.requireUserId();
    const title = cleanTitle(page.title, MAS_PAGE_TITLE_MAX);
    if (!title) throw new AppError('validation', 'Sayfaya bir ad ver.');
    const { error } = await this.db
      .from('mas_project_pages')
      .insert({ id: page.id, user_id: userId, project_id: page.projectId, title, position: page.position });
    if (error?.code === '23505') return;
    if (error?.code === '23514') throw new AppError('validation', 'Bir projede en fazla 100 sayfa olabilir.');
    if (isMissing(error)) throw new AppError('validation', NEEDS_WORKSHOP_PUSH);
    this.guard(error, 'mas.createPage');
  }

  async updatePage(id: string, changes: MasPageChanges): Promise<void> {
    const patch: TablesUpdate<'mas_project_pages'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_PAGE_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Sayfaya bir ad ver.');
      patch.title = title;
    }
    if (changes.body !== undefined) patch.body = changes.body.slice(0, MAS_PAGE_BODY_MAX);
    if (changes.status !== undefined) patch.status = changes.status;
    if (changes.position !== undefined) patch.position = Math.round(changes.position);
    const { error } = await this.db.from('mas_project_pages').update(patch).eq('id', id);
    this.guard(error, 'mas.updatePage');
  }

  /** Its tasks and files stay in the project, off the page. */
  async deletePage(id: string): Promise<void> {
    const { error } = await this.db.from('mas_project_pages').delete().eq('id', id);
    this.guard(error, 'mas.deletePage');
  }

  // --- Quick links ----------------------------------------------------------------

  async listLinks(): Promise<MasProjectLink[]> {
    const { data, error } = await this.db
      .from('mas_project_links')
      .select('id, project_id, label, url, kind, position')
      .order('position', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(1000);
    if (isMissing(error)) {
      workshopReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listLinks');
    return data.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      label: row.label,
      url: row.url,
      kind: LINK_KINDS.includes(row.kind as MasLinkKind) ? (row.kind as MasLinkKind) : 'other',
      position: row.position,
    }));
  }

  async createLink(link: NewMasLink): Promise<void> {
    const userId = await this.requireUserId();
    const label = cleanTitle(link.label, MAS_LINK_LABEL_MAX);
    if (!label) throw new AppError('validation', 'Bağlantıya bir ad ver.');
    const { error } = await this.db.from('mas_project_links').insert({
      id: link.id,
      user_id: userId,
      project_id: link.projectId,
      label,
      url: link.url,
      kind: link.kind,
      position: link.position,
    });
    if (error?.code === '23505') return;
    if (error?.code === '23514') {
      throw new AppError('validation', /20/.test(error.message) ? 'Bir projede en fazla 20 bağlantı olabilir.' : 'Adres http:// ya da https:// ile başlamalı.');
    }
    if (isMissing(error)) throw new AppError('validation', NEEDS_WORKSHOP_PUSH);
    this.guard(error, 'mas.createLink');
  }

  async updateLink(id: string, changes: MasLinkChanges): Promise<void> {
    const patch: TablesUpdate<'mas_project_links'> = {};
    if (changes.label !== undefined) {
      const label = cleanTitle(changes.label, MAS_LINK_LABEL_MAX);
      if (!label) throw new AppError('validation', 'Bağlantıya bir ad ver.');
      patch.label = label;
    }
    if (changes.url !== undefined) patch.url = changes.url;
    if (changes.kind !== undefined) patch.kind = changes.kind;
    if (changes.position !== undefined) patch.position = Math.round(changes.position);
    const { error } = await this.db.from('mas_project_links').update(patch).eq('id', id);
    if (error?.code === '23514') throw new AppError('validation', 'Adres http:// ya da https:// ile başlamalı.');
    this.guard(error, 'mas.updateLink');
  }

  async deleteLink(id: string): Promise<void> {
    const { error } = await this.db.from('mas_project_links').delete().eq('id', id);
    this.guard(error, 'mas.deleteLink');
  }

  // --- The MAS stopwatch ---------------------------------------------------------

  /** The clock running now, if any, with its task. */
  async runningSession(): Promise<RunningMasSession | null> {
    const { data, error } = await this.db
      .from('mas_work_sessions')
      .select(`${SESSION_COLUMNS}, task:mas_tasks!mas_work_sessions_task_fk(title, estimated_minutes, project_id)`)
      .is('ended_at', null)
      .maybeSingle();
    if (isMissing(error)) {
      workshopReady = false;
      return null;
    }
    if (error) throw fromPostgrestError(error, 'mas.runningSession');
    if (!data) return null;
    const task = data.task as { title: string; estimated_minutes: number; project_id: string | null } | null;
    return {
      ...toSession(data),
      taskTitle: task?.title ?? null,
      taskEstimate: task?.estimated_minutes ?? null,
      taskProjectId: task?.project_id ?? data.project_id,
    };
  }

  /** Sessions started since a day (closed and running), newest first. */
  async listSessions(since: IsoDate): Promise<MasWorkSession[]> {
    const { data, error } = await this.db
      .from('mas_work_sessions')
      .select(SESSION_COLUMNS)
      .gte('started_at', `${since}T00:00:00Z`)
      .order('started_at', { ascending: false })
      .limit(2000);
    if (isMissing(error)) {
      workshopReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listSessions');
    return data.map(toSession);
  }

  /** Starts the clock on a task under the id the app chose; another clock running is refused. */
  async startSession(id: string, taskId: string, startedAt: string): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('mas_work_sessions').insert({ id, user_id: userId, task_id: taskId, started_at: startedAt });
    if (error?.code === '23505') {
      const { data } = await this.db.from('mas_work_sessions').select('id').eq('id', id).maybeSingle();
      if (data) return;
      throw new AppError('validation', 'Başka bir MAS sayacı çalışıyor; önce onu durdur.');
    }
    if (isMissing(error)) throw new AppError('validation', NEEDS_WORKSHOP_PUSH);
    this.guard(error, 'mas.startSession');
  }

  /** Stops the clock now; the database counts the minutes. */
  async stopSession(id: string, endedAt: string): Promise<MasWorkSession> {
    const { data, error } = await this.db
      .from('mas_work_sessions')
      .update({ ended_at: endedAt })
      .eq('id', id)
      .select(SESSION_COLUMNS)
      .single();
    this.guard(error, 'mas.stopSession');
    return toSession(data as SessionRow);
  }

  async deleteSession(id: string): Promise<void> {
    const { error } = await this.db.from('mas_work_sessions').delete().eq('id', id);
    this.guard(error, 'mas.deleteSession');
  }

  /** "Notlardan görev çıkar": tasks for the pool, read from the scratchpad — nothing is written. */
  scratchTasks(input: { today: IsoDate; projectId: string; text: string }): Promise<MasScratchTasksResponse> {
    return invokeEdgeFunction('mas-manage', { action: 'scratch_tasks', ...input }, MasScratchTasksResponseSchema);
  }

  /** "4 haftaya böl": the month's weeks around the exams, named — nothing is written. */
  breakdown(input: {
    today: IsoDate;
    monthDate: IsoDate;
    title: string;
    description: string | null;
    projectId: string | null;
    targetMinutes: number;
  }): Promise<MasBreakdownResponse> {
    return invokeEdgeFunction('mas-manage', { action: 'breakdown', ...input }, MasBreakdownResponseSchema);
  }

  /** Names for the tasks a milestone is spread into; the days and minutes are the app's. */
  milestoneTaskNames(input: {
    today: IsoDate;
    milestoneId: string;
    slots: readonly { date: IsoDate; minutes: number }[];
  }): Promise<MasMilestoneTasksResponse> {
    return invokeEdgeFunction('mas-manage', { action: 'milestone_tasks', ...input, slots: [...input.slots] }, MasMilestoneTasksResponseSchema);
  }

  // --- Günüm: routines --------------------------------------------------------

  async listRoutines(): Promise<MasRoutine[]> {
    const { data, error } = await this.db.from('mas_routines').select(ROUTINE_COLUMNS).order('created_at', { ascending: true }).limit(100);
    if (isMissing(error)) {
      plannerReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listRoutines');
    plannerReady = true;
    return (data as unknown as RoutineRow[]).map(toRoutine);
  }

  async createRoutine(routine: NewMasRoutine): Promise<void> {
    const userId = await this.requireUserId();
    const title = cleanTitle(routine.title, MAS_TITLE_MAX);
    if (!title) throw new AppError('validation', 'Rutine bir ad ver.');
    if (routine.weekdays.length === 0) throw new AppError('validation', 'Rutinin en az bir günü olmalı.');
    const { error } = await this.db.from('mas_routines').insert({
      id: routine.id,
      user_id: userId,
      project_id: routine.projectId,
      title,
      note: routine.note?.trim().slice(0, MAS_NOTE_MAX) || null,
      weekdays: [...new Set(routine.weekdays)],
      start_time: timeOfDay(routine.startTime),
      estimated_minutes: clampMasMinutes(routine.estimatedMinutes),
      consumes_capacity: routine.consumesCapacity,
      priority: clampPriority(routine.priority),
      checklist: cleanChecklist(routine.checklist, newStepId),
      starts_on: routine.startsOn,
      ends_on: routine.endsOn,
      active: routine.active ?? true,
    });
    if (error?.code === '23505') return;
    if (error?.code === '23514') throw new AppError('validation', /50/.test(error.message) ? 'En fazla 50 rutin olabilir.' : 'Rutinin günleri ya da tarihleri geçersiz.');
    if (isMissing(error)) throw new AppError('validation', NEEDS_PLANNER_PUSH);
    this.guard(error, 'mas.createRoutine');
  }

  async updateRoutine(id: string, changes: MasRoutineChanges): Promise<void> {
    const patch: TablesUpdate<'mas_routines'> = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title, MAS_TITLE_MAX);
      if (!title) throw new AppError('validation', 'Rutine bir ad ver.');
      patch.title = title;
    }
    if (changes.note !== undefined) patch.note = changes.note?.trim().slice(0, MAS_NOTE_MAX) || null;
    if (changes.projectId !== undefined) patch.project_id = changes.projectId;
    if (changes.weekdays !== undefined) {
      if (changes.weekdays.length === 0) throw new AppError('validation', 'Rutinin en az bir günü olmalı.');
      patch.weekdays = [...new Set(changes.weekdays)];
    }
    if (changes.startTime !== undefined) patch.start_time = timeOfDay(changes.startTime);
    if (changes.estimatedMinutes !== undefined) patch.estimated_minutes = clampMasMinutes(changes.estimatedMinutes);
    if (changes.consumesCapacity !== undefined) patch.consumes_capacity = changes.consumesCapacity;
    if (changes.priority !== undefined) patch.priority = clampPriority(changes.priority);
    if (changes.checklist !== undefined) patch.checklist = cleanChecklist(changes.checklist, newStepId);
    if (changes.startsOn !== undefined) patch.starts_on = changes.startsOn;
    if (changes.endsOn !== undefined) patch.ends_on = changes.endsOn;
    if (changes.active !== undefined) patch.active = changes.active;
    const { error } = await this.db.from('mas_routines').update(patch).eq('id', id);
    if (error?.code === '23514') throw new AppError('validation', 'Rutinin günleri ya da tarihleri geçersiz.');
    this.guard(error, 'mas.updateRoutine');
  }

  /** Its open days from today on go with it; finished ones stay as ordinary tasks. */
  async deleteRoutine(id: string): Promise<void> {
    const { error } = await this.db.from('mas_routines').delete().eq('id', id);
    this.guard(error, 'mas.deleteRoutine');
  }

  /** Writes the routines' tasks for the coming days (today on); answers with how many were written. */
  async ensureRoutineTasks(from: IsoDate | null, days: number): Promise<number> {
    const { data, error } = await this.db.rpc('ensure_mas_routine_tasks', { ...(from ? { p_from: from } : {}), p_days: days });
    if (error && (MISSING_TABLE.has(error.code) || error.code === 'PGRST202' || error.code === '42883')) {
      plannerReady = false;
      return 0;
    }
    if (error) throw fromPostgrestError(error, 'mas.ensureRoutineTasks');
    return typeof data === 'number' ? data : 0;
  }

  // --- Günüm: the day itself -----------------------------------------------------

  async listDayPlans(from: IsoDate, to: IsoDate): Promise<MasDayPlan[]> {
    const { data, error } = await this.db
      .from('mas_day_plans')
      .select('day, intention, reflection, energy, closed_at')
      .gte('day', from)
      .lte('day', to)
      .order('day', { ascending: true })
      .limit(400);
    if (isMissing(error)) {
      plannerReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listDayPlans');
    return data.map((row) => ({ day: row.day, intention: row.intention, reflection: row.reflection, energy: row.energy, closedAt: row.closed_at }));
  }

  /** A day's words, written as typed (the page debounces). */
  async saveDayPlan(day: IsoDate, changes: MasDayPlanChanges): Promise<void> {
    const userId = await this.requireUserId();
    const row: { user_id: string; day: string; intention?: string | null; reflection?: string | null; energy?: number | null } = { user_id: userId, day };
    if (changes.intention !== undefined) row.intention = changes.intention?.slice(0, MAS_INTENTION_MAX) ?? null;
    if (changes.reflection !== undefined) row.reflection = changes.reflection?.slice(0, MAS_REFLECTION_MAX) ?? null;
    if (changes.energy !== undefined) row.energy = changes.energy === null ? null : Math.min(5, Math.max(1, Math.round(changes.energy)));
    const { error } = await this.db.from('mas_day_plans').upsert(row, { onConflict: 'user_id,day' });
    if (isMissing(error)) throw new AppError('validation', NEEDS_PLANNER_PUSH);
    this.guard(error, 'mas.saveDayPlan');
  }

  /** "Günü kapat": open tasks to `moveTo` (the next day) or the pool; routine ones skipped. */
  async closeDay(day: IsoDate, options: { moveTo?: IsoDate | null; toPool?: boolean; reflection?: string | null; energy?: number | null }): Promise<ClosedDay> {
    const { data, error } = await this.db.rpc('close_mas_day', {
      p_day: day,
      ...(options.moveTo ? { p_move_to: options.moveTo } : {}),
      ...(options.toPool ? { p_to_pool: true } : {}),
      ...(options.reflection?.trim() ? { p_reflection: options.reflection.trim().slice(0, MAS_REFLECTION_MAX) } : {}),
      ...(options.energy ? { p_energy: options.energy } : {}),
    });
    if (error?.code === '22023') throw new AppError('validation', 'Açık işler yalnızca sonraki bir güne taşınabilir.');
    this.guard(error, 'mas.closeDay');
    const out = (data ?? {}) as { moved?: unknown; skipped?: unknown; to?: unknown };
    return {
      moved: typeof out.moved === 'number' ? out.moved : 0,
      skipped: typeof out.skipped === 'number' ? out.skipped : 0,
      to: typeof out.to === 'string' ? out.to : null,
    };
  }

  /** "Günü yeniden aç": what closing moved comes back. */
  async reopenDay(day: IsoDate): Promise<number> {
    const { data, error } = await this.db.rpc('reopen_mas_day', { p_day: day });
    this.guard(error, 'mas.reopenDay');
    const restored = (data as { restored?: unknown } | null)?.restored;
    return typeof restored === 'number' ? restored : 0;
  }

  // --- Gmail radar ---------------------------------------------------------

  /** Alerts waiting for a decision, newest first. */
  async listRadar(): Promise<RadarAlert[]> {
    const { data, error } = await this.db
      .from('mas_inbox_radar')
      .select('id, gmail_thread_id, sender, subject, snippet, received_at, category, ai_summary, triage_status')
      .eq('triage_status', 'pending')
      .order('received_at', { ascending: false })
      .limit(50);
    if (isMissing(error)) {
      masReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'mas.listRadar');
    return data.map((row) => ({
      id: row.id,
      threadId: row.gmail_thread_id,
      sender: row.sender,
      subject: row.subject,
      snippet: row.snippet,
      receivedAt: row.received_at,
      category: row.category === 'important_unread' ? 'important_unread' : ('needs_reply' satisfies RadarCategory),
      summary: row.ai_summary,
      triageStatus: row.triage_status as RadarTriageStatus,
    }));
  }

  /** "Görev yap": a routine MAS task (off the study budget), under the id the app chose. */
  async convertRadar(radarId: string, taskId: string, scheduledDate: IsoDate | null): Promise<string> {
    const { data, error } = await this.db.rpc('convert_radar_to_mas_task', {
      p_radar_id: radarId,
      p_task_id: taskId,
      ...(scheduledDate ? { p_scheduled_date: scheduledDate } : {}),
    });
    this.guard(error, 'mas.convertRadar');
    return data ?? taskId;
  }

  async dismissRadar(radarId: string, undo = false): Promise<void> {
    const { error } = await this.db.rpc('dismiss_radar_alert', { p_radar_id: radarId, p_undo: undo });
    this.guard(error, 'mas.dismissRadar');
  }

  async gmailLink(): Promise<GmailLink | null> {
    const { data, error } = await this.db
      .from('mas_gmail_links')
      .select('email, client_hint, client_set_at, connected_at, last_scan_at, last_scan_found, last_scan_error')
      .maybeSingle();
    if (isMissing(error)) return null;
    if (error) throw fromPostgrestError(error, 'mas.gmailLink');
    return data
      ? {
          email: data.email,
          clientHint: data.client_hint,
          clientSetAt: data.client_set_at,
          connectedAt: data.connected_at,
          lastScanAt: data.last_scan_at,
          lastScanFound: data.last_scan_found,
          lastScanError: data.last_scan_error,
        }
      : null;
  }

  /** The student's own OAuth client, into Vault: nothing comes back but its first characters. */
  async setGmailClient(clientId: string, clientSecret: string): Promise<void> {
    const { error } = await this.db.rpc('set_gmail_client', { p_client_id: clientId.trim(), p_client_secret: clientSecret.trim() });
    if (error?.code === '22023') {
      throw new AppError('validation', /client id/.test(error.message) ? 'İstemci kimliği "….apps.googleusercontent.com" ile bitmeli.' : 'Gizli anahtar geçersiz görünüyor.');
    }
    this.guard(error, 'mas.setGmailClient');
  }

  async clearGmail(forgetClient: boolean): Promise<void> {
    const { error } = await this.db.rpc('clear_gmail_credentials', { p_forget_client: forgetClient });
    this.guard(error, 'mas.clearGmail');
  }

  gmailStatus(): Promise<GmailStatusResponse> {
    return invokeEdgeFunction('mas-gmail-radar', { action: 'status' }, GmailStatusResponseSchema);
  }

  async gmailConnectUrl(redirectUri: string): Promise<string> {
    const { authUrl } = await invokeEdgeFunction('mas-gmail-radar', { action: 'connect', redirectUri }, GmailConnectResponseSchema);
    return authUrl;
  }

  async gmailExchange(code: string, state: string, redirectUri: string): Promise<string | null> {
    const { email } = await invokeEdgeFunction('mas-gmail-radar', { action: 'exchange', code, state, redirectUri }, GmailExchangeResponseSchema);
    return email;
  }

  scanGmail(): Promise<GmailScanResponse> {
    return invokeEdgeFunction('mas-gmail-radar', { action: 'scan' }, GmailScanResponseSchema);
  }

  // --- The command box -----------------------------------------------------

  assist(text: string, today: IsoDate): Promise<MasAssistResponse> {
    return invokeEdgeFunction('mas-manage', { action: 'assist', text, today }, MasAssistResponseSchema);
  }

  // --- 7.2 MAS undo batches ------------------------------------------------

  async revertChangeSet(batchId: string): Promise<void> {
    const { error } = await this.db.rpc('revert_mas_change_set', { p_batch_id: batchId });
    if (error?.code === '22023') throw new AppError('conflict', 'Bu MAS değişikliği zaten geri alınmış.');
    if (error?.code === 'P0002') throw new AppError('not_found', 'Geri alınacak MAS kaydı bulunamadı.');
    this.guard(error, 'mas.revertChangeSet');
  }
}

export const masRepository = new MasRepository();
