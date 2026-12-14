// Complete, un-truncated task diff (2.1, 2.4) built deterministically from a
// CheckinPlan or PlanDiffCard. Used identically by dry_run, propose and apply
// so dry_run followed by apply produces the exact same diff.
import type { PlanDiffCard } from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { type CandidateTask, type CheckinPlan, removalCascade } from '../../daily-checkin/planner.ts';
import type { ThreadHandles } from '../handles.ts';

export type TaskDiffChange =
  | 'added'
  | 'moved'
  | 'removed'
  | 'completed'
  | 'reopened'
  | 'edited'
  | 'pinned';

export interface TaskDiff {
  task: string;
  title: string;
  change: TaskDiffChange;
  from?: IsoDate;
  to?: IsoDate;
  cause: 'requested' | 'side_effect';
  reason?: string;
}

const CHANGE_ORDER: Record<TaskDiffChange, number> = {
  added: 0,
  moved: 1,
  removed: 2,
  completed: 3,
  reopened: 4,
  edited: 5,
  pinned: 6,
};

type HandleAssigner = Pick<ThreadHandles, 'of'>;

/**
 * Builds the complete, deterministic TaskDiff[] for a CheckinPlan.
 * Pass a cloned ThreadHandles for dry_run/propose so phantom new-task handles
 * are never persisted, yet match the exact sequential handles apply will mint.
 */
