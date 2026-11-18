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
import type { IsoDate } from './contracts/enums.contract.ts';
import { localDateIn, type SideTaskLoad, type SideWork } from './domain/capacity.ts';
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
  /** Every MAS task scheduled from `from` to `to` (routine ones too), for reservations and prompts. */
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
  const { data, error } = await client
    .from('mas_tasks')
    .select('id, title, scheduled_date, estimated_minutes, consumes_capacity, status, completed_at, project:mas_projects!mas_tasks_project_fk(title)')
    .eq('user_id', userId)
    .or(
      `and(status.eq.done,consumes_capacity.is.true,completed_at.gte.${historyStart.toISOString()}),` +
        `and(scheduled_date.gte.${window.from},scheduled_date.lte.${window.to})`,
    )
    .order('scheduled_date', { ascending: true, nullsFirst: false })
    .limit(MAX_ROWS);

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
        estimatedMinutes: row.estimated_minutes,
        consumesCapacity: row.consumes_capacity,
        status,
      });
    }
  }
  return { sideWork, tasks };
}
