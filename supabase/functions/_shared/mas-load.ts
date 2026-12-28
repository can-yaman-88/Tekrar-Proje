// The study side's one window onto MAS — and it only reads.
//
// The weekly plan, the check-in and the assistant need to know how much of a
// day a side project already holds, and what finished deep work did to the
// student's real pace. They never write a MAS row: there is no write here to
// call, and the glass-wall test (glass-wall.test.ts) fails the build if a
// study-side function ever reaches mas_* tables with anything but a select.
//
// A MAS read that fails — a deployment whose database has not had the MAS
// migration yet, a hiccup — must not cost the student their plan: the study
// side then plans as if there were no side work, and says so in the log.
//
// A student who turned Projeler off (profiles.hidden_modules) has no side work
// either: old project tasks they no longer see must not take minutes off their
// study days. The check is made here, so no reader can forget it.
import type { IsoDate } from './contracts/enums.contract.ts';
import { localDateIn, type SideTaskLoad, type SideWork } from './domain/capacity.ts';
import { isModuleOpen } from './domain/modules.ts';
import { type RoutineLoadRule, unwrittenRoutineDays } from './domain/mas-day.ts';
import { DEFAULT_PREFERENCES, readPreferences } from './preferences.ts';
import type { TypedClient } from './supabase.ts';

/** A MAS task as the study side may show it (G1… to a model): read-only. */
export interface SideTask extends SideTaskLoad {
  id: string;
  title: string;
  projectTitle: string | null;
}

export interface SideLoad {
  /** Finished deep work in the history window, for resolveCapacity. */
  sideWork: SideWork[];
  /**
   * Every MAS task scheduled from `from` to `to` (routine ones too), for
   * reservations and prompts — and the days of deep-work routines (Günüm)
   * not written as tasks yet, from today on, under an id of their own
   * (`routine:<id>:<day>`): a habit planned for next week is not a free hour.
   */
  tasks: SideTask[];
}

export const EMPTY_SIDE_LOAD: SideLoad = { sideWork: [], tasks: [] };

const MAX_ROWS = 2000;
const STATUSES = new Set(['todo', 'done', 'skipped']);

/**
 * @param historyFrom first day of the capacity history (finished deep work from here on)
 * @param from first day whose MAS tasks are wanted
 * @param to last day whose MAS tasks are wanted
 */
export async function readSideLoad(
  client: TypedClient,
  userId: string,
  window: { historyFrom: IsoDate; from: IsoDate; to: IsoDate; timeZone: string },
): Promise<SideLoad> {
  // A day of slack before the history: the cut is made on the local calendar below.
  const historyStart = new Date(`${window.historyFrom}T00:00:00Z`);
  historyStart.setUTCDate(historyStart.getUTCDate() - 1);
  // Read beside the tasks, so the check costs no extra wait. Unreadable, it counts as on: as before the setting.
  const [preferences, { data, error }] = await Promise.all([
    readPreferences(client, userId).catch(() => DEFAULT_PREFERENCES),
    client
      .from('mas_tasks')
      .select('id, title, scheduled_date, start_time, routine_id, estimated_minutes, consumes_capacity, status, completed_at, project:mas_projects!mas_tasks_project_fk(title)')
      .eq('user_id', userId)
      .or(
        `and(status.eq.done,consumes_capacity.is.true,completed_at.gte.${historyStart.toISOString()}),` +
          `and(scheduled_date.gte.${window.from},scheduled_date.lte.${window.to})`,
      )
      .order('scheduled_date', { ascending: true, nullsFirst: false })
      .limit(MAX_ROWS),
  ]);

  if (!isModuleOpen(preferences.hiddenModules, 'mas')) return EMPTY_SIDE_LOAD;
  if (error) {
    console.warn(JSON.stringify({ event: 'mas_read_unavailable', code: error.code, message: error.message }));
    return EMPTY_SIDE_LOAD;
  }

  const sideWork: SideWork[] = [];
  const tasks: SideTask[] = [];
  for (const row of data ?? []) {
    if (!STATUSES.has(row.status)) continue;
    const status = row.status as SideTask['status'];
    if (status === 'done' && row.consumes_capacity && row.completed_at) {
      const finishedOn = localDateIn(row.completed_at, window.timeZone);
      if (finishedOn >= window.historyFrom) sideWork.push({ finishedOn, minutes: row.estimated_minutes });
    }
    if (row.scheduled_date !== null && row.scheduled_date >= window.from && row.scheduled_date <= window.to) {
      tasks.push({
        id: row.id,
        title: row.title,
        projectTitle: row.project?.title ?? null,
        scheduledDate: row.scheduled_date,
        startTime: row.start_time,
        isRoutine: row.routine_id !== null,
        estimatedMinutes: row.estimated_minutes,
        consumesCapacity: row.consumes_capacity,
        status,
      });
    }
  }
  tasks.push(...(await unwrittenRoutineTasks(client, userId, window)));
  return { sideWork, tasks };
}

