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

export interface HandoffRow {
  id: string;
  code: string;
  request: string;
  refs: ContextRef[];
  needs: 'write' | 'files' | 'web' | null;
  threadId: string;
  createdAt: string;
}

export interface ClientInfo {
  name: string;
  version: string | null;
}

/** A session a client stopped naming (a stateless client) goes on for this long after its last call. */
const STATELESS_SESSION_MS = 3 * 60 * 60_000;
/** A hand-off is picked up without its code only this soon after it was made. */
const LATEST_HANDOFF_MS = 60 * 60_000;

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

  /** Declares who is running this session (K9) and returns the student's previous session, if any. */
  async beginSession(
    sessionId: string,
    kind: 'chat' | 'scheduled',
    label: string | null,
  ): Promise<{ session: SessionRow; lastSession: LastSessionSummary | null }> {
    const actorKind: McpActorKind = kind === 'scheduled' ? 'claude_scheduled' : 'claude_chat';
    const cleanLabel = label ? label.replace(/\s+/g, ' ').trim().slice(0, 120) || null : null;
    const nowIso = new Date().toISOString();

    const { data: prev, error: prevErr } = await this.service
      .from('mcp_sessions')
      .select('actor_kind, actor_label, begun_at, last_seen_at')
      .eq('user_id', this.userId)
      .neq('id', sessionId)
      .order('begun_at', { ascending: false, nullsFirst: false })
      .order('last_seen_at', { ascending: false })
      .limit(1)
      .maybeSingle();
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

    const lastSession: LastSessionSummary | null = prev
      ? {
          at: prev.begun_at ?? prev.last_seen_at,
          kind: toActorKind(prev.actor_kind),
          label: prev.actor_label,
        }
      : null;

    return { session: toSession(data), lastSession };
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

  /** The thread a session writes into: made on its first visible call, named for the AI. */
  async createThread(connection: ConnectionRow, title: string, capabilities: AssistantCapabilities): Promise<string> {
    const { data, error } = await this.service
      .from('assistant_threads')
      .insert({
        user_id: this.userId,
        title: title.replace(/\s+/g, ' ').trim().slice(0, 100) || connection.name,
        capabilities: capabilities satisfies Json,
        mcp_connection_id: connection.id,
        outside_client: connection.name.slice(0, 60),
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', error.message, { cause: error });
      throw dbError('create thread', error);
    }
    return data.id;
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
   * A hand-off by its code — or, without one, the newest the student made in
   * the last hour that no session has opened yet. Opening it ties it to this
   * session; the same session may open it again.
   */
  async openHandoff(code: string | null, sessionId: string, connectionId: string): Promise<HandoffRow | null> {
    let query = this.service
      .from('mcp_handoffs')
      .select('id, code, request, refs, needs, thread_id, session_id, connection_id, created_at, expires_at')
      .eq('user_id', this.userId)
      .gt('expires_at', new Date().toISOString());
    query = code
      ? query.eq('code', code)
      : query.is('claimed_at', null).gt('created_at', new Date(Date.now() - LATEST_HANDOFF_MS).toISOString());
    const { data, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw dbError('load handoff', error);
    if (!data) return null;
    if (data.session_id !== null && data.session_id !== sessionId) {
      throw new HttpError('conflict', 'Bu devir başka bir sohbette açıldı. Tekrar\'daki düğmeden yeni bir devir başlat.');
    }
    if (data.connection_id !== null && data.connection_id !== connectionId && !code) return null;
    const { error: claimError } = await this.service
      .from('mcp_handoffs')
      .update({ session_id: sessionId, claimed_at: new Date().toISOString() })
      .eq('id', data.id)
      .eq('user_id', this.userId);
    if (claimError) throw dbError('claim handoff', claimError);
    const needs = data.needs === 'write' || data.needs === 'files' || data.needs === 'web' ? data.needs : null;
    return {
      id: data.id,
      code: data.code,
      request: data.request,
      refs: parseEach(ContextRefSchema, data.refs),
      needs,
      threadId: data.thread_id,
      createdAt: data.created_at,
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
  }): Promise<void> {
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
    });
    if (error) console.warn(JSON.stringify({ event: 'mcp_live_event_failed', message: error.message }));
  }
}
