// /functions/v1/mcp-server — Tekrar as an MCP server (Streamable HTTP).
//
//   GET  …/.well-known/oauth-protected-resource   who signs callers in (RFC 9728)
//   POST …                                        JSON-RPC: initialize, tools, prompts, resources, ping
//   DELETE …                                      the client ends its session
//
// 1. The caller is the student, through an outside AI they approved on
//    /oauth/consent (Supabase Auth's OAuth 2.1 server): an ordinary access
//    token of theirs, checked as the web app's is. Without one: 401 and the
//    address of the metadata above, from which the client signs in by itself.
// 2. The OAuth client the token names is the connection (mcp_connections):
//    Settings lists it, renames it, turns its writing off, removes it.
// 3. initialize opens a session (Mcp-Session-Id); every tool call of the
//    session writes into one assistant thread, which the open Tekrar tab
//    shows live (run.ts).
// 4. tools/call runs the study assistant's own tools (tools.ts). A call may
//    take a while — a plan preview asks the planner — so it is answered as an
//    SSE stream that keeps the connection warm, when the client takes one.
//
// verify_jwt is off for this function (config.toml): the gateway's 401 would
// carry no WWW-Authenticate challenge, and a client could never find out how
// to sign in. The token is checked here instead, on every request.
import { OUTSIDE_AI_ORIGINS, withCors } from '../_shared/cors.ts';
import { APP } from '../_shared/domain/app-name.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { type Logger, readBodyText } from '../_shared/http.ts';
import { readPreferences } from '../_shared/preferences.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { authenticateMcp, bearerOf, type McpCaller, protectedResourceMetadata, unauthorized } from './auth.ts';
import { errorStructured, McpToolError, normalizeToolError } from './errors.ts';
import { closedModuleError } from './modules.ts';
import { getPrompt, INSTRUCTIONS, listPrompts, RESOURCES, SERVER_INFO } from './guide.ts';
import {
  acceptsEventStream,
  isRequest,
  type JsonRpcMessage,
  JsonRpcMessageSchema,
  jsonBody,
  MCP_CORS_HEADERS,
  negotiateVersion,
  RPC_ERRORS,
  RpcError,
  rpcError,
  type RpcResponse,
  rpcResult,
  streamedResponse,
  textResult,
  type ToolContentBlock,
  type ToolResult,
  toolResult,
} from './protocol.ts';
import { type CallDeps, runCall } from './run.ts';
import { type ClientInfo, type ConnectionRow, McpStore, type SessionRow } from './store.ts';
import { listedTool, toolByName, TOOLS } from './tools.ts';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;
const keepAlive = (promise: Promise<unknown>) => {
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(promise);
};

function createLogger(requestId: string): Logger {
  const write = (level: 'info' | 'error', event: string, data?: Record<string, unknown>) =>
    console[level](JSON.stringify({ level, fn: 'mcp-server', requestId, event, ...data }));
  return { info: (event, data) => write('info', event, data), error: (event, data) => write('error', event, data) };
}

interface RequestScope {
  caller: McpCaller;
  store: McpStore;
  connection: ConnectionRow;
  log: Logger;
  req: Request;
}

const clientInfoOf = (params: unknown): ClientInfo | null => {
  const info = (params as { clientInfo?: { name?: unknown; version?: unknown } } | null)?.clientInfo;
  if (!info || typeof info.name !== 'string' || info.name.trim().length === 0) return null;
  return { name: info.name.trim(), version: typeof info.version === 'string' ? info.version : null };
};

/** The session a request belongs to: the one it names, or — for a client that names none — its latest. */
async function sessionOf(scope: RequestScope): Promise<SessionRow> {
  const named = scope.req.headers.get('mcp-session-id');
  const version = negotiateVersion(scope.req.headers.get('mcp-protocol-version'));
  if (!named) return scope.store.statelessSession(scope.connection.id, version);
  const session = await scope.store.session(named, scope.connection.id);
  if (!session) {
    throw new RpcError(RPC_ERRORS.invalidRequest, 'Oturum bulunamadı; yeniden bağlan (initialize).', {
      sessionExpired: true,
      code: 'SESSION_EXPIRED',
    });
  }
  return session;
}

