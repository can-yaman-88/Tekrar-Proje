// POST /functions/v1/assistant-chat
//   { action: 'send', threadId?, parentId?, text, intent?, contextRefs?, fileIds?, examScopeAnswer?, capabilities, model?, effort?, today }
//   { action: 'regenerate', questionId, capabilities, model?, effort?, today }   → another answer, a sibling of the last
//   { action: 'cancel', answerId }                                     → the answer stops at its next step
//   { action: 'starters', today }                                      → what a new conversation opens with
//   { action: 'card_action', messageId, cardId, op, today }            → a button on a card
//   { action: 'add_directive', text }                                  → a standing plan rule from the drawer
//   { action: 'save_artifact', messageId, topicId, taskId? }           → the canvas document as a PDF attachment
//   { action: 'update_artifact', messageId, changes }                  → the student's edits from the document page
//   { action: 'preview_artifact', messageId, draft? }                  → the document's PDF, shown, not kept
//   { action: 'quiz_result', messageId, answers, today }               → the canvas quiz, scored and recorded
//   { action: 'quiz_cards', messageId }                                → its wrong answers as cards, on the student's word
//   { action: 'quiz_mistakes', messageId }                             → its wrong answers into the mistake book, with the key
//   { action: 'mcp_refresh', serverId }                                → ask an MCP server what it offers
//   { action: 'continue', answerId, token }                            → (itself) an answer handed on to this worker
//
// 1. Authenticate; every read after this is the caller's own (RLS), every
//    write is filtered by their id.
// 2. A question is written, its files tied to it, and an empty answer row
//    started — the app watches that row fill as the answer is worked on.
// 3. runTurn (turn.ts): the student read, the model asked in steps, the
//    tools run through the app's own planners and RPCs.
// 4. The response says how the answer ended and which data changed, so the
//    app refreshes exactly those screens. It is kept alive while the answer
//    is worked on, which may take longer than the gateway waits for a silent
//    request; if the worker is shut down first, the answer says so on its row.
//    An answer that needs more than this worker's life hands on to a fresh one
//    (relay.ts): the response then says "running", and the row says the rest.
import {
  type AssistantAddDirectiveResponse,
  type AssistantCancelResponse,
  type AssistantCardActionResponse,
  type AssistantContinueResponse,
  AssistantRequestSchema,
  type AssistantStartersResponse,
  type AssistantTurnResponse,
  DEFAULT_ASSISTANT_CAPABILITIES,
  type ExamScopeAnswer,
  type ExamScopePickerCard,
} from '../_shared/contracts/assistant.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, keepAliveJsonResponse, type Logger, readJson, runInBackground } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import type { ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { readUserLlmSettings, type UserLlmSettings } from '../_shared/user-model.ts';
import { isEmptyDirectives } from '../generate-weekly-plan/directives.ts';
import { abandonLiveAnswers, AnswerWriter } from './answer.ts';
import { addQuizCards, addQuizMistakes, previewArtifact, recordQuizResult, saveArtifact, updateArtifact } from './artifacts.ts';
import { cardAction } from './cards.ts';
import { ConversationRepository, type MessageRow } from './conversation.ts';
import { intentOf } from './guide.ts';
import { describeCanvas, type HistoryTurn } from './prompt.ts';
import { loadStarters } from './starters.ts';
import { refreshMcpServer } from './tools/mcp.ts';
import { interpretStandingRule, loadDirectiveRefs, saveStandingRule } from './tools/notebook.ts';
import { readPreferences } from '../_shared/preferences.ts';
import { carriedFiles } from './reading.ts';
import { noteRequestArrival, RELAY_FROM_HEADER, type RelayLink, relayLinkOf, RelayStore, WORKER_ID } from './relay.ts';
import { continueTurn, failureMessage, readSavedTurn, runTurn, type TurnDeps, type TurnInput } from './turn.ts';

/** How many earlier answers on the branch show their cards to the model. */
const HISTORY_CARD_ANSWERS = 4;

