// The buttons on a card.
//
// Every button lands here rather than in the app, so the web and the phone
// cannot disagree about what "Uygula" means, and the card remembers what it
// did. Each one goes where the rest of the app goes for the same thing:
//
//   change_set   apply → the check-in engine as a "/" report; undo →
//                revert_daily_checkin; dismiss.
//   plan_diff    weekly_run: apply → apply_weekly_plan_run; undo →
//                revert_weekly_plan_run; add_on_top → the same span previewed
//                again in add mode, a new card. exam_cram: apply → the
//                check-in engine; undo → revert_daily_checkin.
//   exam_scope_set  undo → set_exam_topics with the list from before.
//   card_drafts  apply → the drafts still waiting become active cards;
//                dismiss → the drafts still waiting are deleted. Cards the
//                student already approved or edited on Kartlar stay.
//
// A proposal counts its days from the day it was made; if applied on a later
// day, relative offsets are rebased so target dates stay anchored to their
// original calendar days (Faz 2b · 6.2).
import { logChangeEvent, type ChangeEventRowRef } from '../_shared/change-events.ts';
import {
  type AssistantCard,
  type AssistantInvalidation,
  AssistantUsageSchema,
  type CardDraftsCard,
  type CardOp,
  type ChangeSetCard,
  type ExamScopeSetCard,
  type MistakeProposalsCard,
  type PlanDiffCard,
} from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { rebaseCheckinProposal } from '../_shared/domain/card-rebase.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import type { Logger } from '../_shared/http.ts';
import { requireModule } from '../_shared/preferences.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { UserLlmSettings } from '../_shared/user-model.ts';
import { WeeklyPlanRepository } from '../generate-weekly-plan/repository.ts';
import type { ConversationRepository } from './conversation.ts';
import type { ThreadHandles } from './handles.ts';
import { applyRun, type DailyLogActor } from './tools/checkin-engine.ts';
import { weeklyPreviewCard } from './tools/plan-preview.ts';
import { buildTaskDiff, diffFromPlanDiffCard, invertDiffForUndo, type TaskDiff } from './tools/task-diff.ts';

/** The time a button may spend on a new preview: one model call to read the request at most. */
const ACTION_BUDGET_MS = 90_000;

export interface CardActionDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  env: Env;
  log: Logger;
  settings: UserLlmSettings;
  conversation: ConversationRepository;
  actor?: DailyLogActor;
  handles?: ThreadHandles;
}

export interface CardActionResult {
  cards: AssistantCard[];
  invalidate: AssistantInvalidation[];
  diff?: TaskDiff[];
  warnings?: string[];
}

const TASK_FAMILIES: AssistantInvalidation[] = ['tasks', 'checkins', 'capacity', 'topics', 'exams', 'threads'];
const BATCH_FAMILIES: AssistantInvalidation[] = ['tasks', 'courses', 'topics', 'exams', 'threads'];

function refuse(message: string): never {
  throw new HttpError('bad_request', message);
}

/** Undo errors from the database, in the student's words. */
function undoError(message: string): HttpError {
  if (/already (undone|reverted)|zaten/i.test(message)) {
    return new HttpError('conflict', 'Bu değişiklik zaten geri alınmış.');
  }
  if (/not found|bulunamad/i.test(message)) return new HttpError('not_found', 'Geri alınacak kayıt bulunamadı.');
  return new HttpError('conflict', 'Geri alınamadı. Görevler o zamandan beri değişmiş olabilir.');
}

/** The model that made the proposal, for the report's own record. */
async function modelOf(deps: CardActionDeps, messageId: string): Promise<string> {
  const { data } = await deps.user.from('assistant_messages').select('usage').eq('id', messageId).maybeSingle();
  return AssistantUsageSchema.safeParse(data?.usage).data?.model || deps.settings.model || 'asistan';
}