/**
 * Deep-work routines whose days in the window have no task yet. A database
 * without routines, or a read that fails, adds nothing: the written tasks
 * above still count.
 */
async function unwrittenRoutineTasks(
  client: TypedClient,
  userId: string,
  window: { from: IsoDate; to: IsoDate; timeZone: string },
): Promise<SideTask[]> {
  const [routines, written] = await Promise.all([
    client
      .from('mas_routines')
      .select('id, title, weekdays, starts_on, ends_on, active, start_time, estimated_minutes, consumes_capacity, project:mas_projects!mas_routines_project_fk(title, status)')
      .eq('user_id', userId)
      .eq('active', true)
      .limit(100),
    client
      .from('mas_tasks')
      .select('routine_id, routine_date')
      .eq('user_id', userId)
      .not('routine_id', 'is', null)
      .gte('routine_date', window.from)
      .lte('routine_date', window.to)
      .limit(MAX_ROWS),
  ]);
  if (routines.error || written.error) {
    const error = routines.error ?? written.error;
    console.warn(JSON.stringify({ event: 'mas_routines_unavailable', code: error?.code, message: error?.message }));
    return [];
  }
  const rules: (RoutineLoadRule & { projectTitle: string | null; startTime: string | null })[] = (routines.data ?? [])
    .filter((row) => row.consumes_capacity || row.start_time !== null)
    .map((row) => ({
      id: row.id,
      title: row.title,
      weekdays: row.weekdays,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      active: row.active,
      startTime: row.start_time,
      estimatedMinutes: row.estimated_minutes,
      consumesCapacity: row.consumes_capacity,
      projectStatus: row.project?.status ?? null,
      projectTitle: row.project?.title ?? null,
    }));
  if (rules.length === 0) return [];
  const writtenDays = new Set((written.data ?? []).map((row) => `${row.routine_id}:${row.routine_date}`));
  const today = localDateIn(new Date().toISOString(), window.timeZone);
  const metaOf = new Map(rules.map((rule) => [rule.id, { projectTitle: rule.projectTitle, startTime: rule.startTime }]));
  return unwrittenRoutineDays(rules, writtenDays, window.from, window.to, today).map((day) => {
    const meta = metaOf.get(day.routineId);
    return {
      id: `routine:${day.routineId}:${day.date}`,
      title: day.title,
      projectTitle: meta?.projectTitle ?? null,
      scheduledDate: day.date,
      startTime: meta?.startTime ?? null,
      isRoutine: true,
      estimatedMinutes: day.estimatedMinutes,
      consumesCapacity: day.consumesCapacity,
      status: 'todo',
    };
  });
}

/**
 * Read-only resolution of permanent G<8hex> MAS task handles for MCP sessions.
 * Lives here so study-side files never touch MAS tables directly (glass wall).
 */
export async function resolveMasTaskCodes(
  client: TypedClient,
  userId: string,
  hex8List: readonly string[],
): Promise<{ id: string; label: string }[]> {
  const unique = [...new Set(hex8List.map((h) => h.toLowerCase()).filter((h) => /^[0-9a-f]{8}$/.test(h)))];
  if (unique.length === 0) return [];
  const out: { id: string; label: string }[] = [];
  for (let i = 0; i < unique.length; i += 25) {
    const chunk = unique.slice(i, i + 25);
    let query = client.from('mas_tasks').select('id, title').eq('user_id', userId);
    if (chunk.length === 1) {
      const h = chunk[0]!;
      query = query.gte('id', `${h}-0000-0000-0000-000000000000`).lte('id', `${h}-ffff-ffff-ffff-ffffffffffff`);
    } else {
      query = query.or(
        chunk
          .map((h) => `and(id.gte.${h}-0000-0000-0000-000000000000,id.lte.${h}-ffff-ffff-ffff-ffffffffffff)`)
          .join(','),
      );
    }
    const { data, error } = await query;
    if (error) {
      console.warn(JSON.stringify({ event: 'mas_code_resolve_failed', code: error.code, message: error.message }));
      continue;
    }
    for (const row of data ?? []) out.push({ id: row.id, label: row.title });
  }
  return out;
}
