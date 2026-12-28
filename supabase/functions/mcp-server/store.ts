// What the MCP server keeps: the outside AIs the student approved, their
// sessions and the thread each writes, the hand-offs waiting for them and the
// live events the open Tekrar tab hears of. All with the service role, every
// query filtered by the student's id.
import type { AssistantCapabilities, AssistantInvalidation, CanvasArtifact } from '../_shared/contracts/assistant.contract.ts';
import { ContextRefSchema, type ContextRef, parseEach } from '../_shared/contracts/assistant.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { type OutsideAiKind, outsideAiKindOf, outsideAiName } from '../_shared/domain/outside-ai.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { McpToolError } from './errors.ts';

export type McpActorKind = 'claude_chat' | 'claude_scheduled';

export interface ConnectionRow {
  id: string;
  clientId: string;
  clientName: string;
  kind: OutsideAiKind;
  label: string | null;
  canWrite: boolean;
  /** What Tekrar calls it on screen. */
  name: string;
}

export interface SessionRow {
  id: string;
  connectionId: string;
  threadId: string | null;
  protocolVersion: string;
  actorKind: McpActorKind;
  actorLabel: string | null;
  begunAt: string | null;
}

export interface LastSessionSummary {
  at: string;
  kind: McpActorKind;
  label: string | null;
}

export interface IdempotencyRecord {
  isError: boolean;
  text: string;
  structuredContent: Record<string, unknown> | null;
}

export type HandoffStatus = 'open' | 'claimed' | 'done';

export interface HandoffRow {
  id: string;
  code: string;
  request: string;
  refs: ContextRef[];
  needs: 'write' | 'files' | 'web' | null;
  threadId: string;
  status: HandoffStatus;
  claimedAt: string | null;
  claimedByLabel: string | null;
  alreadyClaimedBy: string | null;
  doneSummary: string | null;
  doneAt: string | null;
  createdAt: string;
}

export interface ClientInfo {
  name: string;
  version: string | null;
}

/** A session a client stopped naming (a stateless client) goes on for this long after its last call. */
const STATELESS_SESSION_MS = 3 * 60 * 60_000;

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

type ConnectionRecord = {
  id: string;
  client_id: string;
  client_name: string;
  kind: string;
  label: string | null;
  can_write: boolean;
};

const CONNECTION_COLUMNS = 'id, client_id, client_name, kind, label, can_write';

function toConnection(row: ConnectionRecord): ConnectionRow {
  const kind = (['claude', 'claude_code', 'chatgpt', 'gemini', 'cursor', 'codex'] as const).find((value) => value === row.kind) ?? 'other';
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    kind,
    label: row.label,
    canWrite: row.can_write,
    name: outsideAiName({ label: row.label, kind, clientName: row.client_name }),
  };
}

const SESSION_COLUMNS = 'id, connection_id, thread_id, protocol_version, actor_kind, actor_label, begun_at';

function toActorKind(value: string | null | undefined): McpActorKind {
  return value === 'claude_scheduled' ? 'claude_scheduled' : 'claude_chat';
}

function toSession(row: {
  id: string;
  connection_id: string;
  thread_id: string | null;
  protocol_version: string;
  actor_kind: string;
  actor_label: string | null;
  begun_at: string | null;
}): SessionRow {
  return {
    id: row.id,
    connectionId: row.connection_id,
    threadId: row.thread_id,
    protocolVersion: row.protocol_version,
    actorKind: toActorKind(row.actor_kind),
    actorLabel: row.actor_label,
    begunAt: row.begun_at,
  };
}

export class McpStore {
  constructor(
    private readonly service: TypedClient,
    readonly userId: string,
  ) {}