/**
 * The student's model and thinking level for this thread: picked now, picked
 * for the thread, or Settings'. Each falls back on its own: a thread with its
 * own model and no level of its own thinks as Settings says.
 */
function withChoice(
  settings: UserLlmSettings,
  models: readonly (string | null | undefined)[],
  efforts: readonly (ReasoningEffort | null | undefined)[] = [],
): UserLlmSettings {
  const model = models.find((pick): pick is string => typeof pick === 'string' && pick.trim().length > 0);
  const effort = efforts.find((pick): pick is ReasoningEffort => typeof pick === 'string');
  return { ...settings, model: model ?? settings.model, effort: effort ?? settings.effort };
}

/** The branch as the model reads it, with the cards the last few answers showed. */
async function historyOf(conversation: ConversationRepository, branch: readonly MessageRow[]): Promise<HistoryTurn[]> {
  const answers = branch.filter((message) => message.role === 'assistant').slice(-HISTORY_CARD_ANSWERS);
  const ids = answers.map((message) => message.id);
  const [cards, canvas] = await Promise.all([conversation.cardsOf(ids), conversation.canvasOf(ids)]);
  return branch
    .filter((message) => message.role === 'user' || message.status === 'complete' || message.content.length > 0)
    .map((message) => {
      const document = canvas.get(message.id);
      return {
        role: message.role,
        content: message.content,
        cards: cards.get(message.id) ?? [],
        canvas: document ? describeCanvas(document) : null,
        refs: message.role === 'user' ? message.contextRefs : [],
      };
    });
}

/** The picker card the answer came from, checked to be in this thread and to offer these topics. */
async function pickerFor(
  conversation: ConversationRepository,
  threadId: string,
  answer: ExamScopeAnswer,
): Promise<ExamScopePickerCard> {
  const message = await conversation.loadMessage(answer.messageId);
  if (message.threadId !== threadId) throw new HttpError('bad_request', 'Konu seçici bu sohbete ait değil.');
  const card = (await conversation.cardsOf([message.id])).get(message.id)?.find((item) => item.id === answer.cardId);
  if (!card || card.type !== 'exam_scope_picker') throw new HttpError('not_found', 'Konu seçici bulunamadı.');
  const offered = new Set(card.topics.map((topic) => topic.id));
  if (answer.topicIds.some((id) => !offered.has(id))) {
    throw new HttpError('bad_request', 'Seçilen konulardan biri bu sınavın dersine ait değil.');
  }
  return card;
}

// The worker is being shut down — its wall clock ran out, or its memory —
// while answers are still being written: each says so, rather than spinning
// until the app decides it was abandoned.
addEventListener('beforeunload', (event) => {
  const reason = (event as Event & { detail?: { reason?: unknown } }).detail?.reason ?? null;
  console.warn(JSON.stringify({ fn: 'assistant-chat', event: 'worker_shutdown', reason }));
  void abandonLiveAnswers(
    'Sunucunun bu cevaba ayırabildiği süre doldu. Yeniden iste; sık oluyorsa Ayarlar’dan daha hızlı bir model seç.',
  );
});

function respondTurn(deps: TurnDeps, turn: TurnInput, requestId: string, link: RelayLink | null): Response {
  return keepAliveJsonResponse(
    async () => {
      const result = await runTurn(deps, turn, link);
      const body: AssistantTurnResponse = {
        threadId: turn.threadId,
        questionId: turn.questionId,
        answerId: turn.answerId,
        status: result.status,
        invalidate: result.invalidate,
      };
      return body;
    },
    (error) => {
      // runTurn writes its own failures on the row; this is only what escaped it.
      deps.log.error('turn_escaped', { message: error instanceof Error ? error.message : String(error) });
      return { error: { code: 'internal', message: 'Cevap yazılırken bir sorun çıktı. Tekrar dene.', requestId } };
    },
  );
}