async function callTool(scope: RequestScope, params: unknown): Promise<ToolResult> {
  const { name, arguments: args } = (params ?? {}) as { name?: unknown; arguments?: unknown };
  const def = typeof name === 'string' ? toolByName(name) : undefined;
  if (!def) {
    const err = new McpToolError('NOT_FOUND', `Böyle bir araç yok: ${String(name)}`);
    return textResult(err.message, true, errorStructured(err));
  }
  const parsed = def.input.safeParse(args ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'argümanlar'}: ${issue.message}`);
    const err = new McpToolError('INVALID_PARAMS', `Argümanlar geçersiz — ${issues.join('; ')}`, {
      details: {
        issues: parsed.error.issues.slice(0, 10).map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return textResult(err.message, true, errorStructured(err));
  }
  const { connection, store, caller, log } = scope;
  if (def.writes && !def.readOnlyArgs?.(parsed.data) && !connection.canWrite) {
    const err = new McpToolError(
      'WRITE_DISABLED',
      `${connection.name} için ${APP.at} yazma izni kapalı: planı, görevleri, hata defterini değiştiremezsin. ` +
        'Öğrenci Ayarlar → Dış yapay zekâ bağlantıları\'ndan açabilir; o zamana kadar ne yapacağını söyle.',
    );
    return textResult(err.message, true, errorStructured(err));
  }
  const env = getEnv();
  const service = createServiceClient(env);
  try {
    await enforceRateLimit(service, caller.userId, 'mcp');
    const [session, settings, preferences] = await Promise.all([
      sessionOf(scope),
      readUserLlmSettings(service, caller.userId),
      readPreferences(service, caller.userId),
    ]);
    // A part the student turned off: said kindly, before anything is read or written.
    const closed = closedModuleError(def.name, preferences.hiddenModules, parsed.data);
    if (closed) {
      log.info('tool_module_closed', { tool: def.name });
      return textResult(closed.message, true, errorStructured(closed));
    }
    const deps: CallDeps = { env, service, user: caller.userClient, userId: caller.userId, log, settings, preferences, store, connection, session };
    const plan = await def.plan(parsed.data, deps);
    const rawRequestId = (parsed.data as { requestId?: unknown } | null)?.requestId;
    const planWithMeta = {
      ...plan,
      toolName: def.name,
      rawArgs: parsed.data,
      requestId: typeof rawRequestId === 'string' && rawRequestId.trim().length > 0 ? rawRequestId.trim() : null,
    };
    const result = await runCall(deps, planWithMeta, (callScope) => def.run(callScope, parsed.data, planWithMeta));
    log.info('tool_call', {
      tool: def.name,
      isError: result.isError,
      replayed: result.replayed === true,
      threadId: result.threadId,
      shown: result.answerId !== null,
      ...(result.images?.length ? { images: result.images.length } : {}),
    });
    if (result.images && result.images.length > 0) {
      const blocks: ToolContentBlock[] = [
        { type: 'text', text: result.text },
        ...result.images.map((img) => ({ type: 'image' as const, data: img.data, mimeType: img.mimeType })),
      ];
      return toolResult(blocks, { isError: result.isError, structuredContent: result.structuredContent });
    }
    return textResult(result.text, result.isError, result.structuredContent);
  } catch (error) {
    if (error instanceof RpcError) throw error;
    const mcpErr = normalizeToolError(error);
    log.error('tool_failed', {
      tool: def.name,
      code: mcpErr.code,
      retryable: mcpErr.retryable,
      message: error instanceof Error ? error.message : String(error),
    });
    return textResult(mcpErr.message, true, errorStructured(mcpErr));
  }
}

async function readResource(scope: RequestScope, params: unknown) {
  const uri = (params as { uri?: unknown } | null)?.uri;
  if (uri === 'tekrar://guide') return { contents: [{ uri, mimeType: 'text/markdown', text: INSTRUCTIONS }] };
  if (uri === 'tekrar://state') {
    const result = await callTool(scope, { name: 'get_state', arguments: { full: true } });
    const text = result.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    return { contents: [{ uri, mimeType: 'text/plain', text }] };
  }
  throw new RpcError(RPC_ERRORS.resourceNotFound, `Böyle bir kaynak yok: ${String(uri)}`);
}

/** One request, answered. initialize also says which session it opened. */
async function answer(scope: RequestScope, message: JsonRpcMessage & { id: string | number; method: string }): Promise<{ response: RpcResponse; sessionId?: string }> {
  try {
    switch (message.method) {
      case 'initialize': {
        const params = (message.params ?? {}) as { protocolVersion?: unknown };
        const version = negotiateVersion(params.protocolVersion);
        const connection = await scope.store.connection(scope.caller.clientId, clientInfoOf(message.params));
        const session = await scope.store.createSession(connection.id, version);
        scope.log.info('initialize', { client: connection.name, version, sessionId: session.id });
        return {
          sessionId: session.id,
          response: rpcResult(message.id, {
            protocolVersion: version,
            capabilities: {
              tools: { listChanged: false },
              prompts: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              logging: {},
            },
            serverInfo: SERVER_INFO,
            instructions: INSTRUCTIONS,
          }),
        };
      }
      case 'ping':
        return { response: rpcResult(message.id, {}) };
      case 'tools/list':
        return { response: rpcResult(message.id, { tools: TOOLS.map(listedTool) }) };
      case 'tools/call':
        return { response: rpcResult(message.id, await callTool(scope, message.params)) };
      case 'prompts/list':
        return { response: rpcResult(message.id, { prompts: listPrompts() }) };
      case 'prompts/get': {
        const params = (message.params ?? {}) as { name?: unknown; arguments?: unknown };
        const args = Object.fromEntries(
          Object.entries((params.arguments ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value ?? '')]),
        );
        return { response: rpcResult(message.id, getPrompt(String(params.name ?? ''), args)) };
      }
      case 'resources/list':
        return { response: rpcResult(message.id, { resources: RESOURCES }) };
      case 'resources/templates/list':
        return { response: rpcResult(message.id, { resourceTemplates: [] }) };
      case 'resources/read':
        return { response: rpcResult(message.id, await readResource(scope, message.params)) };
      case 'logging/setLevel':
        return { response: rpcResult(message.id, {}) };
      case 'completion/complete':
        return { response: rpcResult(message.id, { completion: { values: [], hasMore: false } }) };
      default:
        throw new RpcError(RPC_ERRORS.methodNotFound, `Desteklenmeyen yöntem: ${message.method}`);
    }
  } catch (error) {
    if (!(error instanceof RpcError)) scope.log.error('rpc_failed', { method: message.method, message: error instanceof Error ? error.message : String(error) });
    return { response: rpcError(message.id, error instanceof HttpError ? new RpcError(RPC_ERRORS.internal, error.message) : error) };
  }
}

Deno.serve(async (req) =>
  withCors(req, req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await handle(req), MCP_CORS_HEADERS, OUTSIDE_AI_ORIGINS),
);

async function handle(req: Request): Promise<Response> {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  const log = createLogger(requestId);
  const env = getEnv();
  const path = new URL(req.url).pathname;
  if (path.endsWith('/.well-known/oauth-protected-resource')) return jsonBody(protectedResourceMetadata(env));
  // No stream of the server's own: it never sends anything unasked.
  if (req.method === 'GET') return new Response(null, { status: 405, headers: { Allow: 'POST, DELETE' } });
  if (req.method !== 'POST' && req.method !== 'DELETE') return new Response(null, { status: 405 });

  const token = bearerOf(req);
  if (!token) return unauthorized(env, false);
  const service = createServiceClient(env);
  const caller = await authenticateMcp(token, env, service).catch(() => null);
  if (!caller) return unauthorized(env, true);
  const store = new McpStore(service, caller.userId);

  try {
    if (req.method === 'DELETE') {
      const sessionId = req.headers.get('mcp-session-id');
      if (sessionId && /^[0-9a-f-]{36}$/i.test(sessionId)) await store.endSession(sessionId);
      return new Response(null, { status: 204 });
    }

    let body: unknown;
    // Security R-14: upload_file takes 1.5 MB as base64; a little more for the rest.
    const text = await readBodyText(req, 4 * 1024 * 1024);
    try {
      body = JSON.parse(text);
    } catch {
      return jsonBody(rpcError(null, new RpcError(RPC_ERRORS.parse, 'Geçersiz JSON.')), 400);
    }
    const batch = Array.isArray(body);
    const items: unknown[] = Array.isArray(body) ? body : [body];
    const parsed = items.map((item) => JsonRpcMessageSchema.safeParse(item));
    if (parsed.length === 0 || parsed.some((item) => !item.success)) {
      return jsonBody(rpcError(null, new RpcError(RPC_ERRORS.invalidRequest, 'Geçersiz JSON-RPC mesajı.')), 400);
    }
    const messages = parsed.map((item) => item.data!);
    const requests = messages.filter(isRequest);
    // Notifications (initialized, cancelled) and the client's own responses need no answer.
    if (requests.length === 0) return new Response(null, { status: 202 });

    const initializing = requests.some((message) => message.method === 'initialize');
    const connection = initializing
      ? await store.connection(caller.clientId, clientInfoOf(requests.find((message) => message.method === 'initialize')?.params))
      : await store.connection(caller.clientId, null);
    const scope: RequestScope = { caller, store, connection, log, req };

    // A tool call alone, from a client that takes a stream: answered as one, kept warm while it runs.
    if (!batch && requests[0]!.method === 'tools/call' && acceptsEventStream(req)) {
      const work = answer(scope, requests[0]!).then((done) => done.response);
      return streamedResponse(work, {}, keepAlive);
    }

    const answered: RpcResponse[] = [];
    let sessionId: string | undefined;
    for (const message of requests) {
      const done = await answer(scope, message);
      answered.push(done.response);
      sessionId ??= done.sessionId;
    }
    const sessionLost = answered.some((response) => (response.error?.data as { sessionExpired?: boolean } | undefined)?.sessionExpired);
    return jsonBody(batch ? answered : answered[0], sessionLost ? 404 : 200, sessionId ? { 'Mcp-Session-Id': sessionId } : {});
  } catch (error) {
    log.error('request_failed', { message: error instanceof Error ? error.message : String(error) });
    const message = error instanceof HttpError && error.status < 500 ? error.message : 'Sunucuda beklenmeyen bir sorun çıktı.';
    return jsonBody(rpcError(null, new RpcError(RPC_ERRORS.internal, message)), error instanceof HttpError ? error.status : 500);
  }
}