/** Builds the inverse TaskDiff[] for a daily check-in before revert_daily_checkin deletes/restores rows. */
async function undoDiffForCheckin(
  service: TypedClient,
  userId: string,
  dailyLogId: string,
  handles?: ThreadHandles,
): Promise<TaskDiff[]> {
  const ref = (id: string) => (handles ? handles.of('T', id) : id);
  const [created, updates, deletions] = await Promise.all([
    service
      .from('tasks')
      .select('id, title, due_date')
      .eq('user_id', userId)
      .eq('origin_daily_log_id', dailyLogId),
    service
      .from('daily_log_task_updates')
      .select('task_id, previous_status, previous_due_date, previous_fields')
      .eq('user_id', userId)
      .eq('daily_log_id', dailyLogId),
    service
      .from('daily_log_task_deletions')
      .select('task_id, snapshot')
      .eq('user_id', userId)
      .eq('daily_log_id', dailyLogId),
  ]);

  const touchedIds = [...new Set((updates.data ?? []).map((u) => u.task_id))];
  const currentById = new Map<string, { title: string; due_date: string; status: string }>();
  if (touchedIds.length > 0) {
    const { data } = await service
      .from('tasks')
      .select('id, title, due_date, status')
      .eq('user_id', userId)
      .in('id', touchedIds);
    for (const row of data ?? []) currentById.set(row.id, row);
  }

  const diff: TaskDiff[] = [];
  for (const row of created.data ?? []) {
    diff.push({
      task: ref(row.id),
      title: row.title,
      change: 'removed',
      from: row.due_date,
      cause: 'requested',
      reason: 'geri alındı',
    });
  }
  for (const row of deletions.data ?? []) {
    const snap = row.snapshot as { title?: string; due_date?: string } | null;
    diff.push({
      task: ref(row.task_id),
      title: snap?.title ?? 'Görev',
      change: 'added',
      ...(snap?.due_date ? { to: snap.due_date } : {}),
      cause: 'requested',
      reason: 'geri alındı',
    });
  }
  for (const row of updates.data ?? []) {
    const cur = currentById.get(row.task_id);
    const title = cur?.title ?? 'Görev';
    if (cur && row.previous_due_date !== null && cur.due_date !== row.previous_due_date) {
      diff.push({
        task: ref(row.task_id),
        title,
        change: 'moved',
        from: cur.due_date,
        to: row.previous_due_date,
        cause: 'requested',
        reason: 'geri alındı',
      });
    }
    if (cur && cur.status !== row.previous_status) {
      diff.push({
        task: ref(row.task_id),
        title,
        change: cur.status === 'completed' ? 'reopened' : 'edited',
        cause: 'requested',
        reason: 'geri alındı',
      });
    }
    if (row.previous_fields !== null && typeof row.previous_fields === 'object' && !Array.isArray(row.previous_fields)) {
      const prev = row.previous_fields as Record<string, unknown>;
      diff.push({
        task: ref(row.task_id),
        title,
        change: typeof prev.pinned === 'boolean' ? 'pinned' : 'edited',
        cause: 'requested',
        reason: 'geri alındı',
      });
    }
  }
  return diff;
}