export function buildTaskDiff(
  plan: CheckinPlan,
  beforeTasks: readonly CandidateTask[],
  handles?: HandleAssigner,
): TaskDiff[] {
  const beforeById = new Map(beforeTasks.map((t) => [t.id, t]));
  const refExisting = (id: string): string => (handles ? handles.of('T', id) : id);
  const diff: TaskDiff[] = [];

  // 0. Existing tasks the plan names get their handles first, in the order the
  // task list has them, so a new task never takes a number before the rows the
  // student already knows — and the order does not depend on how the diff sorts.
  if (handles) {
    const named = new Set<string>([
      ...plan.taskMoves.map((move) => move.task_id),
      ...plan.taskRemovals.map((removal) => removal.task_id),
      ...plan.taskUpdates.map((update) => update.task_id),
      ...plan.taskEdits.map((edit) => edit.task_id),
      ...plan.priorities.map((priority) => priority.task_id),
      ...plan.pins.map((pin) => pin.task_id),
      ...[...removalCascade(plan.taskRemovals, beforeTasks).values()].flat(),
    ]);
    for (const task of beforeTasks) if (named.has(task.id)) handles.of('T', task.id);
  }

  // 1. Newly added tasks — sorted deterministically by content before minting
  // handles so dry_run and apply assign identical sequential handles.
  const sortedNew = [...plan.newTasks].sort(
    (a, b) =>
      a.due_date.localeCompare(b.due_date) ||
      a.topic_id.localeCompare(b.topic_id) ||
      Number(a.parent_task_id !== null) - Number(b.parent_task_id !== null) ||
      a.type.localeCompare(b.type) ||
      a.title.localeCompare(b.title),
  );
  for (const row of sortedNew) {
    const isRemedial = row.rescheduled_from_task_id !== null;
    const stepReason = plan.stepReasons[row.id];
    const isAutoPrereq = stepReason === 'sıra atlanmasın diye öne eklendi';
    const cause: TaskDiff['cause'] = isRemedial || isAutoPrereq ? 'side_effect' : 'requested';
    const reason = isRemedial
      ? 'düşük isabet veya başarısız deneme sonrası telafi'
      : stepReason ?? (row.is_extra ? 'döngüsü bitmiş konuya ek görev' : undefined);
    diff.push({
      task: refExisting(row.id),
      title: row.title,
      change: 'added',
      to: row.due_date,
      cause,
      ...(reason ? { reason } : {}),
    });
  }

  // 2. Moves (with cause + reason from plan.moveMeta, preserving every side effect).
  for (const move of plan.taskMoves) {
    const before = beforeById.get(move.task_id);
    if (!before || before.dueDate === move.due_date) continue;
    const meta = plan.moveMeta?.[move.task_id];
    const cause: TaskDiff['cause'] = meta?.cause ?? 'requested';
    diff.push({
      task: refExisting(move.task_id),
      title: before.title,
      change: 'moved',
      from: before.dueDate,
      to: move.due_date,
      cause,
      ...(meta?.reason ? { reason: meta.reason } : {}),
    });
  }

  // 3. Removals. A removed group takes its unfinished steps with it
  // (apply_checkin_edits 6a/6c), so they are listed too, as side effects.
  const finishedNow = new Set(
    plan.taskUpdates.filter((upd) => upd.new_status === 'completed').map((upd) => upd.task_id),
  );
  const cascade = removalCascade(plan.taskRemovals, beforeTasks);
  for (const rem of plan.taskRemovals) {
    const before = beforeById.get(rem.task_id);
    diff.push({
      task: refExisting(rem.task_id),
      title: before?.title ?? 'Görev',
      change: 'removed',
      ...(before ? { from: before.dueDate } : {}),
      cause: 'requested',
      ...(rem.reason ? { reason: rem.reason } : {}),
    });
    for (const stepId of cascade.get(rem.task_id) ?? []) {
      if (finishedNow.has(stepId)) continue;
      const step = beforeById.get(stepId);
      if (!step) continue;
      diff.push({
        task: refExisting(stepId),
        title: step.title,
        change: 'removed',
        from: step.dueDate,
        cause: 'side_effect',
        reason: `${before?.title ?? 'grup'} silindiği için`,
      });
    }
  }

  // 4. Status & score updates (completed / reopened / edited).
  for (const upd of plan.taskUpdates) {
    const before = beforeById.get(upd.task_id);
    const title = before?.title ?? 'Görev';
    let change: TaskDiffChange;
    if (upd.new_status === 'completed') {
      change = 'completed';
    } else if (before?.status === 'completed' && (upd.new_status === 'pending' || upd.new_status === 'in_progress')) {
      change = 'reopened';
    } else if (upd.new_status === 'skipped') {
      change = 'removed';
    } else {
      change = 'edited';
    }
    const reasonParts: string[] = [];
    if (upd.correct_count !== null) {
      const denom = upd.completed_count ?? upd.problems_solved ?? before?.targetCount ?? null;
      reasonParts.push(denom ? `skor ${upd.correct_count}/${denom}` : `${upd.correct_count} doğru`);
    }
    if (upd.score_passed === false) reasonParts.push('başarısız (<%60)');
    if (upd.note) reasonParts.push(upd.note);
    diff.push({
      task: refExisting(upd.task_id),
      title,
      change,
      cause: 'requested',
      ...(reasonParts.length > 0 ? { reason: reasonParts.join(' · ') } : {}),
    });
  }

  // 5. Pins (2.3).
  for (const pin of plan.pins ?? []) {
    const before = beforeById.get(pin.task_id);
    diff.push({
      task: refExisting(pin.task_id),
      title: before?.title ?? 'Görev',
      change: 'pinned',
      cause: 'requested',
      reason: pin.pinned ? 'sabitlendi' : 'sabitleme kaldırıldı',
    });
  }

  // 6. Priorities and non-pin field edits.
  const editedIds = new Set<string>();
  for (const edit of plan.taskEdits) {
    const nonPinKeys = Object.keys(edit.fields).filter((k) => k !== 'pinned');
    if (nonPinKeys.length === 0) continue;
    editedIds.add(edit.task_id);
    const before = beforeById.get(edit.task_id);
    diff.push({
      task: refExisting(edit.task_id),
      title: (typeof edit.fields.title === 'string' ? edit.fields.title : before?.title) ?? 'Görev',
      change: 'edited',
      cause: 'requested',
      reason: nonPinKeys.join(', '),
    });
  }
  for (const prio of plan.priorities) {
    if (editedIds.has(prio.task_id)) continue;
    const before = beforeById.get(prio.task_id);
    diff.push({
      task: refExisting(prio.task_id),
      title: before?.title ?? 'Görev',
      change: 'edited',
      cause: 'requested',
      reason: prio.is_priority ? 'acil işaretlendi' : 'acil işareti kaldırıldı',
    });
  }

  // Deterministic ordering: (change, task, to, from, title).
  return diff.sort(
    (a, b) =>
      CHANGE_ORDER[a.change] - CHANGE_ORDER[b.change] ||
      a.task.localeCompare(b.task) ||
      (a.to ?? '').localeCompare(b.to ?? '') ||
      (a.from ?? '').localeCompare(b.from ?? '') ||
      a.title.localeCompare(b.title),
  );
}