  /**
   * The connection for this OAuth client, made on its first call. What the
   * client says it is (initialize) names it; the student's own name and
   * write switch are never touched here.
   */
  async connection(clientId: string, info: ClientInfo | null): Promise<ConnectionRow> {
    const { data: found, error } = await this.service
      .from('mcp_connections')
      .select(CONNECTION_COLUMNS)
      .eq('user_id', this.userId)
      .eq('client_id', clientId)
      .maybeSingle();
    if (error) throw dbError('load connection', error);
    const described = info
      ? { client_name: info.name.slice(0, 120) || 'Dış yapay zekâ', client_version: info.version?.slice(0, 60) ?? null, kind: outsideAiKindOf(info.name) }
      : {};
    if (found) {
      const { data, error: updateError } = await this.service
        .from('mcp_connections')
        .update({ ...described, last_seen_at: new Date().toISOString() })
        .eq('id', found.id)
        .eq('user_id', this.userId)
        .select(CONNECTION_COLUMNS)
        .single();
      if (updateError) throw dbError('touch connection', updateError);
      return toConnection(data);
    }
    const { data, error: insertError } = await this.service
      .from('mcp_connections')
      .insert({ user_id: this.userId, client_id: clientId, ...described })
      .select(CONNECTION_COLUMNS)
      .single();
    if (insertError) {
      if (insertError.code === '23514') throw new HttpError('conflict', insertError.message, { cause: insertError });
      // Two first calls at once: the other one made it.
      if (insertError.code === '23505') return this.connection(clientId, info);
      throw dbError('create connection', insertError);
    }
    return toConnection(data);
  }

  async createSession(connectionId: string, protocolVersion: string): Promise<SessionRow> {
    const { data, error } = await this.service
      .from('mcp_sessions')
      .insert({ user_id: this.userId, connection_id: connectionId, protocol_version: protocolVersion })
      .select(SESSION_COLUMNS)
      .single();
    if (error) throw dbError('create session', error);
    return toSession(data);
  }