async function onChangeSet(
  deps: CardActionDeps,
  card: ChangeSetCard,
  op: CardOp,
  today: IsoDate,
  messageId: string,
): Promise<{
  card: ChangeSetCard;
  added: AssistantCard | null;
  invalidate: AssistantInvalidation[];
  diff?: TaskDiff[];
  warnings?: string[];
  rowRefs?: ChangeEventRowRef[];
}> {
  if (op === 'dismiss') {
    if (card.status !== 'proposed') refuse('Yalnızca bir öneri reddedilebilir.');
    return { card: { ...card, status: 'dismissed' }, added: null, invalidate: ['threads'] };
  }
  if (op === 'apply') {
    if (card.status !== 'proposed') refuse('Bu öneri artık uygulanamaz.');
    if (card.batchProposal) {
      const { data: batchResult, error } = await deps.user.rpc('apply_topic_course_batch', {
        p_kind: card.batchProposal.kind,
        p_label: card.batchProposal.label,
        p_actor: deps.actor ?? 'student',
        p_ops: card.batchProposal.ops as Json,
      });
      if (error) throw new HttpError('conflict', error.message, { cause: error });
      const batchId =
        batchResult !== null && typeof batchResult === 'object' && !Array.isArray(batchResult) &&
        typeof (batchResult as { batch_id?: unknown }).batch_id === 'string'
          ? (batchResult as { batch_id: string }).batch_id
          : null;
      return {
        card: {
          ...card,
          status: 'applied',
          undoBatchId: batchId,
          error: null,
        },
        added: null,
        invalidate: BATCH_FAMILIES,
      };
    }
    if (card.proposal === null) refuse('Bu öneri artık uygulanamaz.');
    const rebased = rebaseCheckinProposal(card.proposal.changes, card.proposal.reportDate, today);
    const run = await applyRun(
      {
        service: deps.service,
        user: deps.user,
        userId: deps.userId,
        model: await modelOf(deps, messageId),
        actor: deps.actor ?? 'student',
      },
      today,
      rebased.changes,
      card.label,
    );
    const diff = buildTaskDiff(run.plan, run.tasks, deps.handles);
    const warnings = [...rebased.warnings, ...run.plan.notes, ...(run.logTime?.warnings ?? [])];
    const rowRefs: ChangeEventRowRef[] = [
      ...run.plan.newTasks.map((t) => ({ prefix: 'T', id: t.id })),
      ...run.plan.taskMoves.map((m) => ({ prefix: 'T', id: m.task_id })),
      ...run.plan.taskUpdates.map((u) => ({ prefix: 'T', id: u.task_id })),
      ...run.plan.taskRemovals.map((r) => ({ prefix: 'T', id: r.task_id })),
      ...run.plan.examChanges.flatMap((e) => (e.exam_id ? [{ prefix: 'S', id: e.exam_id }] : [])),
    ];
    return {
      card: { ...card, status: 'applied', dailyLogId: run.dailyLogId, lines: run.lines.slice(0, 100), error: null },
      added: null,
      invalidate: TASK_FAMILIES,
      diff,
      warnings,
      rowRefs,
    };
  }
  if (op === 'undo') {
    if (card.status !== 'applied') refuse('Bu değişikliğin geri alınacak bir kaydı yok.');
    if (card.undoBatchId) {
      const { error } = await deps.user.rpc('revert_undo_batch', { p_batch_id: card.undoBatchId });
      if (error) throw undoError(error.message);
      return { card: { ...card, status: 'reverted' }, added: null, invalidate: BATCH_FAMILIES };
    }
    if (card.dailyLogId === null) refuse('Bu değişikliğin geri alınacak bir kaydı yok.');
    const diff = await undoDiffForCheckin(deps.service, deps.userId, card.dailyLogId, deps.handles);
    const { error } = await deps.user.rpc('revert_daily_checkin', { p_daily_log_id: card.dailyLogId });
    if (error) throw undoError(error.message);
    return { card: { ...card, status: 'reverted' }, added: null, invalidate: TASK_FAMILIES, diff };
  }
  return refuse('Bu kartta böyle bir düğme yok.');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function planDiffRowRefs(card: PlanDiffCard): ChangeEventRowRef[] {
  const refs: ChangeEventRowRef[] = [];
  if (card.examId) refs.push({ prefix: 'S', id: card.examId });
  for (const row of card.added) {
    if (UUID_RE.test(row.key)) refs.push({ prefix: 'T', id: row.key });
  }
  for (const row of card.moved) {
    refs.push({ prefix: 'T', id: row.taskId });
  }
  return refs;
}

async function onPlanDiff(
  deps: CardActionDeps,
  card: PlanDiffCard,
  op: CardOp,
  today: IsoDate,
  messageId: string,
  nextId: string,
): Promise<{
  card: PlanDiffCard;
  added: AssistantCard | null;
  invalidate: AssistantInvalidation[];
  diff?: TaskDiff[];
  warnings?: string[];
  rowRefs?: ChangeEventRowRef[];
}> {
  if (op === 'dismiss') {
    if (card.status !== 'preview') refuse('Yalnızca bir önizleme kapatılabilir.');
    return { card: { ...card, status: 'dismissed' }, added: null, invalidate: ['threads'], rowRefs: planDiffRowRefs(card) };
  }

  if (card.source === 'weekly_run') {
    if (op === 'apply') {
      if (card.status !== 'preview' || card.runId === null) refuse('Bu önizleme artık uygulanamaz.');
      await new WeeklyPlanRepository(deps.service, deps.userId).applyRun(card.runId);
      return {
        card: { ...card, status: 'applied', error: null },
        added: null,
        invalidate: ['tasks', 'weekly-plan', 'capacity', 'topics', 'threads', 'directives'],
        diff: diffFromPlanDiffCard(card, deps.handles),
        warnings: [...card.notes],
        rowRefs: planDiffRowRefs(card),
      };
    }
    if (op === 'undo') {
      if (card.status !== 'applied' || card.runId === null) refuse('Bu plan uygulanmamış.');
      const { error } = await deps.user.rpc('revert_weekly_plan_run', { p_run_id: card.runId });
      if (error) throw undoError(error.message);
      return {
        card: { ...card, status: 'reverted' },
        added: null,
        invalidate: ['tasks', 'weekly-plan', 'capacity', 'topics', 'threads', 'directives'],
        diff: invertDiffForUndo(diffFromPlanDiffCard(card, deps.handles)),
        rowRefs: planDiffRowRefs(card),
      };
    }
    // add_on_top: the same span and words, removing nothing.
    if (card.params === null) refuse('Bu önizleme yeniden istenemez.');
    if (card.status !== 'preview') refuse('Üstüne eklemek için önizlemenin uygulanmamış olması gerekir.');
    await enforceRateLimit(deps.service, deps.userId, 'weekly_plan');
    const { card: fresh, notes } = await weeklyPreviewCard(
      {
        service: deps.service,
        userId: deps.userId,
        env: deps.env,
        log: deps.log,
        settings: deps.settings,
        today,
        deadline: Date.now() + ACTION_BUDGET_MS,
      },
      nextId,
      card.kind,
      card.params,
      'add',
    );
    if (fresh === null) {
      throw new HttpError('conflict', notes[0] ?? 'Mevcut görevlere dokunmadan eklenecek bir iş çıkmadı.');
    }
    return {
      card: { ...card, status: 'dismissed' },
      added: fresh,
      invalidate: ['weekly-plan', 'threads'],
      diff: diffFromPlanDiffCard(fresh, deps.handles),
      warnings: [...notes],
    };
  }

  // exam_cram: the check-in engine's sprint.
  if (op === 'apply') {
    if (card.status !== 'preview' || card.proposal === null) refuse('Bu sınav planı artık uygulanamaz.');
    const rebased = rebaseCheckinProposal(card.proposal.changes, card.proposal.reportDate, today);
    const run = await applyRun(
      {
        service: deps.service,
        user: deps.user,
        userId: deps.userId,
        model: await modelOf(deps, messageId),
        actor: deps.actor ?? 'student',
      },
      today,
      rebased.changes,
      card.title,
    );
    return {
      card: { ...card, status: 'applied', dailyLogId: run.dailyLogId, error: null },
      added: null,
      invalidate: TASK_FAMILIES,
      diff: buildTaskDiff(run.plan, run.tasks, deps.handles),
      warnings: [...rebased.warnings, ...run.plan.notes],
      rowRefs: [
        ...(card.examId ? [{ prefix: 'S', id: card.examId }] : []),
        ...run.plan.newTasks.map((t) => ({ prefix: 'T', id: t.id })),
      ],
    };
  }
  if (op === 'undo') {
    if (card.status !== 'applied' || card.dailyLogId === null) refuse('Bu plan uygulanmamış.');
    const diff = await undoDiffForCheckin(deps.service, deps.userId, card.dailyLogId, deps.handles);
    const { error } = await deps.user.rpc('revert_daily_checkin', { p_daily_log_id: card.dailyLogId });
    if (error) throw undoError(error.message);
    return { card: { ...card, status: 'reverted' }, added: null, invalidate: TASK_FAMILIES, diff, rowRefs: planDiffRowRefs(card) };
  }
  return refuse('Sınav planı zaten yalnızca kendi görevlerini değiştirir; üstüne ekleme gerekmez.');
}

async function onScopeSet(
  deps: CardActionDeps,
  card: ExamScopeSetCard,
  op: CardOp,
): Promise<{ card: ExamScopeSetCard; added: AssistantCard | null; invalidate: AssistantInvalidation[]; rowRefs?: ChangeEventRowRef[] }> {
  if (op !== 'undo') refuse('Bu kartta yalnızca geri alma var.');
  if (card.status !== 'set') refuse('Bu kapsam zaten geri alınmış.');
  const { error } = await deps.user.rpc('set_exam_topics', { p_exam_id: card.examId, p_topic_ids: card.previousTopicIds });
  if (error) throw new HttpError('conflict', 'Sınav kapsamı geri alınamadı.', { cause: error });
  return {
    card: { ...card, status: 'reverted' },
    added: null,
    invalidate: ['exams', 'topics', 'threads'],
    rowRefs: [{ prefix: 'S', id: card.examId }],
  };
}

async function onCardDrafts(
  deps: CardActionDeps,
  card: CardDraftsCard,
  op: CardOp,
): Promise<{ card: CardDraftsCard; added: AssistantCard | null; invalidate: AssistantInvalidation[]; rowRefs?: ChangeEventRowRef[] }> {
  if (card.status !== 'draft') refuse(card.status === 'approved' ? 'Bu kartlar zaten onaylandı.' : 'Bu kartlardan vazgeçildi.');
  const rowRefs = card.cardIds.map((id) => ({ prefix: 'C', id }));
  if (op === 'apply') {
    // Proposed before the part was turned off; letting go of the drafts stays possible.
    await requireModule(deps.service, deps.userId, 'cards');
    const { error } = await deps.user.from('cards').update({ status: 'active' }).in('id', card.cardIds).eq('status', 'draft');
    if (error) throw new HttpError('conflict', 'Kartlar onaylanamadı.', { cause: error });
    return { card: { ...card, status: 'approved' }, added: null, invalidate: ['cards', 'threads'], rowRefs };
  }
  if (op === 'dismiss') {
    const { error } = await deps.user.from('cards').delete().in('id', card.cardIds).eq('status', 'draft');
    if (error) throw new HttpError('conflict', 'Taslak kartlar silinemedi.', { cause: error });
    return { card: { ...card, status: 'discarded' }, added: null, invalidate: ['cards', 'threads'], rowRefs };
  }
  return refuse('Bu kartta yalnızca onaylama ve vazgeçme var.');
}

async function onMistakeProposals(
  deps: CardActionDeps,
  card: MistakeProposalsCard,
  op: CardOp,
  today: IsoDate,
  selectedIds?: readonly string[],
): Promise<{
  card: MistakeProposalsCard;
  added: AssistantCard | null;
  invalidate: AssistantInvalidation[];
  rowRefs?: ChangeEventRowRef[];
}> {
  if (card.status !== 'proposed') {
    refuse(card.status === 'applied' ? 'Bu hata defteri önerileri zaten uygulandı.' : 'Bu önerilerden vazgeçildi.');
  }
  if (op === 'dismiss') {
    return { card: { ...card, status: 'dismissed', error: null }, added: null, invalidate: ['threads'] };
  }
  if (op !== 'apply') refuse('Bu kartta yalnızca uygulama ve vazgeçme var.');
  await requireModule(deps.service, deps.userId, 'notebook');

  const pickedSet = selectedIds !== undefined ? new Set(selectedIds) : null;
  // A press after a partial failure picks up where the last one stopped: what
  // was written then is never written twice (an evidence would count twice).
  const done = new Set(card.appliedIds);
  const chosen = (pickedSet ? card.items.filter((item) => pickedSet.has(item.id)) : card.items).filter(
    (item) => !done.has(item.id),
  );
  if (chosen.length === 0) refuse('Uygulanacak en az bir madde seç.');

  const rowRefs: ChangeEventRowRef[] = [];
  const appliedIds: string[] = [...done];
  const failures: string[] = [];
  for (const item of chosen) {
    try {
      await applyMistakeProposal(deps, item, today, rowRefs, appliedIds);
    } catch (error) {
      failures.push(`${item.body.replace(/\s+/g, ' ').trim().slice(0, 60)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Nothing new went in: the press failed, like any other card's (its error is kept on the card).
  if (failures.length > 0 && appliedIds.length === done.size) {
    throw new HttpError('conflict', `Hata defteri önerileri uygulanamadı: ${failures.join(' · ')}`.slice(0, 500));
  }

  return {
    card:
      failures.length > 0
        ? { ...card, appliedIds, error: `Uygulanamayanlar (tekrar Uygula yalnız bunları dener): ${failures.join(' · ')}`.slice(0, 1000) }
        : { ...card, status: 'applied', appliedIds, error: null },
    added: null,
    invalidate: ['mistakes', 'threads'],
    rowRefs,
  };
}

/** Writes one ticked proposal through the student's own client (RLS); records what it wrote. */
async function applyMistakeProposal(
  deps: CardActionDeps,
  item: MistakeProposalsCard['items'][number],
  today: IsoDate,
  rowRefs: ChangeEventRowRef[],
  appliedIds: string[],
): Promise<void> {
  if (item.kind === 'add') {
    if (!item.topicId) return;
    const body = item.body.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (body.length < 2) return;
    const correction = item.correction ? item.correction.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
    // The same open sentence in the topic is already there (update_mistake_book's apply mode skips it too).
    const { data: twins, error: twinErr } = await deps.user
      .from('topic_mistakes')
      .select('id, body')
      .eq('topic_id', item.topicId)
      .is('resolved_at', null);
    if (twinErr) throw new HttpError('internal', 'Hata defteri okunamadı.', { cause: twinErr });
    const twin = (twins ?? []).find((row) => row.body.toLocaleLowerCase('tr') === body.toLocaleLowerCase('tr'));
    if (twin) {
      rowRefs.push({ prefix: 'H', id: twin.id });
      appliedIds.push(item.id);
      return;
    }
    const { data, error } = await deps.user
      .from('topic_mistakes')
      .insert({
        user_id: deps.userId,
        topic_id: item.topicId,
        body,
        task_id: item.taskId,
        ...(correction ? { correction } : {}),
        ...(item.tags.length > 0 ? { tags: item.tags } : {}),
      })
      .select('id')
      .single();
    if (error) throw new HttpError('conflict', `Hata eklenemedi: ${error.message}`, { cause: error });
    rowRefs.push({ prefix: 'H', id: data.id });
    appliedIds.push(item.id);
  } else if (item.kind === 'evidence') {
    if (!item.mistakeId) return;
    const note = item.body.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!note) return;
    const { error } = await deps.user.from('mistake_evidences').insert({
      user_id: deps.userId,
      mistake_id: item.mistakeId,
      note,
      task_id: item.taskId,
      attempt_id: item.attemptId,
      happened_on: item.happenedOn ?? today,
    });
    if (error) throw new HttpError('conflict', `Kanıt eklenemedi: ${error.message}`, { cause: error });
    rowRefs.push({ prefix: 'H', id: item.mistakeId });
    appliedIds.push(item.id);
  } else if (item.kind === 'resolve') {
    if (!item.mistakeId) return;
    const { error } = await deps.user
      .from('topic_mistakes')
      .update({ resolved_at: new Date().toISOString() })
      .eq('id', item.mistakeId)
      .is('resolved_at', null);
    if (error) throw new HttpError('conflict', `Hata kapatılamadı: ${error.message}`, { cause: error });
    rowRefs.push({ prefix: 'H', id: item.mistakeId });
    appliedIds.push(item.id);
  } else if (item.kind === 'correction') {
    if (!item.mistakeId || !item.correction) return;
    const correction = item.correction.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!correction) return;
    const { error } = await deps.user
      .from('topic_mistakes')
      .update({ correction })
      .eq('id', item.mistakeId);
    if (error) throw new HttpError('conflict', `"Doğrusu" yazılamadı: ${error.message}`, { cause: error });
    rowRefs.push({ prefix: 'H', id: item.mistakeId });
    appliedIds.push(item.id);
  }
}

function cardTitleForLog(card: AssistantCard): string {
  switch (card.type) {
    case 'change_set':
      return card.label;
    case 'plan_diff':
      return card.title;
    case 'exam_scope_set':
      return card.examTitle;
    case 'card_drafts':
      return card.title;
    case 'mistake_proposals':
      return card.title;
    case 'mas_change_set':
      return card.label;
    default:
      return card.type;
  }
}

export async function cardAction(
  deps: CardActionDeps,
  request: { messageId: string; cardId: string; op: CardOp; today: IsoDate; selectedIds?: string[] },
): Promise<CardActionResult> {
  const message = await deps.conversation.loadMessage(request.messageId);
  if (message.role !== 'assistant') refuse('Kartlar yalnızca cevaplarda olur.');
  const cards = (await deps.conversation.cardsOf([message.id])).get(message.id) ?? [];
  const index = cards.findIndex((card) => card.id === request.cardId);
  const card = cards[index];
  if (!card) throw new HttpError('not_found', 'Kart bulunamadı.');
  const nextId = `${card.type === 'plan_diff' ? 'plan' : 'card'}-${crypto.randomUUID().slice(0, 8)}`;

  let outcome: {
    card: AssistantCard;
    added: AssistantCard | null;
    invalidate: AssistantInvalidation[];
    diff?: TaskDiff[];
    warnings?: string[];
    rowRefs?: ChangeEventRowRef[];
  };
  try {
    switch (card.type) {
      case 'change_set':
        outcome = await onChangeSet(deps, card, request.op, request.today, message.id);
        break;
      case 'plan_diff':
        outcome = await onPlanDiff(deps, card, request.op, request.today, message.id, nextId);
        break;
      case 'exam_scope_set':
        outcome = await onScopeSet(deps, card, request.op);
        break;
      case 'card_drafts':
        outcome = await onCardDrafts(deps, card, request.op);
        break;
      case 'mistake_proposals':
        outcome = await onMistakeProposals(deps, card, request.op, request.today, request.selectedIds);
        break;
      case 'mas_change_set':
        return refuse('MAS geri alma kartları MAS geri alma yoluyla işlenir.');
      default:
        return refuse('Bu kartta düğme yok.');
    }
  } catch (error) {
    // The card says why its button did not work, for whoever opens the answer next.
    // The same refusal twice is not written twice (security R-16: a loop of refused presses wrote every time).
    if (
      error instanceof HttpError &&
      (card.type === 'change_set' || card.type === 'plan_diff' || card.type === 'mistake_proposals') &&
      card.error !== error.message
    ) {
      cards[index] = { ...card, error: error.message };
      await deps.conversation.saveCards(message.id, cards);
    }
    throw error;
  }

  cards[index] = outcome.card;
  if (outcome.added) cards.splice(index + 1, 0, outcome.added);
  await deps.conversation.saveCards(message.id, cards);
  const eventKind =
    request.op === 'apply'
      ? 'card_applied'
      : request.op === 'dismiss'
        ? 'card_dismissed'
        : request.op === 'undo'
          ? 'card_undone'
          : null;
  if (eventKind) {
    const actionWord =
      eventKind === 'card_applied' ? 'Kart uygulandı' : eventKind === 'card_dismissed' ? 'Kart reddedildi' : 'Kart geri alındı';
    await logChangeEvent(deps.service, {
      userId: deps.userId,
      actor: deps.actor ?? 'student',
      kind: eventKind,
      summary: `${actionWord}: ${cardTitleForLog(card)}`,
      rowRefs: outcome.rowRefs,
      cardRef: `${message.id}:${card.id}`,
      meta: { cardType: card.type, op: request.op },
    });
  }
  deps.log.info('card_action', { cardType: card.type, op: request.op, messageId: message.id });
  return {
    cards,
    invalidate: [...new Set(outcome.invalidate)],
    ...(outcome.diff ? { diff: outcome.diff } : {}),
    ...(outcome.warnings ? { warnings: outcome.warnings } : {}),
  };
}
