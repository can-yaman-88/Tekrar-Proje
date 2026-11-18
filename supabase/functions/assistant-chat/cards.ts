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
// A proposal counts its days from the day it was made, so it is applied on
// that day or asked for again.
import {
  type AssistantCard,
  type AssistantInvalidation,
  AssistantUsageSchema,
  type CardDraftsCard,
  type CardOp,
  type ChangeSetCard,
  type ExamScopeSetCard,
  type PlanDiffCard,
} from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import type { Logger } from '../_shared/http.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { UserLlmSettings } from '../_shared/user-model.ts';
import { WeeklyPlanRepository } from '../generate-weekly-plan/repository.ts';
import type { ConversationRepository } from './conversation.ts';
import { applyRun } from './tools/checkin-engine.ts';
import { weeklyPreviewCard } from './tools/plan-preview.ts';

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
}

export interface CardActionResult {
  cards: AssistantCard[];
  invalidate: AssistantInvalidation[];
}

const TASK_FAMILIES: AssistantInvalidation[] = ['tasks', 'checkins', 'capacity', 'topics', 'threads'];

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

async function onChangeSet(
  deps: CardActionDeps,
  card: ChangeSetCard,
  op: CardOp,
  today: IsoDate,
  messageId: string,
): Promise<{ card: ChangeSetCard; added: AssistantCard | null; invalidate: AssistantInvalidation[] }> {
  if (op === 'dismiss') {
    if (card.status !== 'proposed') refuse('Yalnızca bir öneri reddedilebilir.');
    return { card: { ...card, status: 'dismissed' }, added: null, invalidate: ['threads'] };
  }
  if (op === 'apply') {
    if (card.status !== 'proposed' || card.proposal === null) refuse('Bu öneri artık uygulanamaz.');
    if (card.proposal.reportDate !== today) {
      throw new HttpError('conflict', 'Bu öneri başka bir gün için hazırlanmıştı; günler kaydı. Asistandan yeniden iste.');
    }
    const run = await applyRun(
      { service: deps.service, user: deps.user, userId: deps.userId, model: await modelOf(deps, messageId) },
      today,
      card.proposal.changes,
      card.label,
    );
    return {
      card: { ...card, status: 'applied', dailyLogId: run.dailyLogId, lines: run.lines.slice(0, 100), error: null },
      added: null,
      invalidate: TASK_FAMILIES,
    };
  }
  if (op === 'undo') {
    if (card.status !== 'applied' || card.dailyLogId === null) refuse('Bu değişikliğin geri alınacak bir kaydı yok.');
    const { error } = await deps.user.rpc('revert_daily_checkin', { p_daily_log_id: card.dailyLogId });
    if (error) throw undoError(error.message);
    return { card: { ...card, status: 'reverted' }, added: null, invalidate: TASK_FAMILIES };
  }
  return refuse('Bu kartta böyle bir düğme yok.');
}