  /** A session by the id the client sends back; null when it is not this connection's (or gone). */
  async session(id: string, connectionId: string): Promise<SessionRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data, error } = await this.service
      .from('mcp_sessions')
      .select(SESSION_COLUMNS)
      .eq('id', id)
      .eq('user_id', this.userId)
      .eq('connection_id', connectionId)
      .maybeSingle();
    if (error) throw dbError('load session', error);
    return data ? toSession(data) : null;
  }

  /** A client that sends no session id keeps writing into the session it used last, for a few hours. */
  async statelessSession(connectionId: string, protocolVersion: string): Promise<SessionRow> {
    const { data, error } = await this.service
      .from('mcp_sessions')
      .select(`${SESSION_COLUMNS}, last_seen_at`)
      .eq('user_id', this.userId)
      .eq('connection_id', connectionId)
      .order('last_seen_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw dbError('load last session', error);
    if (data && Date.now() - Date.parse(data.last_seen_at) < STATELESS_SESSION_MS) {
      return toSession(data);
    }
    return this.createSession(connectionId, protocolVersion);
  }

  /** Declares who is running this session (K9), persists the durable marker (6.1), and returns the student's previous session, if any. */
  async beginSession(
    sessionId: string,
    kind: 'chat' | 'scheduled',
    label: string | null,
  ): Promise<{ session: SessionRow; lastSession: LastSessionSummary | null }> {
    const actorKind: McpActorKind = kind === 'scheduled' ? 'claude_scheduled' : 'claude_chat';
    const cleanLabel = label ? label.replace(/\s+/g, ' ').trim().slice(0, 120) || null : null;
    const nowIso = new Date().toISOString();

    const [{ data: marker, error: markerErr }, { data: prevSession, error: prevErr }] = await Promise.all([
      this.service
        .from('mcp_last_sessions')
        .select('last_session_id, last_at, last_kind, last_label, prev_session_id, prev_at, prev_kind, prev_label')
        .eq('user_id', this.userId)
        .maybeSingle(),
      this.service
        .from('mcp_sessions')
        .select('id, actor_kind, actor_label, begun_at, last_seen_at')
        .eq('user_id', this.userId)
        .neq('id', sessionId)
        .not('begun_at', 'is', null)
        .order('begun_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (markerErr) throw dbError('load session marker', markerErr);
    if (prevErr) throw dbError('load previous session', prevErr);

    const { data, error } = await this.service
      .from('mcp_sessions')
      .update({
        actor_kind: actorKind,
        actor_label: cleanLabel,
        begun_at: nowIso,
        last_seen_at: nowIso,
      })
      .eq('id', sessionId)
      .eq('user_id', this.userId)
      .select(SESSION_COLUMNS)
      .single();
    if (error) throw dbError('begin session', error);

    // Preserve previous session across calls within the same session and across mcp_sessions pruning.
    let prev: { id: string | null; at: string; kind: McpActorKind; label: string | null } | null = null;
    if (marker) {
      if (marker.last_session_id !== sessionId) {
        prev = {
          id: marker.last_session_id,
          at: marker.last_at,
          kind: toActorKind(marker.last_kind),
          label: marker.last_label,
        };
      } else if (marker.prev_at) {
        prev = {
          id: marker.prev_session_id,
          at: marker.prev_at,
          kind: toActorKind(marker.prev_kind),
          label: marker.prev_label,
        };
      }
    } else if (prevSession) {
      prev = {
        id: prevSession.id,
        at: prevSession.begun_at ?? prevSession.last_seen_at,
        kind: toActorKind(prevSession.actor_kind),
        label: prevSession.actor_label,
      };
    }

    const { error: upsertErr } = await this.service.from('mcp_last_sessions').upsert(
      {
        user_id: this.userId,
        last_session_id: sessionId,
        last_at: nowIso,
        last_kind: actorKind,
        last_label: cleanLabel,
        prev_session_id: prev?.id ?? null,
        prev_at: prev?.at ?? null,
        prev_kind: prev?.kind ?? null,
        prev_label: prev?.label ?? null,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' },
    );
    if (upsertErr) console.warn(JSON.stringify({ event: 'mcp_last_sessions_upsert_failed', message: upsertErr.message }));

    const lastSession: LastSessionSummary | null = prev
      ? { at: prev.at, kind: prev.kind, label: prev.label }
      : null;

    return { session: toSession(data), lastSession };
  }

  /**
   * Resolves `"last_claude_session"` for `changes_since` (6.1): returns the start of the
   * most recent Claude session recorded via `begin_session` BEFORE `currentSessionId`
   * (or the latest recorded session if `currentSessionId` has not called `begin_session`).
   * Survives `mcp_sessions` pruning via `mcp_last_sessions`.
   */
  async lastClaudeSession(currentSessionId: string): Promise<LastSessionSummary | null> {
    const { data: marker, error: markerErr } = await this.service
      .from('mcp_last_sessions')
      .select('last_session_id, last_at, last_kind, last_label, prev_at, prev_kind, prev_label')
      .eq('user_id', this.userId)
      .maybeSingle();
    if (markerErr) throw dbError('load last claude session', markerErr);
    if (marker) {
      if (marker.last_session_id === currentSessionId) {
        return marker.prev_at
          ? { at: marker.prev_at, kind: toActorKind(marker.prev_kind), label: marker.prev_label }
          : null;
      }
      return { at: marker.last_at, kind: toActorKind(marker.last_kind), label: marker.last_label };
    }
    const { data: fallback, error: fbErr } = await this.service
      .from('mcp_sessions')
      .select('actor_kind, actor_label, begun_at')
      .eq('user_id', this.userId)
      .neq('id', currentSessionId)
      .not('begun_at', 'is', null)
      .order('begun_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (fbErr) throw dbError('load fallback claude session', fbErr);
    return fallback?.begun_at
      ? { at: fallback.begun_at, kind: toActorKind(fallback.actor_kind), label: fallback.actor_label }
      : null;
  }

  async readIdempotency(toolName: string, requestId: string): Promise<IdempotencyRecord | null> {
    const { data, error } = await this.service
      .from('mcp_idempotency_keys')
      .select('is_error, result_text, structured_content')
      .eq('user_id', this.userId)
      .eq('tool_name', toolName)
      .eq('request_id', requestId)
      .maybeSingle();
    if (error) throw dbError('read idempotency key', error);
    if (!data) return null;
    const structured =
      data.structured_content && typeof data.structured_content === 'object' && !Array.isArray(data.structured_content)
        ? (data.structured_content as Record<string, unknown>)
        : null;
    return {
      isError: data.is_error,
      text: data.result_text,
      structuredContent: structured,
    };
  }

  async writeIdempotency(toolName: string, requestId: string, record: IdempotencyRecord): Promise<void> {
    const { error } = await this.service.from('mcp_idempotency_keys').upsert(
      {
        user_id: this.userId,
        tool_name: toolName.slice(0, 80),
        request_id: requestId.slice(0, 128),
        is_error: record.isError,
        result_text: record.text.slice(0, 200_000),
        structured_content: (record.structuredContent ?? null) as Json,
      },
      { onConflict: 'user_id,tool_name,request_id', ignoreDuplicates: true },
    );
    if (error) console.warn(JSON.stringify({ event: 'mcp_idempotency_write_failed', message: error.message }));
  }

  async endSession(id: string): Promise<void> {
    const { error } = await this.service.from('mcp_sessions').delete().eq('id', id).eq('user_id', this.userId);
    if (error) throw dbError('end session', error);
  }

  async bindThread(sessionId: string, threadId: string): Promise<void> {
    const { error } = await this.service
      .from('mcp_sessions')
      .update({ thread_id: threadId, last_seen_at: new Date().toISOString() })
      .eq('id', sessionId)
      .eq('user_id', this.userId);
    if (error) throw dbError('bind thread', error);
  }

  /**
   * The thread this session's next call writes into: the one it has while
   * there is room, else its connection's record — one thread per connected
   * AI, not one per chat. The database picks (or opens) it under a lock.
   */
  async callThread(connection: ConnectionRow, sessionId: string, capabilities: AssistantCapabilities): Promise<string> {
    const { data, error } = await this.service.rpc('mcp_call_thread', {
      p_user_id: this.userId,
      p_connection_id: connection.id,
      p_session_id: sessionId,
      p_client: connection.name,
      p_capabilities: capabilities satisfies Json,
    });
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', error.message, { cause: error });
      if (error.code === 'P0002') throw new HttpError('not_found', error.message, { cause: error });
      throw dbError('open the record', error);
    }
    return data;
  }

  /** One call's question and its (still empty) answer, at the end of the thread. */
  async appendCall(call: {
    threadId: string;
    text: string;
    refs: readonly ContextRef[];
    capabilities: AssistantCapabilities;
    actor: McpActorKind;
  }): Promise<{ questionId: string; answerId: string }> {
    const { data, error } = await this.service
      .rpc('mcp_append_call', {
        p_user_id: this.userId,
        p_thread_id: call.threadId,
        p_text: call.text,
        p_refs: [...call.refs] satisfies Json,
        p_capabilities: call.capabilities satisfies Json,
        p_actor: call.actor,
      })
      .single();
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', 'Bu işlem sohbete eklenemedi; tekrar dene.', { cause: error });
      if (error.code === 'P0002') throw new HttpError('not_found', error.message, { cause: error });
      throw dbError('write the call', error);
    }
    return { questionId: data.question_id, answerId: data.answer_id };
  }

  /**
   * Holds the session for one call: two calls of one conversation never run
   * at once, or they would hand the same handle to two rows. Waits for the
   * one before it to finish (or its lock to run out).
   */
  async withLock<T>(sessionId: string, seconds: number, work: () => Promise<T>): Promise<T> {
    const waitUntil = Date.now() + 60_000;
    for (;;) {
      const { data, error } = await this.service.rpc('mcp_session_lock', { p_session_id: sessionId, p_user_id: this.userId, p_seconds: seconds });
      if (error) throw dbError('lock session', error);
      if (data === true) break;
      if (Date.now() > waitUntil) {
        throw new McpToolError('LOCK_BUSY', 'Bu oturumda başka bir araç hâlâ çalışıyor; biraz sonra tekrar dene.', {
          retryable: true,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    try {
      return await work();
    } finally {
      const { error } = await this.service.rpc('mcp_session_unlock', { p_session_id: sessionId, p_user_id: this.userId });
      if (error) console.warn(JSON.stringify({ event: 'mcp_unlock_failed', message: error.message }));
    }
  }

  /**
   * Opens a hand-off by code (6.4, R16): handoffs never expire and a code ALWAYS
   * returns its full content even if another session already claimed or finished it
   * (`alreadyClaimedBy` names that session). Without a code, claims the newest `open`
   * handoff for this connection (or unassigned).
   */
  async openHandoff(
    code: string | null,
    sessionId: string,
    connectionId: string,
    claimLabel: string,
  ): Promise<HandoffRow | null> {
    const columns =
      'id, code, request, refs, needs, thread_id, session_id, connection_id, status, claimed_at, claimed_by_label, done_summary, done_at, created_at';
    let query = this.service.from('mcp_handoffs').select(columns).eq('user_id', this.userId);
    query = code ? query.eq('code', code) : query.eq('status', 'open');
    const { data, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw dbError('load handoff', error);
    if (!data) return null;
    if (!code && data.connection_id !== null && data.connection_id !== connectionId) return null;

    const cleanLabel = claimLabel.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Dış yapay zekâ';
    let status: HandoffStatus = data.status === 'claimed' || data.status === 'done' ? data.status : 'open';
    let claimedAt = data.claimed_at;
    let claimedByLabel = data.claimed_by_label;
    let alreadyClaimedBy: string | null = null;

    if (status === 'open') {
      const nowIso = new Date().toISOString();
      const { error: claimError } = await this.service
        .from('mcp_handoffs')
        .update({
          status: 'claimed',
          session_id: sessionId,
          claimed_at: nowIso,
          claimed_by_label: cleanLabel,
        })
        .eq('id', data.id)
        .eq('user_id', this.userId);
      if (claimError) throw dbError('claim handoff', claimError);
      status = 'claimed';
      claimedAt = nowIso;
      claimedByLabel = cleanLabel;
    } else if (data.session_id !== sessionId) {
      const owner = data.claimed_by_label || 'başka bir oturum';
      alreadyClaimedBy = status === 'done' ? `${owner} (tamamlandı)` : owner;
    }

    const needs = data.needs === 'write' || data.needs === 'files' || data.needs === 'web' ? data.needs : null;
    return {
      id: data.id,
      code: data.code,
      request: data.request,
      refs: parseEach(ContextRefSchema, data.refs),
      needs,
      threadId: data.thread_id,
      status,
      claimedAt,
      claimedByLabel,
      alreadyClaimedBy,
      doneSummary: data.done_summary,
      doneAt: data.done_at,
      createdAt: data.created_at,
    };
  }

  /** Lists handoffs in the student's persistent queue, optionally filtered by status (6.4). */
  async listHandoffs(status?: HandoffStatus | 'all'): Promise<HandoffRow[]> {
    const columns =
      'id, code, request, refs, needs, thread_id, status, claimed_at, claimed_by_label, done_summary, done_at, created_at';
    let query = this.service.from('mcp_handoffs').select(columns).eq('user_id', this.userId);
    if (status && status !== 'all') query = query.eq('status', status);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(50);
    if (error) throw dbError('list handoffs', error);
    return (data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      request: row.request,
      refs: parseEach(ContextRefSchema, row.refs),
      needs: row.needs === 'write' || row.needs === 'files' || row.needs === 'web' ? row.needs : null,
      threadId: row.thread_id,
      status: row.status === 'claimed' || row.status === 'done' ? row.status : 'open',
      claimedAt: row.claimed_at,
      claimedByLabel: row.claimed_by_label,
      alreadyClaimedBy: null,
      doneSummary: row.done_summary,
      doneAt: row.done_at,
      createdAt: row.created_at,
    }));
  }

  /** Updates a handoff's queue state (`claimed` or `done` + optional summary) (6.4). */
  async updateHandoff(
    code: string,
    nextStatus: 'claimed' | 'done',
    summary: string | null,
    claimLabel: string,
    sessionId: string,
  ): Promise<HandoffRow> {
    const columns =
      'id, code, request, refs, needs, thread_id, status, claimed_at, claimed_by_label, done_summary, done_at, created_at';
    const { data: existing, error: loadErr } = await this.service
      .from('mcp_handoffs')
      .select(columns)
      .eq('user_id', this.userId)
      .eq('code', code)
      .maybeSingle();
    if (loadErr) throw dbError('load handoff for update', loadErr);
    if (!existing) {
      throw new McpToolError('NOT_FOUND', `${code} kodlu bir devir bulunamadı.`, { details: { code } });
    }

    const nowIso = new Date().toISOString();
    const cleanLabel = claimLabel.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Dış yapay zekâ';
    const cleanSummary = summary ? summary.replace(/\s+/g, ' ').trim().slice(0, 2000) || null : null;

    const patch =
      nextStatus === 'done'
        ? {
            status: 'done',
            done_summary: cleanSummary ?? existing.done_summary,
            done_at: nowIso,
            claimed_at: existing.claimed_at ?? nowIso,
            claimed_by_label: existing.claimed_by_label ?? cleanLabel,
          }
        : {
            status: 'claimed',
            session_id: sessionId,
            claimed_at: nowIso,
            claimed_by_label: cleanLabel,
            done_at: null,
          };

    const { data: updated, error: updateErr } = await this.service
      .from('mcp_handoffs')
      .update(patch)
      .eq('id', existing.id)
      .eq('user_id', this.userId)
      .select(columns)
      .single();
    if (updateErr) throw dbError('update handoff', updateErr);

    return {
      id: updated.id,
      code: updated.code,
      request: updated.request,
      refs: parseEach(ContextRefSchema, updated.refs),
      needs: updated.needs === 'write' || updated.needs === 'files' || updated.needs === 'web' ? updated.needs : null,
      threadId: updated.thread_id,
      status: updated.status === 'claimed' || updated.status === 'done' ? updated.status : 'open',
      claimedAt: updated.claimed_at,
      claimedByLabel: updated.claimed_by_label,
      alreadyClaimedBy: null,
      doneSummary: updated.done_summary,
      doneAt: updated.done_at,
      createdAt: updated.created_at,
    };
  }

  /** A thread made for a hand-off takes on the AI that opened it. */
  async adoptThread(threadId: string, connection: ConnectionRow): Promise<void> {
    const { error } = await this.service
      .from('assistant_threads')
      .update({ mcp_connection_id: connection.id, outside_client: connection.name.slice(0, 60) })
      .eq('id', threadId)
      .eq('user_id', this.userId);
    if (error) console.warn(JSON.stringify({ event: 'mcp_adopt_thread_failed', message: error.message }));
  }

  /** One line for the open Tekrar tab. Best effort: a lost line never fails the call. */
  async liveEvent(event: {
    threadId: string;
    messageId: string | null;
    connection: ConnectionRow;
    label: string;
    status: 'running' | 'done' | 'failed';
    invalidate?: readonly AssistantInvalidation[];
    canvas?: CanvasArtifact['kind'] | null;
    /** The tool call this line belongs to: its running and finished lines share it. */
    callId?: string | null;
    tool?: string | null;
    sessionId?: string | null;
    /** A short readable summary for the Dış Asistan log. */
    detail?: string | null;
    cardCount?: number;
    durationMs?: number | null;
  }): Promise<void> {
    const detail = event.detail ? event.detail.trim().slice(0, 2000) : '';
    const tool = event.tool ? event.tool.trim().slice(0, 80) : '';
    const { error } = await this.service.from('mcp_live_events').insert({
      user_id: this.userId,
      thread_id: event.threadId,
      message_id: event.messageId,
      connection_id: event.connection.id,
      client: event.connection.name.slice(0, 60),
      label: event.label.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Araç çalıştı',
      status: event.status,
      invalidate: [...new Set(event.invalidate ?? [])].slice(0, 20),
      canvas: event.canvas ?? null,
      call_id: event.callId ?? null,
      tool: tool || null,
      session_id: event.sessionId ?? null,
      detail: detail || null,
      card_count: Math.max(0, Math.min(50, Math.round(event.cardCount ?? 0))),
      duration_ms:
        event.durationMs == null ? null : Math.max(0, Math.min(3_600_000, Math.round(event.durationMs))),
    });
    if (error) console.warn(JSON.stringify({ event: 'mcp_live_event_failed', message: error.message }));
  }
}
