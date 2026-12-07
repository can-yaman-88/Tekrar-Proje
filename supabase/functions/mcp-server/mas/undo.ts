// MAS undo batches (7.2): captures before-snapshots of MAS rows, writes a
// mas_undo_batches row + a mas_change_set card on the live answer, and reverts
// via the MAS-only SECURITY DEFINER RPC `revert_mas_change_set`.
//
// Strictly MAS side of the glass wall: imports no study-side functions and
// reads/writes only mas_* tables.
import type { MasChangeSetCard } from '../../_shared/contracts/assistant.contract.ts';
import type { Json } from '../../_shared/database.types.ts';
import { HttpError } from '../../_shared/errors.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import type { CallScope } from '../run.ts';
import { dbError } from './store.ts';

export type MasUndoToolName = 'mas_change_tasks' | 'mas_plan_goals' | 'mas_manage_routines';

export interface MasUndoBucket {
  createdIds: string[];
  before: Record<string, unknown>[];
}

export interface MasUndoSnapshot {
  tasks?: MasUndoBucket;
  goals?: MasUndoBucket;
  milestones?: MasUndoBucket;
  routines?: MasUndoBucket;
}

export async function loadMasTaskRowsForUndo(
  user: TypedClient,
  ids: readonly string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const { data, error } = await user
    .from('mas_tasks')
    .select(
      'id, project_id, page_id, milestone_id, routine_id, routine_date, title, note, scheduled_date, start_time, due_date, estimated_minutes, consumes_capacity, priority, checklist, status, completed_at, source_kind',
    )
    .in('id', unique);
  if (error) throw dbError('snapshot MAS tasks for undo', error);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export async function loadMasTasksByMilestonesForUndo(
  user: TypedClient,
  milestoneIds: readonly string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(milestoneIds)];
  if (unique.length === 0) return [];
  const { data, error } = await user
    .from('mas_tasks')
    .select(
      'id, project_id, page_id, milestone_id, routine_id, routine_date, title, note, scheduled_date, start_time, due_date, estimated_minutes, consumes_capacity, priority, checklist, status, completed_at, source_kind',
    )
    .in('milestone_id', unique);
  if (error) throw dbError('snapshot milestone tasks for undo', error);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export async function loadMasTasksByRoutinesForUndo(
  user: TypedClient,
  routineIds: readonly string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(routineIds)];
  if (unique.length === 0) return [];
  const { data, error } = await user
    .from('mas_tasks')
    .select(
      'id, project_id, page_id, milestone_id, routine_id, routine_date, title, note, scheduled_date, start_time, due_date, estimated_minutes, consumes_capacity, priority, checklist, status, completed_at, source_kind',
    )
    .in('routine_id', unique);
  if (error) throw dbError('snapshot routine tasks for undo', error);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export async function loadMasGoalRowsForUndo(
  user: TypedClient,
  ids: readonly string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const { data, error } = await user
    .from('mas_monthly_goals')
    .select('id, project_id, month_date, title, description, target_total_minutes, status, strategy_note')
    .in('id', unique);
  if (error) throw dbError('snapshot MAS goals for undo', error);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export async function loadMasMilestoneRowsForUndo(
  user: TypedClient,
  filter: { ids?: readonly string[]; goalIds?: readonly string[] },
): Promise<Record<string, unknown>[]> {
  const byId = [...new Set(filter.ids ?? [])];
  const byGoal = [...new Set(filter.goalIds ?? [])];
  if (byId.length === 0 && byGoal.length === 0) return [];
  const results = await Promise.all([
    byId.length > 0
      ? user
          .from('mas_weekly_milestones')
          .select(
            'id, monthly_goal_id, week_number, week_start, week_end, title, focus_note, weight_percent, allocated_minutes, is_exam_week, exam_summary, status',
          )
          .in('id', byId)
      : Promise.resolve({ data: [], error: null }),
    byGoal.length > 0
      ? user
          .from('mas_weekly_milestones')
          .select(
            'id, monthly_goal_id, week_number, week_start, week_end, title, focus_note, weight_percent, allocated_minutes, is_exam_week, exam_summary, status',
          )
          .in('monthly_goal_id', byGoal)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const res of results) {
    if (res.error) throw dbError('snapshot MAS milestones for undo', res.error);
  }
  const merged = new Map<string, Record<string, unknown>>();
  for (const res of results) {
    for (const row of (res.data ?? []) as unknown as Record<string, unknown>[]) {
      merged.set(String(row.id), row);
    }
  }
  return [...merged.values()];
}

export async function loadMasRoutineRowsForUndo(
  user: TypedClient,
  ids: readonly string[],
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const { data, error } = await user
    .from('mas_routines')
    .select(
      'id, project_id, title, note, weekdays, start_time, estimated_minutes, consumes_capacity, priority, checklist, starts_on, ends_on, active',
    )
    .in('id', unique);
  if (error) throw dbError('snapshot MAS routines for undo', error);
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export function snapshotHasChanges(snapshot: MasUndoSnapshot): boolean {
  const buckets = [snapshot.tasks, snapshot.goals, snapshot.milestones, snapshot.routines];
  return buckets.some((b) => b && (b.createdIds.length > 0 || b.before.length > 0));
}

export async function recordMasUndoAndCard(
  scope: CallScope,
  input: {
    toolName: MasUndoToolName;
    label: string;
    lines: readonly string[];
    snapshot: MasUndoSnapshot;
  },
): Promise<{ batchId: string; cardId: string; cardRef: string | null }> {
  const label = input.label.trim().slice(0, 240) || 'MAS değişikliği';
  // Service role: the student has no insert grant, so a snapshot is always one the server recorded.
  const { data, error } = await scope.ctx.service
    .from('mas_undo_batches')
    .insert({
      user_id: scope.ctx.userId,
      actor: scope.deps.session.actorKind,
      tool_name: input.toolName,
      label,
      snapshot: input.snapshot as unknown as Json,
    })
    .select('id')
    .single();
  if (error) throw dbError('record MAS undo batch', error);

  const cardId = scope.ctx.answer.nextCardId('mas');
  const card: MasChangeSetCard = {
    type: 'mas_change_set',
    id: cardId,
    status: 'applied',
    toolName: input.toolName,
    label,
    lines: input.lines.map((line) => line.slice(0, 400)).slice(0, 60),
    batchId: data.id,
    error: null,
  };
  scope.ctx.answer.addCard(card);
  return {
    batchId: data.id,
    cardId,
    cardRef: scope.answerId ? `${scope.answerId}:${cardId}` : null,
  };
}

export async function revertMasUndoBatch(
  user: TypedClient,
  batchId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await user.rpc('revert_mas_change_set', { p_batch_id: batchId });
  if (error) {
    const msg = error.message ?? '';
    if (error.code === '22023' || /already reverted/i.test(msg)) {
      throw new HttpError('conflict', 'Bu MAS değişikliği zaten geri alınmış.', { cause: error });
    }
    if (error.code === 'P0002' || /not found/i.test(msg)) {
      throw new HttpError('not_found', 'Geri alınacak MAS kaydı bulunamadı.', { cause: error });
    }
    throw new HttpError('conflict', 'MAS değişikliği geri alınamadı.', { cause: error });
  }
  return data !== null && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : { batch_id: batchId };
}