Deno.serve(
  createHandler('assistant-chat', async (req, { log, identify, requestId }) => {
    const env = getEnv();
    noteRequestArrival(env, req.headers.get(RELAY_FROM_HEADER) === WORKER_ID);
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = AssistantRequestSchema.parse(await readJson(req));
    const conversation = new ConversationRepository(service, userClient, userId);
    const deps = (settings: UserLlmSettings): TurnDeps => ({
      service,
      user: userClient,
      userId,
      env,
      log,
      settings,
      conversation,
    });

    switch (body.action) {
      case 'send': {
        await enforceRateLimit(service, userId, 'assistant');
        const settings = await readUserLlmSettings(service, userId);
        const thread = body.threadId
          ? await conversation.loadThread(body.threadId)
          : await conversation.createThread(body.capabilities, body.model, body.newThreadId, body.taskId, body.effort);
        if (body.threadId) {
          await conversation.assertIdle(thread.id);
          await conversation.updateThread(thread.id, {
            capabilities: body.capabilities,
            ...(body.model ? { llmModel: body.model } : {}),
            ...(body.effort ? { llmEffort: body.effort } : {}),
          });
        }
        const branch = await conversation.branch(thread.id, body.parentId);
        if (branch.length > 0 && branch.at(-1)?.role !== 'assistant') {
          throw new HttpError('bad_request', 'Bir soru ancak bir cevabın ardından gelebilir.');
        }
        const picker = body.examScopeAnswer ? await pickerFor(conversation, thread.id, body.examScopeAnswer) : null;
        // Rehber reads only: none of the toggles, nor the student's state.
        const intent = intentOf(branch, body.intent);
        const capabilities = intent === 'guide' ? DEFAULT_ASSISTANT_CAPABILITIES : body.capabilities;
        const sendState = intent === 'guide' ? false : body.sendState;

        const questionId = await conversation.insertQuestion({
          threadId: thread.id,
          parentId: body.parentId,
          text: body.text,
          intent,
          refs: body.contextRefs,
          capabilities,
        });
        const files = await conversation.attachFiles(questionId, body.fileIds, body.textOnlyFileIds);
        const earlierFiles = await conversation.filesOf(branch.filter((m) => m.role === 'user').map((m) => m.id));
        const answerId = await conversation.insertAnswer({ threadId: thread.id, questionId, intent });
        log.info('question', { threadId: thread.id, questionId, files: files.length, refs: body.contextRefs.length });

        return respondTurn(deps(withChoice(settings, [body.model, thread.llmModel], [body.effort, thread.llmEffort])), {
          threadId: thread.id,
          threadAliases: thread.aliases,
          questionId,
          answerId,
          question: body.text,
          intent,
          refs: body.contextRefs,
          capabilities,
          sendState,
          today: body.today,
          history: await historyOf(conversation, branch),
          files,
          earlierFiles,
          carried: carriedFiles(
            branch.filter((message) => message.role === 'user'),
            earlierFiles,
            { fileIds: body.fileIds, refs: body.contextRefs },
          ),
          examScopeAnswer: picker && body.examScopeAnswer ? { answer: body.examScopeAnswer, picker } : null,
          firstAnswer: !branch.some((message) => message.role === 'assistant'),
        }, requestId, relayLinkOf(req, env));
      }

      case 'regenerate': {
        await enforceRateLimit(service, userId, 'assistant');
        const settings = await readUserLlmSettings(service, userId);
        const question = await conversation.loadMessage(body.questionId);
        if (question.role !== 'user') throw new HttpError('bad_request', 'Yalnızca bir soru yeniden cevaplanabilir.');
        const thread = await conversation.loadThread(question.threadId);
        await conversation.assertIdle(thread.id);
        await conversation.updateThread(thread.id, {
          capabilities: body.capabilities,
          ...(body.model ? { llmModel: body.model } : {}),
          ...(body.effort ? { llmEffort: body.effort } : {}),
        });
        const branch = await conversation.branch(thread.id, question.id);
        const earlier = branch.slice(0, -1);
        const files = await conversation.filesOf([question.id]);
        const earlierFiles = await conversation.filesOf(earlier.filter((m) => m.role === 'user').map((m) => m.id));
        const answerId = await conversation.insertAnswer({ threadId: thread.id, questionId: question.id, intent: question.intent });
        log.info('regenerate', { threadId: thread.id, questionId: question.id });

        return respondTurn(deps(withChoice(settings, [body.model, thread.llmModel], [body.effort, thread.llmEffort])), {
          threadId: thread.id,
          threadAliases: thread.aliases,
          questionId: question.id,
          answerId,
          question: question.content,
          intent: question.intent,
          refs: question.contextRefs,
          capabilities: body.capabilities,
          sendState: body.sendState,
          today: body.today,
          history: await historyOf(conversation, earlier),
          files,
          earlierFiles,
          carried: carriedFiles(
            earlier.filter((message) => message.role === 'user'),
            earlierFiles,
            { fileIds: files.map((file) => file.id), refs: question.contextRefs },
          ),
          examScopeAnswer: null,
          firstAnswer: !earlier.some((message) => message.role === 'assistant'),
        }, requestId, relayLinkOf(req, env));
      }

      case 'continue': {
        // The token is spent here: the same hand-off arriving twice continues the answer once.
        const claimed = await new RelayStore(service, userId).claim(body.answerId, body.token);
        if (!claimed) throw new HttpError('not_found', 'Devam edilecek bir cevap yok.');
        const saved = readSavedTurn(claimed.state);
        if (!saved || saved.input.answerId !== body.answerId) throw new HttpError('conflict', 'Bu cevabın kaydı okunamadı.');
        const link = relayLinkOf(req, env);
        runInBackground(
          (async () => {
            const settings = await readUserLlmSettings(service, userId);
            const thread = await conversation.loadThread(saved.input.threadId);
            const question = await conversation.loadMessage(saved.input.questionId);
            const branch = await conversation.branch(thread.id, question.parentId);
            const [files, earlierFiles, history] = await Promise.all([
              conversation.filesOf([question.id]),
              conversation.filesOf(branch.filter((message) => message.role === 'user').map((message) => message.id)),
              historyOf(conversation, branch),
            ]);
            const input: TurnInput = { ...saved.input, threadAliases: thread.aliases, history, files, earlierFiles, examScopeAnswer: null };
            log.info('continue', { answerId: body.answerId, workers: saved.progress.workers, phase: saved.progress.phase, step: saved.progress.step });
            await continueTurn(deps(withChoice(settings, [thread.llmModel], [thread.llmEffort])), input, saved.progress, link);
          })().catch(async (error) => {
            // What runTurn cannot write itself (the thread or the branch would not load): said on the row.
            log.error('continue_failed', { answerId: body.answerId, message: error instanceof Error ? error.message : String(error) });
            await new AnswerWriter(service, userId, body.answerId).fail(failureMessage(error), null);
          }),
        );
        const response: AssistantContinueResponse = { answerId: body.answerId, accepted: true };
        return jsonResponse(response);
      }

      case 'cancel': {
        const cancelled = await conversation.cancel(body.answerId);
        const response: AssistantCancelResponse = { answerId: body.answerId, cancelled };
        return jsonResponse(response);
      }

      case 'starters': {
        const response: AssistantStartersResponse = {
          cards: await loadStarters({ user: userClient, userId }, body.today),
        };
        return jsonResponse(response);
      }

      case 'card_action': {
        await enforceRateLimit(service, userId, 'card_actions');
        const settings = await readUserLlmSettings(service, userId);
        const result = await cardAction(deps(settings), body);
        const response: AssistantCardActionResponse = {
          messageId: body.messageId,
          cardId: body.cardId,
          cards: result.cards,
          invalidate: result.invalidate,
        };
        return jsonResponse(response);
      }

      case 'add_directive':
        return jsonResponse(await addDirective({ service, user: userClient, userId, env, log }, body.text));

      case 'save_artifact': {
        await enforceRateLimit(service, userId, 'assistant');
        const response = await saveArtifact({ service, user: userClient, userId }, body);
        log.info('artifact_saved', { messageId: body.messageId, attachmentId: response.attachmentId });
        return jsonResponse(response);
      }

      case 'update_artifact': {
        await enforceRateLimit(service, userId, 'card_actions');
        const response = await updateArtifact({ service, user: userClient, userId }, body);
        log.info('artifact_updated', { messageId: body.messageId, fields: Object.keys(body.changes) });
        return jsonResponse(response);
      }

      case 'preview_artifact': {
        await enforceRateLimit(service, userId, 'assistant');
        const response = await previewArtifact({ service, user: userClient, userId }, body);
        log.info('artifact_previewed', { messageId: body.messageId, bytes: response.bytes, draft: body.draft !== undefined });
        return jsonResponse(response);
      }

      case 'quiz_result': {
        await enforceRateLimit(service, userId, 'card_actions');
        const settings = await readUserLlmSettings(service, userId);
        const response = await recordQuizResult(
          {
            service,
            user: userClient,
            userId,
            model: settings.model ?? env.LLM_MODEL ?? 'tekrar-canvas',
            llm: () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort),
          },
          body,
        );
        log.info('quiz_scored', { messageId: body.messageId, recorded: response.artifact.kind === 'quiz' ? response.artifact.result?.recorded : null });
        return jsonResponse(response);
      }

      case 'quiz_cards': {
        // A writer call for the twins: kept alive while it writes, its failure in the body.
        await enforceRateLimit(service, userId, 'cards');
        const settings = await readUserLlmSettings(service, userId);
        const llm = () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
        return keepAliveJsonResponse(
          async () => {
            const response = await addQuizCards({ service, user: userClient, userId, llm }, body.messageId);
            log.info('quiz_cards', { messageId: body.messageId, cardsAdded: response.cardsAdded });
            return response;
          },
          (error) => {
            log.error('quiz_cards_failed', { message: error instanceof Error ? error.message : String(error) });
            const http = error instanceof HttpError ? error : error instanceof LlmError ? error.toHttpError() : null;
            return {
              error: { code: http?.code ?? 'internal', message: http?.message ?? 'Kartlar yazılamadı. Tekrar dene.', requestId },
            };
          },
        );
      }

      case 'quiz_mistakes': {
        await enforceRateLimit(service, userId, 'card_actions');
        const response = await addQuizMistakes({ service, user: userClient, userId }, body.messageId);
        log.info('quiz_mistakes', { messageId: body.messageId, mistakesAdded: response.mistakesAdded });
        return jsonResponse(response);
      }

      case 'mcp_refresh': {
        await enforceRateLimit(service, userId, 'assistant');
        const response = await refreshMcpServer({ service, user: userClient, userId }, body.serverId);
        log.info('mcp_refreshed', { serverId: body.serverId, tools: response.tools.length, failed: response.error !== null });
        return jsonResponse(response);
      }
    }
  }),
);

