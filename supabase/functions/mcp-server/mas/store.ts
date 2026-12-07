// What the outside AI's MAS tools read, through the student's own client (row
// security holds): projects, tasks, pages, links, goals and their weeks,
// routines, the days, the stopwatch, the Gmail radar, a project's notes and
// files. MAS side of the glass wall: study tables are only ever selected here
// (the day's study load and exams), never written.
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import type { ScheduleBlockKind } from '../../_shared/contracts/assistant.contract.ts';
import type { MasChecklistItem, MasPriority } from '../../_shared/contracts/mas.contract.ts';
import { clampPriority, readChecklist, timeOfDay } from '../../_shared/domain/mas-day.ts';
import {
  type DayWindow,
  isScheduleBlockCancelledOn,
  isScheduleBlockValidOn,
  normaliseDayWindow,
  parseScheduleKind,
  type ScheduleException,
  shortTime,
} from '../../_shared/domain/schedule.ts';
import { HttpError } from '../../_shared/errors.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import { codePrefix, idRange, type MasKind } from './codes.ts';

export const dbError = (operation: string, cause: unknown) => new HttpError('internal', `Database error during ${operation}.`, { cause });

export interface MasProjectRow {
  id: string;
  title: string;
  status: 'active' | 'paused' | 'completed';
  color: string | null;
  anchorLast: string | null;
  anchorNext: string | null;
  anchorUpdatedAt: string | null;
  pausedUntil: IsoDate | null;
  createdAt: string;
}

export interface MasTaskRow {
  id: string;
  projectId: string | null;
  pageId: string | null;
  milestoneId: string | null;
  routineId: string | null;
  title: string;
  note: string | null;
  scheduledDate: IsoDate | null;
  startTime: string | null;
  dueDate: IsoDate | null;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  priority: MasPriority;
  checklist: MasChecklistItem[];
  status: 'todo' | 'done' | 'skipped';
  completedAt: string | null;
  sourceKind: string;
  createdAt: string;
}

export interface MasPageRow {
  id: string;
  projectId: string;
  title: string;
  status: 'active' | 'done';
  position: number;
}

export interface MasRoutineRow {
  id: string;
  projectId: string | null;
  title: string;
  note: string | null;
  weekdays: number[];
  startTime: string | null;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  priority: MasPriority;
  checklist: MasChecklistItem[];
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  active: boolean;
}

export interface MasMilestoneRow {
  id: string;
  goalId: string;
  weekNumber: number;
  weekStart: IsoDate;
  weekEnd: IsoDate;
  title: string;
  focusNote: string | null;
  weightPercent: number;
  allocatedMinutes: number;
  isExamWeek: boolean;
  examSummary: string | null;
  status: 'pending' | 'active' | 'completed';
}

export interface MasGoalRow {
  id: string;
  projectId: string;
  monthDate: IsoDate;
  title: string;
  description: string | null;
  targetTotalMinutes: number;
  status: 'active' | 'completed' | 'archived';
  strategyNote: string | null;
  milestones: MasMilestoneRow[];
}

export interface MasScheduleBlockRow {
  id: string;
  label: string;
  kind: ScheduleBlockKind;
  weekday: number;
  startTime: string;
  endTime: string;
  location: string | null;
  attend: boolean;
  cancelled: boolean;
}

export interface MasDayPlanRow {
  day: IsoDate;
  intention: string | null;
  reflection: string | null;
  energy: number | null;
  closedAt: string | null;
}

const TASK_COLUMNS =
  'id, project_id, page_id, milestone_id, routine_id, title, note, scheduled_date, start_time, due_date, estimated_minutes, ' +
  'consumes_capacity, priority, checklist, status, completed_at, source_kind, created_at';

