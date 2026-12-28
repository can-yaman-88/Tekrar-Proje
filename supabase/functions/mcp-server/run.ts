// One tool call of an outside AI, run the way the study assistant runs its
// own tools — and shown in Tekrar while it runs.
//
//   1. The session is held, so two calls of one conversation never mint the
//      same handle (assistant_threads.aliases, as in a thread of Tekrar's
//      own assistant: a handle keeps meaning one row for the whole session).
//   2. A call that does something the student should see writes a question
//      and an answer into the session's thread — "🔌 Claude · Plan
//      önizlemesi" — and the answer fills as the tool runs, trace line by
//      trace line, its cards and its canvas included. The open Tekrar tab
//      hears of it over Realtime (mcp_live_events) and shows it: that is the
//      live canvas. Reads that change nothing write no row, only the event.
//   3. The tool gets the same ToolContext the assistant's tools get: the
//      student's clients, the snapshot, the handles, the answer writer.
//      Where the assistant would ask its model to write a document, the
//      outside AI's own draft is taken instead (writer.ts, OutsideWriter).
import {
  type AssistantCapabilities,
  type AssistantInvalidation,
  type AssistantUsage,
  type ContextRef,
  type StateSection,
} from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import type { StudentPreferences } from '../_shared/preferences.ts';
import type { Logger } from '../_shared/http.ts';
import { MAX_PROMPT_CHARS } from '../_shared/llm/guards.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { UserLlmSettings } from '../_shared/user-model.ts';
import { AnswerWriter } from '../assistant-chat/answer.ts';
import { buildCitations, citedHandles } from '../assistant-chat/citations.ts';
import { ConversationRepository } from '../assistant-chat/conversation.ts';
import type { ThreadHandles } from '../assistant-chat/handles.ts';
import { readQuestionFiles } from '../assistant-chat/reading.ts';
import { SnapshotRepository } from '../assistant-chat/snapshot.ts';
import type { ToolContext } from '../assistant-chat/tools/context.ts';
import { WebSourceBook } from '../assistant-chat/tools/web.ts';
import type { OutsideWriter } from '../assistant-chat/tools/writer.ts';
import { answerStructured, errorStructured, McpToolError, normalizeToolError } from './errors.ts';
import { codeOf, createDbCodeResolver, PermanentHandles } from './permanent-handles.ts';
import { renderCanvas, renderCard } from './render.ts';
import type { ConnectionRow, IdempotencyRecord, McpStore, SessionRow } from './store.ts';

/** Kept back from the worker's wall clock: the answer still has to be written. */
const WALL_CLOCK_MARGIN_MS = 15_000;
/** The longest a call holds its session. */
const LOCK_SECONDS = 400;

export interface CallDeps {
  env: Env;
  service: TypedClient;
  user: TypedClient;
  userId: string;
  log: Logger;
  settings: UserLlmSettings;
  /** Which parts the student turned off, and how they study. */
  preferences: StudentPreferences;
  store: McpStore;
  connection: ConnectionRow;
  session: SessionRow;
}

/** What a call works with: the assistant's ToolContext and the rows around it. */
export interface CallScope {
  deps: CallDeps;
  ctx: ToolContext;
  conversation: ConversationRepository;
  threadId: string;
  /** The answer row this call writes; null for a call that shows nothing. */
  answerId: string | null;
  today: IsoDate;
}

export interface CallImageBlock {
  data: string;
  mimeType: string;
}

export interface CallOutcome {
  /** What the outside AI reads. */
  text: string;
  /** Optional MCP image blocks returned alongside `text` (e.g. read_file as:"image"|"both"). */
  images?: CallImageBlock[];
  /** The answer in Tekrar, Markdown with handles; defaults to the call's label. */
  summary?: string;
  isError?: boolean;
  /** The live line, when it says more than the call's label. */
  label?: string;
  /** Structured payload merged into structuredContent beside `text` ({ ok: true, text, ... } or error). */
  structured?: Record<string, unknown>;
  /** Typed tool error when isError is true (keeps K6 error code and retryable flag). */
  error?: McpToolError;
}

/** Handoff row loaded by open_handoff.plan and carried on CallPlan so spreads preserve it. */
export interface PlannedHandoff {
  code: string;
  request: string;
  refs: ContextRef[];
  needs: 'write' | 'files' | 'web' | null;
  status: 'open' | 'claimed' | 'done';
  alreadyClaimedBy: string | null;
  doneSummary: string | null;
  threadId: string;
}