/** Converts a PlanDiffCard (preview_plan / exam_cram) into the standard TaskDiff[] shape. */
export function diffFromPlanDiffCard(card: PlanDiffCard, handles?: HandleAssigner): TaskDiff[] {
  const ref = (id: string | null, fallback: string): string =>
    id ? (handles ? handles.of('T', id) : id) : fallback;
  const diff: TaskDiff[] = [];

  for (const item of card.added) {
    diff.push({
      task: item.key,
      title: item.title,
      change: 'added',
      to: item.dueDate,
      cause: 'requested',
      ...(item.reason ? { reason: item.reason } : {}),
    });
  }
  for (const item of card.moved) {
    diff.push({
      task: ref(item.taskId, item.taskId),
      title: item.title,
      change: 'moved',
      from: item.fromDate,
      to: item.toDate,
      cause: 'side_effect',
      ...(item.reason ? { reason: item.reason } : {}),
    });
  }
  for (const item of card.removed) {
    diff.push({
      task: ref(item.taskId, `removed:${item.dueDate}:${item.title}`),
      title: item.title,
      change: 'removed',
      from: item.dueDate,
      cause: 'side_effect',
      reason: 'plan yenilendi',
    });
  }

  return diff.sort(
    (a, b) =>
      CHANGE_ORDER[a.change] - CHANGE_ORDER[b.change] ||
      a.task.localeCompare(b.task) ||
      (a.to ?? '').localeCompare(b.to ?? '') ||
      a.title.localeCompare(b.title),
  );
}

/** Produces the inverse diff for undo responses (press_card_button action="undo"). */
export function invertDiffForUndo(diff: readonly TaskDiff[]): TaskDiff[] {
  return diff.map((item): TaskDiff => {
    switch (item.change) {
      case 'added':
        return { task: item.task, title: item.title, change: 'removed', from: item.to, cause: 'requested', reason: 'geri alındı' };
      case 'removed':
        return { task: item.task, title: item.title, change: 'added', to: item.from, cause: 'requested', reason: 'geri alındı' };
      case 'moved':
        return { task: item.task, title: item.title, change: 'moved', from: item.to, to: item.from, cause: 'requested', reason: 'geri alındı' };
      case 'completed':
        return { task: item.task, title: item.title, change: 'reopened', cause: 'requested', reason: 'geri alındı' };
      case 'reopened':
        return { task: item.task, title: item.title, change: 'completed', cause: 'requested', reason: 'geri alındı' };
      case 'pinned':
        return { task: item.task, title: item.title, change: 'pinned', cause: 'requested', reason: 'sabitleme geri alındı' };
      case 'edited':
        return { task: item.task, title: item.title, change: 'edited', cause: 'requested', reason: 'geri alındı' };
    }
  });
}

const CHANGE_SYMBOL: Record<TaskDiffChange, string> = {
  added: '+',
  moved: '→',
  removed: '-',
  completed: '✓',
  reopened: '↺',
  edited: '~',
  pinned: '📌',
};

/** Renders a full, un-truncated Markdown diff list highlighting side effects explicitly. */
export function formatTaskDiff(diff: readonly TaskDiff[]): string {
  if (diff.length === 0) return '';
  return diff
    .map((item) => {
      const sym = CHANGE_SYMBOL[item.change];
      const dates =
        item.from && item.to
          ? ` (${item.from} → ${item.to})`
          : item.to
            ? ` (${item.to})`
            : item.from
              ? ` (${item.from})`
              : '';
      const tag = item.cause === 'side_effect' ? ' [yan etki]' : '';
      const why = item.reason ? ` — ${item.reason}` : '';
      return `- ${sym} [${item.task}] ${item.title}${dates}${tag}${why}`;
    })
    .join('\n');
}