type RawTask = {
  id: string;
  project_id: string | null;
  page_id: string | null;
  milestone_id: string | null;
  routine_id: string | null;
  title: string;
  note: string | null;
  scheduled_date: string | null;
  start_time: string | null;
  due_date: string | null;
  estimated_minutes: number;
  consumes_capacity: boolean;
  priority: number;
  checklist: unknown;
  status: string;
  completed_at: string | null;
  source_kind: string;
  created_at: string;
};

export const toTask = (row: RawTask): MasTaskRow => ({
  id: row.id,
  projectId: row.project_id,
  pageId: row.page_id,
  milestoneId: row.milestone_id,
  routineId: row.routine_id,
  title: row.title,
  note: row.note,
  scheduledDate: row.scheduled_date,
  startTime: timeOfDay(row.start_time),
  dueDate: row.due_date,
  estimatedMinutes: row.estimated_minutes,
  consumesCapacity: row.consumes_capacity,
  priority: clampPriority(row.priority),
  checklist: readChecklist(row.checklist),
  status: row.status === 'done' || row.status === 'skipped' ? row.status : 'todo',
  completedAt: row.completed_at,
  sourceKind: row.source_kind,
  createdAt: row.created_at,
});

export interface TaskFilter {
  from?: IsoDate;
  to?: IsoDate;
  projectId?: string;
  pageId?: string;
  milestoneId?: string;
  status?: 'todo' | 'done' | 'skipped';
  /** Only tasks with no day (a project's pool, the inbox). */
  undated?: boolean;
  /** Only everyday jobs (no project). */
  everyday?: boolean;
  /** Open tasks of days before this one. */
  lateBefore?: IsoDate;
  limit?: number;
}