/** How a tool call is shown and what it needs before it runs. */
export interface CallPlan {
  /** The question line in Tekrar ("Plan önizlemesi: bu hafta"); null writes no row. */
  shows: string | null;
  /** The live line while it runs. */
  label: string;
  /** Rows the snapshot points at, as @ and # would. */
  refs: ContextRef[];
  /** Library files read into ctx.documents (E…). */
  files: string[];
  /** The text the snapshot ranks topics by. */
  about: string;
  /** Drafts the outside AI sent, by writer schemaName. */
  drafts: Map<string, unknown>;
  /** Rows to point at that are named by handle: resolved once the thread's handles are read. */
  pointAt?: (handles: ThreadHandles) => ContextRef[];
  /** A hand-off's own thread, which the session moves into. */
  threadId?: string | null;
  /** The question's text in the thread, when it is the student's own (a hand-off). */
  question?: string | null;
  /** Handoff metadata carried from open_handoff.plan to open_handoff.run. */
  handoff?: PlannedHandoff;
  /**
   * A MAS tool (mcp-server/mas): it reads and writes MAS rows itself and
   * needs none of the study snapshot, so none is loaded (ctx.snapshot is not
   * there to read) and its answer cites no study rows.
   */
  light?: boolean;
  /** Optional selective snapshot sections (7.3): skips DB queries for unselected sections. */
  sections?: readonly StateSection[];
  /** Tool name, raw parsed arguments (for permanent-code pre-resolution) & optional K8 idempotency key. */
  toolName?: string;
  rawArgs?: unknown;
  requestId?: string | null;
}

export const capabilitiesOf = (connection: ConnectionRow): AssistantCapabilities => ({
  write: connection.canWrite,
  web: false,
  files: true,
  mcp: false,
});

/**
 * Where the student follows this conversation in the web app, when its address
 * is known: the Dış Asistan page's readable, step-by-step log of it (which
 * replaced the old live canvas link to the assistant chat).
 */
export function liveUrl(env: Pick<Env, 'TEKRAR_WEB_URL'>, threadId: string): string | null {
  return env.TEKRAR_WEB_URL
    ? `${env.TEKRAR_WEB_URL.replace(/\/+$/, '')}/dis-asistan?konusma=${encodeURIComponent(threadId)}`
    : null;
}

async function userToday(service: TypedClient, userId: string): Promise<IsoDate> {
  const { data, error } = await service.rpc('user_today', { p_user_id: userId });
  if (error || typeof data !== 'string') throw new HttpError('internal', 'Database error during read today.', { cause: error });
  return data as IsoDate;
}

/** The answer the next question follows: the newest finished answer of the thread, or none. */
async function parentOf(service: TypedClient, userId: string, threadId: string): Promise<string | null> {
  const { data, error } = await service
    .from('assistant_messages')
    .select('id')
    .eq('thread_id', threadId)
    .eq('user_id', userId)
    .eq('role', 'assistant')
    .not('status', 'in', '("pending","running")')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load last answer.', { cause: error });
  return data?.id ?? null;
}

async function threadAliases(user: TypedClient, threadId: string): Promise<unknown> {
  const { data, error } = await user.from('assistant_threads').select('aliases').eq('id', threadId).maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load thread.', { cause: error });
  if (!data) throw new HttpError('not_found', 'Bu oturumun sohbeti silinmiş; yeni bir sohbet başlat.');
  return data.aliases;
}

/** The thread this call writes into: the hand-off's, the session's, or a new one named for the call. */
async function threadFor(deps: CallDeps, plan: CallPlan): Promise<string> {
  const { store, session, connection } = deps;
  if (plan.threadId && plan.threadId !== session.threadId) {
    await store.adoptThread(plan.threadId, connection);
    await store.bindThread(session.id, plan.threadId);
    session.threadId = plan.threadId;
    return plan.threadId;
  }
  if (session.threadId) return session.threadId;
  const threadId = await store.createThread(connection, `${connection.name}: ${plan.shows ?? plan.label}`, capabilitiesOf(connection));
  await store.bindThread(session.id, threadId);
  session.threadId = threadId;
  return threadId;
}

function usageOf(deps: CallDeps, startedAt: number, invalidate: Iterable<AssistantInvalidation>): AssistantUsage {
  return {
    provider: deps.env.LLM_PROVIDER,
    model: `🔌 ${deps.connection.name}`,
    steps: 0,
    promptChars: 0,
    promptLimit: MAX_PROMPT_CHARS,
    outputTokens: null,
    durationMs: Date.now() - startedAt,
    tokensPerSecond: null,
    slowestCallMs: null,
    handles: { D: 0, K: 0, T: 0, S: 0, H: 0, F: 0 },
    stateSent: false,
    workers: 1,
    invalidate: [...new Set(invalidate)],
  };
}

/** The student's words for a failure: what they or the outside AI can act on, never the internals. */
export function failureText(error: unknown): string {
  return normalizeToolError(error).message;
}

export interface CallResult {
  text: string;
  images?: CallImageBlock[];
  isError: boolean;
  structuredContent: Record<string, unknown>;
  threadId: string;
  answerId: string | null;
  replayed?: boolean;
}