/** A rule typed into the memory drawer: read like "her hafta …" in a plan request, saved, described back. */
async function addDirective(
  deps: { service: TypedClient; user: TypedClient; userId: string; env: ReturnType<typeof getEnv>; log: Logger },
  text: string,
): Promise<AssistantAddDirectiveResponse> {
  await enforceRateLimit(deps.service, deps.userId, 'assistant');
  const { data: today, error } = await deps.service.rpc('user_today', { p_user_id: deps.userId });
  if (error || typeof today !== 'string') throw new HttpError('internal', 'Database error during read today.', { cause: error });
  const settings = await readUserLlmSettings(deps.service, deps.userId);
  const [refs, { studyStyle }] = await Promise.all([loadDirectiveRefs(deps.user, today), readPreferences(deps.user, deps.userId)]);
  const reading = await interpretStandingRule({ env: deps.env, settings }, text, refs, today, studyStyle);
  if (isEmptyDirectives(reading.directives)) {
    throw new HttpError(
      'bad_request',
      reading.warnings[0] ?? 'Bu kuraldan plana uygulanabilecek bir ayar çıkmadı. Örneğin: "her hafta cuma hafif olsun".',
    );
  }
  const directiveId = await saveStandingRule(deps.service, deps.userId, text, reading.directives, null);
  deps.log.info('directive_added', { directiveId, lines: reading.lines.length });
  return { directiveId, label: text, lines: reading.lines, warnings: reading.warnings };
}