/** The PostgREST words of a search, its separators and wildcards taken out. */
const searchWords = (text: string): string => text.replace(/[%_*,()"'\\:]/g, ' ').replace(/\s+/g, ' ').trim();

export class MasData {
  constructor(
    readonly user: TypedClient,
    readonly userId: string,
  ) {}

  /** Codes of one kind turned into ids; what names no row (or more than one) is said back. */
  async resolve(kind: MasKind, codes: readonly string[]): Promise<{ ids: Map<string, string>; unknown: string[] }> {
    const ids = new Map<string, string>();
    const unknown: string[] = [];
    await Promise.all(
      [...new Set(codes)].map(async (code) => {
        const prefix = codePrefix(code, kind);
        if (!prefix) {
          unknown.push(code);
          return;
        }
        const [low, high] = idRange(prefix);
        const found = await this.idsBetween(kind, low, high);
        if (found.length === 1) ids.set(code, found[0]!);
        else unknown.push(code);
      }),
    );
    return { ids, unknown };
  }

  /** One code, or null. */
  async one(kind: MasKind, code: string | null | undefined): Promise<string | null> {
    if (!code) return null;
    return (await this.resolve(kind, [code])).ids.get(code) ?? null;
  }

  private async idsBetween(kind: MasKind, low: string, high: string): Promise<string[]> {
    const pick = async (query: PromiseLike<{ data: { id: string }[] | null; error: unknown }>) => {
      const { data, error } = await query;
      if (error) throw dbError(`resolve ${kind}`, error);
      return (data ?? []).map((row) => row.id);
    };
    switch (kind) {
      case 'project':
        return pick(this.user.from('mas_projects').select('id').gte('id', low).lte('id', high).limit(2));
      case 'task':
        return pick(this.user.from('mas_tasks').select('id').gte('id', low).lte('id', high).limit(2));
      case 'page':
        return pick(this.user.from('mas_project_pages').select('id').gte('id', low).lte('id', high).limit(2));
      case 'link':
        return pick(this.user.from('mas_project_links').select('id').gte('id', low).lte('id', high).limit(2));
      case 'goal':
        return pick(this.user.from('mas_monthly_goals').select('id').gte('id', low).lte('id', high).limit(2));
      case 'milestone':
        return pick(this.user.from('mas_weekly_milestones').select('id').gte('id', low).lte('id', high).limit(2));
      case 'routine':
        return pick(this.user.from('mas_routines').select('id').gte('id', low).lte('id', high).limit(2));
      case 'alert':
        return pick(this.user.from('mas_inbox_radar').select('id').gte('id', low).lte('id', high).limit(2));
      case 'note':
        // A project's notes only: the study side's notes have their own tools.
        return pick(this.user.from('notes').select('id').not('mas_project_id', 'is', null).gte('id', low).lte('id', high).limit(2));
      case 'file':
        return pick(this.user.from('attachments').select('id').not('mas_project_id', 'is', null).gte('id', low).lte('id', high).limit(2));
    }
  }

  // --- Reading ------------------------------------------------------------------

  async projects(): Promise<MasProjectRow[]> {
    const { data, error } = await this.user
      .from('mas_projects')
      .select('id, title, status, color, anchor_last, anchor_next, anchor_updated_at, paused_until, created_at')
      .order('created_at', { ascending: true })
      .limit(200);
    if (error) throw dbError('load MAS projects', error);
    return data.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status === 'paused' || row.status === 'completed' ? row.status : 'active',
      color: row.color,
      anchorLast: row.anchor_last,
      anchorNext: row.anchor_next,
      anchorUpdatedAt: row.anchor_updated_at,
      pausedUntil: row.paused_until,
      createdAt: row.created_at,
    }));
  }

  async projectStats(): Promise<Map<string, { open: number; done: number; pool: number; measured: number; unmeasured: number; pages: number; lastWorkedAt: string | null }>> {
    const { data, error } = await this.user
      .from('mas_project_stats')
      .select('project_id, open_count, done_count, pool_count, measured_minutes, unmeasured_done_minutes, page_count, last_worked_at')
      .limit(200);
    if (error) throw dbError('load MAS project stats', error);
    return new Map(
      data.flatMap((row) =>
        row.project_id
          ? [
              [
                row.project_id,
                {
                  open: row.open_count ?? 0,
                  done: row.done_count ?? 0,
                  pool: row.pool_count ?? 0,
                  measured: row.measured_minutes ?? 0,
                  unmeasured: row.unmeasured_done_minutes ?? 0,
                  pages: row.page_count ?? 0,
                  lastWorkedAt: row.last_worked_at,
                },
              ] as const,
            ]
          : [],
      ),
    );
  }

  async tasks(filter: TaskFilter, query?: string): Promise<MasTaskRow[]> {
    let request = this.user.from('mas_tasks').select(TASK_COLUMNS);
    if (filter.from) request = request.gte('scheduled_date', filter.from);
    if (filter.to) request = request.lte('scheduled_date', filter.to);
    if (filter.projectId) request = request.eq('project_id', filter.projectId);
    if (filter.pageId) request = request.eq('page_id', filter.pageId);
    if (filter.milestoneId) request = request.eq('milestone_id', filter.milestoneId);
    if (filter.status) request = request.eq('status', filter.status);
    if (filter.undated) request = request.is('scheduled_date', null);
    if (filter.everyday) request = request.is('project_id', null);
    if (filter.lateBefore) request = request.eq('status', 'todo').lt('scheduled_date', filter.lateBefore);
    const words = query ? searchWords(query) : '';
    if (words) request = request.or(`title.ilike.*${words}*,note.ilike.*${words}*`);
    const { data, error } = await request
      .order('scheduled_date', { ascending: true, nullsFirst: false })
      .order('start_time', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .limit(Math.min(filter.limit ?? 300, 1000));
    if (error) throw dbError('load MAS tasks', error);
    return (data as unknown as RawTask[]).map(toTask);
  }

  async tasksByIds(ids: readonly string[]): Promise<MasTaskRow[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.user.from('mas_tasks').select(TASK_COLUMNS).in('id', [...ids]);
    if (error) throw dbError('load MAS tasks', error);
    return (data as unknown as RawTask[]).map(toTask);
  }

  async pages(projectId?: string): Promise<MasPageRow[]> {
    let request = this.user.from('mas_project_pages').select('id, project_id, title, status, position');
    if (projectId) request = request.eq('project_id', projectId);
    const { data, error } = await request.order('position', { ascending: true }).order('created_at', { ascending: true }).limit(1000);
    if (error) throw dbError('load MAS pages', error);
    return data.map((row) => ({ id: row.id, projectId: row.project_id, title: row.title, status: row.status === 'done' ? 'done' : 'active', position: row.position }));
  }

  async pageBody(id: string): Promise<{ title: string; body: string; projectId: string } | null> {
    const { data, error } = await this.user.from('mas_project_pages').select('title, body, project_id').eq('id', id).maybeSingle();
    if (error) throw dbError('load MAS page', error);
    return data ? { title: data.title, body: data.body, projectId: data.project_id } : null;
  }

  async links(projectId: string) {
    const { data, error } = await this.user
      .from('mas_project_links')
      .select('id, label, url, kind, position')
      .eq('project_id', projectId)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(50);
    if (error) throw dbError('load MAS links', error);
    return data;
  }

  async scratchpad(projectId: string): Promise<string> {
    const { data, error } = await this.user.from('mas_projects').select('scratchpad').eq('id', projectId).maybeSingle();
    if (error) throw dbError('load scratchpad', error);
    return data?.scratchpad ?? '';
  }

  async goals(fromMonth: IsoDate, toMonth: IsoDate, projectId?: string): Promise<MasGoalRow[]> {
    let request = this.user
      .from('mas_monthly_goals')
      .select(
        'id, project_id, month_date, title, description, target_total_minutes, status, strategy_note, ' +
          'milestones:mas_weekly_milestones!mas_weekly_milestones_goal_fk(id, week_number, week_start, week_end, title, focus_note, weight_percent, allocated_minutes, is_exam_week, exam_summary, status)',
      )
      .gte('month_date', fromMonth)
      .lte('month_date', toMonth);
    if (projectId) request = request.eq('project_id', projectId);
    const { data, error } = await request.order('month_date', { ascending: true }).order('created_at', { ascending: true }).limit(200);
    if (error) throw dbError('load MAS goals', error);
    type Raw = {
      id: string;
      project_id: string;
      month_date: string;
      title: string;
      description: string | null;
      target_total_minutes: number;
      status: string;
      strategy_note: string | null;
      milestones: {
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
      }[];
    };
    return (data as unknown as Raw[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      monthDate: row.month_date,
      title: row.title,
      description: row.description,
      targetTotalMinutes: row.target_total_minutes,
      status: row.status === 'completed' || row.status === 'archived' ? row.status : 'active',
      strategyNote: row.strategy_note,
      milestones: (row.milestones ?? [])
        .map((week) => ({
          id: week.id,
          goalId: row.id,
          weekNumber: week.week_number,
          weekStart: week.week_start,
          weekEnd: week.week_end,
          title: week.title,
          focusNote: week.focus_note,
          weightPercent: week.weight_percent,
          allocatedMinutes: week.allocated_minutes,
          isExamWeek: week.is_exam_week,
          examSummary: week.exam_summary,
          status: week.status === 'active' || week.status === 'completed' ? week.status : 'pending',
        }) as MasMilestoneRow)
        .sort((a, b) => a.weekNumber - b.weekNumber),
    }));
  }

  async routines(): Promise<MasRoutineRow[]> {
    const { data, error } = await this.user
      .from('mas_routines')
      .select('id, project_id, title, note, weekdays, start_time, estimated_minutes, consumes_capacity, priority, checklist, starts_on, ends_on, active')
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) throw dbError('load MAS routines', error);
    return data.map((row) => ({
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
    }));
  }

  /** Writes the routines' days from today on, as the app does when a MAS screen opens. */
  async ensureRoutineDays(days = 14): Promise<number> {
    const { data, error } = await this.user.rpc('ensure_mas_routine_tasks', { p_days: days });
    if (error) throw dbError('write routine days', error);
    return typeof data === 'number' ? data : 0;
  }

  async dayPlans(from: IsoDate, to: IsoDate): Promise<MasDayPlanRow[]> {
    const { data, error } = await this.user
      .from('mas_day_plans')
      .select('day, intention, reflection, energy, closed_at')
      .gte('day', from)
      .lte('day', to)
      .order('day', { ascending: true })
      .limit(100);
    if (error) throw dbError('load day plans', error);
    return data.map((row) => ({ day: row.day, intention: row.intention, reflection: row.reflection, energy: row.energy, closedAt: row.closed_at }));
  }

  async runningSession(): Promise<{ id: string; taskId: string | null; startedAt: string; taskTitle: string | null; estimate: number | null } | null> {
    const { data, error } = await this.user
      .from('mas_work_sessions')
      .select('id, task_id, started_at, task:mas_tasks!mas_work_sessions_task_fk(title, estimated_minutes)')
      .is('ended_at', null)
      .maybeSingle();
    if (error) throw dbError('load MAS stopwatch', error);
    if (!data) return null;
    const task = data.task as { title: string; estimated_minutes: number } | null;
    return { id: data.id, taskId: data.task_id, startedAt: data.started_at, taskTitle: task?.title ?? null, estimate: task?.estimated_minutes ?? null };
  }

  async measuredSince(since: string): Promise<Map<string, number>> {
    const { data, error } = await this.user
      .from('mas_work_sessions')
      .select('project_id, minutes')
      .gte('started_at', since)
      .not('ended_at', 'is', null)
      .limit(2000);
    if (error) throw dbError('load MAS sessions', error);
    const out = new Map<string, number>();
    for (const row of data) if (row.project_id && row.minutes) out.set(row.project_id, (out.get(row.project_id) ?? 0) + row.minutes);
    return out;
  }

  async radar(status: 'pending' | 'dismissed' | 'converted', limit: number) {
    const { data, error } = await this.user
      .from('mas_inbox_radar')
      .select('id, gmail_thread_id, sender, subject, snippet, received_at, category, ai_summary, triage_status, converted_task_id')
      .eq('triage_status', status)
      .order('received_at', { ascending: false })
      .limit(limit);
    if (error) throw dbError('load Gmail radar', error);
    return data;
  }

  async gmailLink() {
    const { data, error } = await this.user.from('mas_gmail_links').select('email, connected_at, last_scan_at, last_scan_error').maybeSingle();
    if (error) throw dbError('load Gmail link', error);
    return data;
  }

  async projectNotes(projectId: string) {
    const { data, error } = await this.user
      .from('notes')
      .select('id, title, kind, mas_page_id, archived_at, updated_at')
      .eq('mas_project_id', projectId)
      .order('updated_at', { ascending: false })
      .limit(100);
    if (error) throw dbError('load project notes', error);
    return data;
  }

  async projectFiles(projectId: string) {
    const { data, error } = await this.user
      .from('attachments')
      .select('id, title, kind, mime_type, mas_page_id, created_at')
      .eq('mas_project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw dbError('load project files', error);
    return data;
  }

  /** Read only: the study side of a day range — open work due and exams — for the day's load. */
  async studyLoad(from: IsoDate, to: IsoDate): Promise<{ tasks: { dueDate: IsoDate; minutes: number }[]; exams: { date: IsoDate; label: string }[] }> {
    const [tasks, exams] = await Promise.all([
      this.user
        .from('tasks')
        .select('id, due_date, estimated_minutes, parent_task_id')
        .in('status', ['pending', 'in_progress'])
        .gte('due_date', from)
        .lte('due_date', to)
        .limit(600),
      this.user
        .from('exams')
        .select('exam_date, title, course:courses!exams_course_fk(name, code)')
        .gte('exam_date', from)
        .lte('exam_date', to)
        .order('exam_date', { ascending: true })
        .limit(40),
    ]);
    if (tasks.error) throw dbError('load study tasks', tasks.error);
    if (exams.error) throw dbError('load exams', exams.error);
    // A group task is only a frame: its steps carry the minutes.
    const containers = new Set(tasks.data.flatMap((task) => (task.parent_task_id ? [task.parent_task_id] : [])));
    return {
      tasks: tasks.data.filter((task) => !containers.has(task.id)).map((task) => ({ dueDate: task.due_date, minutes: task.estimated_minutes ?? 30 })),
      exams: exams.data.map((exam) => {
        const course = exam.course as { name: string; code: string | null } | null;
        return { date: exam.exam_date, label: `${course?.code ?? course?.name ?? 'Ders'} — ${exam.title}` };
      }),
    };
  }

  /** The student's own minutes per weekday and the weekdays they keep free (Ayarlar). */
  async capacitySettings(): Promise<{ overrides: unknown; blocked: number[] }> {
    const { data, error } = await this.user.from('profiles').select('capacity_overrides, blocked_weekdays').eq('id', this.userId).maybeSingle();
    if (error) throw dbError('load capacity settings', error);
    return { overrides: data?.capacity_overrides ?? {}, blocked: data?.blocked_weekdays ?? [] };
  }

  /** Read only: active day window from profiles (default 08:00–22:00; overnight end supported). */
  async dayWindow(): Promise<DayWindow> {
    const { data, error } = await this.user
      .from('profiles')
      .select('day_window_start, day_window_end')
      .eq('id', this.userId)
      .maybeSingle();
    if (error?.code === '42703') return normaliseDayWindow();
    if (error) throw dbError('load day window', error);
    return normaliseDayWindow(data?.day_window_start, data?.day_window_end);
  }

  /** Read only: fixed weekly schedule blocks occurring on `date` (study tables selected only; glass wall). */
  async scheduleBlocksOn(date: IsoDate): Promise<MasScheduleBlockRow[]> {
    const [sessionsRes, exceptionsRes] = await Promise.all([
      this.user
        .from('class_sessions')
        .select('id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until, course:courses!class_sessions_course_fk(name, code)')
        .order('start_time', { ascending: true })
        .limit(200),
      this.user
        .from('class_session_exceptions')
        .select('session_id, exception_date, cancelled')
        .eq('exception_date', date)
        .limit(200),
    ]);
    if (sessionsRes.error?.code === '42703') return [];
    if (sessionsRes.error) throw dbError('load schedule blocks', sessionsRes.error);
    if (exceptionsRes.error && exceptionsRes.error.code !== '42P01') {
      throw dbError('load schedule exceptions', exceptionsRes.error);
    }
    const exceptions: ScheduleException[] = (exceptionsRes.data ?? []).map((ex) => ({
      sessionId: ex.session_id,
      exceptionDate: ex.exception_date,
      cancelled: ex.cancelled,
    }));
    const out: MasScheduleBlockRow[] = [];
    for (const row of sessionsRes.data ?? []) {
      if (!isScheduleBlockValidOn({ weekday: row.weekday, validFrom: row.valid_from, validUntil: row.valid_until }, date)) {
        continue;
      }
      const course = row.course as { name: string; code: string | null } | null;
      const courseLabel = course ? (course.code ?? course.name) : null;
      const label = row.title?.trim() || courseLabel || 'Program bloğu';
      const cancelled = isScheduleBlockCancelledOn(row.id, exceptions, date);
      out.push({
        id: row.id,
        label,
        kind: parseScheduleKind(row.kind, row.is_lab),
        weekday: row.weekday,
        startTime: shortTime(row.start_time),
        endTime: shortTime(row.end_time),
        location: row.location,
        attend: row.attend,
        cancelled,
      });
    }
    return out;
  }
}