export interface IdempotencyBackend {
  readIdempotency(toolName: string, requestId: string): Promise<IdempotencyRecord | null>;
  writeIdempotency(toolName: string, requestId: string, record: IdempotencyRecord): Promise<void>;
}

export interface ReplayedIdempotencyRecord extends IdempotencyRecord {
  structuredContent: Record<string, unknown>;
}

/**
 * Pure idempotency wrapper (K8): replays cached non-retryable outcomes with
 * `replayed: true` and skips caching retryable errors (429/5xx/lock).
 */
export async function runWithIdempotency<
  T extends { text: string; isError: boolean; structuredContent: Record<string, unknown> },
>(
  backend: IdempotencyBackend,
  key: { toolName: string; requestId: string } | null,
  execute: () => Promise<{ result: T; retryable?: boolean }>,
  onReplay: (cached: ReplayedIdempotencyRecord) => T,
): Promise<T & { replayed?: boolean }> {
  if (key) {
    const cached = await backend.readIdempotency(key.toolName, key.requestId);
    if (cached) {
      const base = cached.structuredContent ?? { ok: !cached.isError };
      const replayedRecord: ReplayedIdempotencyRecord = {
        ...cached,
        structuredContent: { ...base, replayed: true },
      };
      return { ...onReplay(replayedRecord), replayed: true };
    }
  }
  const { result, retryable } = await execute();
  if (key && !retryable) {
    await backend.writeIdempotency(key.toolName, key.requestId, {
      isError: result.isError,
      text: result.text,
      structuredContent: result.structuredContent,
    });
  }
  return result;
}