async function onPlanDiff(
  deps: CardActionDeps,
  card: PlanDiffCard,
  op: CardOp,
  today: IsoDate,
  messageId: string,
  nextId: string,
): Promise<{ card: PlanDiffCard; added: AssistantCard | null; invalidate: AssistantInvalidation[] }> {
  if (op === 'dismiss') {
    if (card.status !== 'preview') refuse('Yalnızca bir önizleme kapatılabilir.');
    return { card: { ...card, status: 'dismissed' }, added: null, invalidate: ['threads'] };
  }

  if (card.source === 'weekly_run') {
    if (op === 'apply') {
      if (card.status !== 'preview' || card.runId === null) refuse('Bu önizleme artık uygulanamaz.');
      await new WeeklyPlanRepository(deps.service, deps.userId).applyRun(card.runId);
      return {
        card: { ...card, status: 'applied', error: null },
        added: null,
        invalidate: ['tasks', 'weekly-plan', 'capacity', 'topics', 'threads', 'directives'],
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
    return { card: { ...card, status: 'dismissed' }, added: fresh, invalidate: ['weekly-plan', 'threads'] };
  }

  // exam_cram: the check-in engine's sprint.
  if (op === 'apply') {
    if (card.status !== 'preview' || card.proposal === null) refuse('Bu sınav planı artık uygulanamaz.');
    if (card.proposal.reportDate !== today) {
      throw new HttpError('conflict', 'Bu plan başka bir gün için hazırlanmıştı. Asistandan yeniden iste.');
    }
    const run = await applyRun(
      { service: deps.service, user: deps.user, userId: deps.userId, model: await modelOf(deps, messageId) },
      today,
      card.proposal.changes,
      card.title,
    );
    return { card: { ...card, status: 'applied', dailyLogId: run.dailyLogId, error: null }, added: null, invalidate: TASK_FAMILIES };
  }
  if (op === 'undo') {
    if (card.status !== 'applied' || card.dailyLogId === null) refuse('Bu plan uygulanmamış.');
    const { error } = await deps.user.rpc('revert_daily_checkin', { p_daily_log_id: card.dailyLogId });
    if (error) throw undoError(error.message);
    return { card: { ...card, status: 'reverted' }, added: null, invalidate: TASK_FAMILIES };
  }
  return refuse('Sınav planı zaten yalnızca kendi görevlerini değiştirir; üstüne ekleme gerekmez.');
}

async function onScopeSet(
  deps: CardActionDeps,
  card: ExamScopeSetCard,
  op: CardOp,
): Promise<{ card: ExamScopeSetCard; added: AssistantCard | null; invalidate: AssistantInvalidation[] }> {
  if (op !== 'undo') refuse('Bu kartta yalnızca geri alma var.');
  if (card.status !== 'set') refuse('Bu kapsam zaten geri alınmış.');
  const { error } = await deps.user.rpc('set_exam_topics', { p_exam_id: card.examId, p_topic_ids: card.previousTopicIds });
  if (error) throw new HttpError('conflict', 'Sınav kapsamı geri alınamadı.', { cause: error });
  return { card: { ...card, status: 'reverted' }, added: null, invalidate: ['exams', 'topics', 'threads'] };
}

async function onCardDrafts(
  deps: CardActionDeps,
  card: CardDraftsCard,
  op: CardOp,
): Promise<{ card: CardDraftsCard; added: AssistantCard | null; invalidate: AssistantInvalidation[] }> {
  if (card.status !== 'draft') refuse(card.status === 'approved' ? 'Bu kartlar zaten onaylandı.' : 'Bu kartlardan vazgeçildi.');
  if (op === 'apply') {
    const { error } = await deps.user.from('cards').update({ status: 'active' }).in('id', card.cardIds).eq('status', 'draft');
    if (error) throw new HttpError('conflict', 'Kartlar onaylanamadı.', { cause: error });
    return { card: { ...card, status: 'approved' }, added: null, invalidate: ['cards', 'threads'] };
  }
  if (op === 'dismiss') {
    const { error } = await deps.user.from('cards').delete().in('id', card.cardIds).eq('status', 'draft');
    if (error) throw new HttpError('conflict', 'Taslak kartlar silinemedi.', { cause: error });
    return { card: { ...card, status: 'discarded' }, added: null, invalidate: ['cards', 'threads'] };
  }
  return refuse('Bu kartta yalnızca onaylama ve vazgeçme var.');
}

export async function cardAction(
  deps: CardActionDeps,
  request: { messageId: string; cardId: string; op: CardOp; today: IsoDate },
): Promise<CardActionResult> {
  const message = await deps.conversation.loadMessage(request.messageId);
  if (message.role !== 'assistant') refuse('Kartlar yalnızca cevaplarda olur.');
  const cards = (await deps.conversation.cardsOf([message.id])).get(message.id) ?? [];
  const index = cards.findIndex((card) => card.id === request.cardId);
  const card = cards[index];
  if (!card) throw new HttpError('not_found', 'Kart bulunamadı.');
  const nextId = `${card.type === 'plan_diff' ? 'plan' : 'card'}-${crypto.randomUUID().slice(0, 8)}`;

  let outcome: { card: AssistantCard; added: AssistantCard | null; invalidate: AssistantInvalidation[] };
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
      default:
        return refuse('Bu kartta düğme yok.');
    }
  } catch (error) {
    // The card says why its button did not work, for whoever opens the answer next.
    if (error instanceof HttpError && (card.type === 'change_set' || card.type === 'plan_diff')) {
      cards[index] = { ...card, error: error.message };
      await deps.conversation.saveCards(message.id, cards);
    }
    throw error;
  }

  cards[index] = outcome.card;
  if (outcome.added) cards.splice(index + 1, 0, outcome.added);
  await deps.conversation.saveCards(message.id, cards);
  deps.log.info('card_action', { cardType: card.type, op: request.op, messageId: message.id });
  return { cards, invalidate: [...new Set(outcome.invalidate)] };
}