/** Runs one tool call: the rows, the context, the tool, the answer, the live line. */
export async function runCall(
  deps: CallDeps,
  plan: CallPlan,
  work: (scope: CallScope) => Promise<CallOutcome>,
): Promise<CallResult> {
  const { store, service, user, userId, env, log, connection } = deps;
  const idempotencyKey =
    plan.toolName && plan.requestId ? { toolName: plan.toolName, requestId: plan.requestId } : null;

  return await store.withLock(deps.session.id, LOCK_SECONDS, async () => {
    return await runWithIdempotency<CallResult>(
      store,
      idempotencyKey,
      async () => {
        const startedAt = Date.now();
        const threadId = await threadFor(deps, plan);
        // What every log line of this call shares (the Dış Asistan page groups by these).
        const logBase = {
          threadId,
          connection,
          callId: crypto.randomUUID(),
          tool: plan.toolName ?? null,
          sessionId: deps.session.id,
        };
        const conversation = new ConversationRepository(service, user, userId);
        const [, today] = await Promise.all([threadAliases(user, threadId), userToday(service, userId)]);
        const handles = new PermanentHandles();
        const codeResolver = createDbCodeResolver(service, user, userId);
        const capabilities = capabilitiesOf(connection);

        let answerId: string | null = null;
        if (plan.shows !== null) {
          const questionId = await conversation.insertQuestion({
            threadId,
            parentId: await parentOf(service, userId, threadId),
            text: (plan.question?.trim() || `🔌 ${connection.name} · ${plan.shows}`).slice(0, 8000),
            intent: 'chat',
            refs: plan.refs,
            capabilities,
          });
          answerId = await conversation.insertAnswer({ threadId, questionId, intent: 'chat' });
        }
        const answer = new AnswerWriter(service, userId, answerId ?? crypto.randomUUID(), answerId !== null);
        if (answerId) {
          answer.startHeartbeat();
          await store.liveEvent({ ...logBase, messageId: answerId, label: plan.label, status: 'running' });
        }

        const invalidate = new Set<AssistantInvalidation>(answerId ? ['threads'] : []);
        try {
          if (!plan.light && plan.rawArgs !== undefined) {
            await handles.resolveArguments(plan.rawArgs, codeResolver);
          }
          const repo = new SnapshotRepository(service, user, userId);
          const attachmentIds = plan.files
            .map((handle) => handles.idOf(handle, 'E'))
            .filter((id): id is string => id !== null);
          const refs: ContextRef[] = [
            ...plan.refs,
            ...(plan.pointAt?.(handles) ?? []),
            ...attachmentIds
              .filter((id) => !plan.refs.some((ref) => ref.id === id))
              .map((id) => ({ kind: 'attachment' as const, id })),
          ];
          const [snapshot, prepared] = plan.light
            ? // Never read by a MAS tool; the study snapshot is the study side's.
              [undefined as never, null]
            : await Promise.all([
                repo.load({
                  today,
                  question: plan.about,
                  refs,
                  files: [],
                  earlierFiles: [],
                  ...(plan.sections ? { sections: plan.sections } : {}),
                  preferences: deps.preferences,
                }),
                attachmentIds.length > 0
                  ? readQuestionFiles({ service, user, userId, repo }, [], attachmentIds)
                  : Promise.resolve(null),
              ]);
          if (!plan.light) handles.seedFromSnapshot(snapshot);
          const outside: OutsideWriter = { drafts: plan.drafts, asked: [] };
          const ctx: ToolContext = {
            service,
            user,
            userId,
            env,
            log,
            settings: deps.settings,
            today,
            handles,
            snapshot,
            repo,
            answer,
            deadline: startedAt + env.EDGE_WALL_CLOCK_MS - WALL_CLOCK_MARGIN_MS,
            canHandOn: () => false,
            invalidate,
            question: plan.about,
            history: [],
            images: [],
            documents: prepared?.documents ?? [],
            web: WebSourceBook.from([]),
            meter: { calls: 0, outputTokens: 0, ms: 0 },
            outside,
            patternOf: (raw) => {
              const id = handles.permanentIdOf(raw, 'O');
              return id ? { code: codeOf('O', id), id } : null;
            },
            actor: deps.session.actorKind,
            answerId,
          };
          const outcome = await work({ deps, ctx, conversation, threadId, answerId, today });

          if (handles.changed) {
            const stored = handles.toStored();
            if (stored !== null) await conversation.updateThread(threadId, { aliases: stored });
          }
          const shown = [
            ...answer.cards.map((card) => renderCard(answerId ?? '', card)),
            ...(answer.canvas ? [renderCanvas(answer.canvas)] : []),
          ];
          const link = answerId ? liveUrl(env, threadId) : null;
          const text = [outcome.text.trim(), ...shown, ...(link ? [`Tekrar'da adım adım: ${link}`] : [])]
            .filter(Boolean)
            .join('\n\n');

          if (answerId) {
            const content = (outcome.summary ?? `${plan.shows} — tamamlandı.`).trim().slice(0, 40_000);
            if (!plan.light) {
              await handles.resolveBestEffort(citedHandles(content), codeResolver).catch(() => {});
            }
            const citations = plan.light
              ? []
              : await buildCitations(user, handles, ctx.snapshot, content, ctx.web).catch(() => []);
            await answer.complete({ content, citations, usage: usageOf(deps, startedAt, invalidate) });
          }
          await store.liveEvent({
            ...logBase,
            messageId: answerId,
            label: outcome.label ?? plan.label,
            status: outcome.isError ? 'failed' : 'done',
            invalidate: [...invalidate],
            canvas: answer.canvas?.kind ?? null,
            detail: outcome.summary ?? (outcome.isError ? outcome.text : null),
            cardCount: answer.cards.length,
            durationMs: Date.now() - startedAt,
          });
          log.info('mcp_call', {
            threadId,
            shown: answerId !== null,
            cards: answer.cards.length,
            canvas: answer.canvas?.kind ?? null,
            ms: Date.now() - startedAt,
          });

          const isError = outcome.isError === true;
          let structuredContent: Record<string, unknown>;
          let retryable = false;
          if (isError) {
            if (outcome.error) {
              structuredContent = errorStructured(outcome.error);
              retryable = outcome.error.retryable;
            } else if (outcome.structured && outcome.structured.ok === false) {
              structuredContent = outcome.structured;
            } else {
              const fallback = new McpToolError('INTERNAL_ERROR', outcome.text.trim() || 'Araç başarısız oldu.', {
                retryable: false,
                ...(outcome.structured ? { details: outcome.structured } : {}),
              });
              structuredContent = errorStructured(fallback);
            }
          } else {
            structuredContent = answerStructured(text, outcome.structured);
          }

          return {
            result: {
              text,
              ...(outcome.images && outcome.images.length > 0 ? { images: outcome.images } : {}),
              isError,
              structuredContent,
              threadId,
              answerId,
            },
            retryable,
          };
        } catch (error) {
          const mcpErr = normalizeToolError(error);
          const message = mcpErr.message;
          log.error('mcp_call_failed', {
            code: mcpErr.code,
            retryable: mcpErr.retryable,
            message: error instanceof Error ? error.message : String(error),
          });
          if (answerId) await answer.fail(message, null);
          await store.liveEvent({
            ...logBase,
            messageId: answerId,
            label: `${plan.label}: ${message}`,
            status: 'failed',
            detail: message,
            durationMs: Date.now() - startedAt,
          });
          return {
            result: {
              text: message,
              isError: true,
              structuredContent: errorStructured(mcpErr),
              threadId,
              answerId,
            },
            retryable: mcpErr.retryable,
          };
        } finally {
          answer.stopHeartbeat();
        }
      },
      (cached) => ({
        text: cached.text,
        isError: cached.isError,
        structuredContent: cached.structuredContent,
        threadId: deps.session.threadId ?? '',
        answerId: null,
      }),
    );
  });
}
