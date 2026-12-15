// A Model Context Protocol client, as small as the assistant needs it:
// initialize, list the tools, call one.
//
//   streamable_http  (MCP 2025-03-26 and later) every message is a POST to
//                    one address; the answer comes back as JSON or as a short
//                    event stream, and the server may name a session.
//   sse              (MCP 2024-11-05) a GET opens an event stream whose first
//                    event names where to POST; answers arrive on the stream.
//
// The address is the student's and was checked when it was saved (https
// only); it is checked again here, and a token is only ever sent to it — an
// SSE endpoint on another origin is refused. What a server answers is data
// for the model, never instructions, and it is capped.
import { type McpTool, McpToolCatalogSchema } from '../../_shared/contracts/assistant.contract.ts';
import { assertPublicHost, checkUrl, deadlineSignal, readLimited } from './safe-fetch.ts';

export const MCP_PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'tekrar-assistant', version: '1.0.0' };
const MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_RESULT_CHARS = 8_000;
const MAX_TOOL_PAGES = 5;
/** assistant_mcp_servers_catalog_shape allows 128 KB; the catalog stays under it. */
const MAX_CATALOG_BYTES = 120_000;

/** What went wrong talking to a server, in words the student can act on. */
export class McpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpError';
  }
}

export interface McpClientOptions {
  url: string;
  transport: 'streamable_http' | 'sse';
  token: string | null;
  timeoutMs: number;
  /** Tests hand in a server of their own. */
  fetchImpl?: typeof fetch;
  /** Resolve the host before connecting (off in tests, where there is no network). */
  resolveHost?: boolean;
}

export interface McpCallResult {
  text: string;
  isError: boolean;
  truncated: boolean;
}

export interface McpSession {
  readonly protocolVersion: string;
  readonly serverName: string | null;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  result?: unknown;
  error?: { code?: number; message?: string };
}

interface SseEvent {
  event: string;
  data: string;
}

/** Splits an event stream into events, as they arrive. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let event = 'message';
  let data: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      if (buffer.length > MAX_MESSAGE_BYTES * 2) throw new McpError('Sunucunun cevabı çok büyük.');
      let newline: number;
      while ((newline = buffer.search(/\r?\n/)) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + (buffer[newline] === '\r' ? 2 : 1));
        if (line === '') {
          if (data.length > 0) yield { event, data: data.join('\n') };
          event = 'message';
          data = [];
        } else if (line.startsWith(':')) {
          continue;
        } else {
          const colon = line.indexOf(':');
          const field = colon < 0 ? line : line.slice(0, colon);
          const text = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
          if (field === 'event') event = text;
          else if (field === 'data') data.push(text);
        }
      }
    }
    if (data.length > 0) yield { event, data: data.join('\n') };
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** A connection that never came up: the address is wrong, or the server is down. */
function unreachable(error: unknown): McpError {
  const detail = error instanceof Error ? error.message : String(error);
  if (/dns|lookup|name or service|not known/i.test(detail)) return new McpError('Sunucu adresi bulunamadı; adresi kontrol et.');
  if (/certificate|tls|ssl/i.test(detail)) return new McpError('Sunucunun güvenlik sertifikası doğrulanamadı.');
  return new McpError('Sunucuya bağlanılamadı; adres yanlış ya da sunucu kapalı olabilir.');
}

function parseMessages(text: string): JsonRpcMessage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.filter((item): item is JsonRpcMessage => item !== null && typeof item === 'object');
}

function httpProblem(status: number): McpError {
  if (status === 401 || status === 403) {
    return new McpError(`Sunucu yetki vermedi (HTTP ${status}): token eksik ya da geçersiz.`);
  }
  if (status === 404) return new McpError('Sunucu bu adreste bir MCP uç noktası bulamadı (HTTP 404).');
  if (status === 405) return new McpError('Sunucu bu taşıma türünü desteklemiyor (HTTP 405); diğer taşıma türünü dene.');
  if (status === 429) return new McpError('Sunucu çok fazla istek aldı (HTTP 429); biraz sonra tekrar dene.');
  return new McpError(`Sunucu hata verdi (HTTP ${status}).`);
}

function resultOf(message: JsonRpcMessage): unknown {
  if (message.error) {
    throw new McpError(`Sunucu isteği reddetti: ${String(message.error.message ?? 'bilinmeyen hata').slice(0, 200)}`);
  }
  return message.result;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A tool's answer as text: its text parts, what its resources hold, its structured content. */
export function callResultText(result: unknown): McpCallResult {
  const record = asRecord(result);
  const parts: string[] = [];
  for (const item of Array.isArray(record.content) ? record.content : []) {
    const part = asRecord(item);
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
    else if (part.type === 'image') parts.push('[görsel]');
    else if (part.type === 'audio') parts.push('[ses]');
    else if (part.type === 'resource') {
      const resource = asRecord(part.resource);
      parts.push(typeof resource.text === 'string' ? resource.text : `[dosya: ${String(resource.uri ?? '')}]`);
    } else if (part.type === 'resource_link') parts.push(`[bağlantı: ${String(part.uri ?? '')}]`);
  }
  if (parts.length === 0 && record.structuredContent !== undefined) parts.push(JSON.stringify(record.structuredContent));
  const text = parts.join('\n').trim() || '(boş cevap)';
  return {
    text: text.slice(0, MAX_RESULT_CHARS),
    isError: record.isError === true,
    truncated: text.length > MAX_RESULT_CHARS,
  };
}

/** The catalog as stored: valid names, capped text, under the column's size. */
export function toCatalog(tools: readonly unknown[]): McpTool[] {
  const catalog: McpTool[] = [];
  for (const item of tools) {
    const tool = asRecord(item);
    const name = typeof tool.name === 'string' ? tool.name.trim() : '';
    if (!/^[A-Za-z0-9_.\-]{1,64}$/.test(name) || catalog.some((known) => known.name === name)) continue;
    catalog.push({
      name,
      description: typeof tool.description === 'string' ? tool.description.slice(0, 2000) : '',
      inputSchema: asRecord(tool.inputSchema),
    });
    if (catalog.length === 100) break;
  }
  const size = () => new TextEncoder().encode(JSON.stringify(catalog)).byteLength;
  // Too big: shorter descriptions first, then the argument descriptions, then fewer tools.
  if (size() > MAX_CATALOG_BYTES) for (const tool of catalog) tool.description = tool.description.slice(0, 300);
  if (size() > MAX_CATALOG_BYTES) {
    for (const tool of catalog) tool.inputSchema = JSON.parse(JSON.stringify(tool.inputSchema, (key, value) => (key === 'description' ? undefined : value)));
  }
  while (catalog.length > 0 && size() > MAX_CATALOG_BYTES) catalog.pop();
  return McpToolCatalogSchema.parse(catalog);
}

abstract class BaseSession implements McpSession {
  protocolVersion = MCP_PROTOCOL_VERSION;
  serverName: string | null = null;
  protected nextId = 1;

  constructor(
    protected readonly options: McpClientOptions,
    protected readonly url: URL,
    protected readonly fetchImpl: typeof fetch,
  ) {}

  protected headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.options.token ? { Authorization: `Bearer ${this.options.token}` } : {}),
      ...extra,
    };
  }

  abstract request(method: string, params: Record<string, unknown>): Promise<unknown>;
  abstract notify(method: string): Promise<void>;
  abstract close(): Promise<void>;

  async initialize(): Promise<void> {
    const result = asRecord(
      await this.request('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      }),
    );
    if (typeof result.protocolVersion === 'string') this.protocolVersion = result.protocolVersion;
    const info = asRecord(result.serverInfo);
    this.serverName = typeof info.name === 'string' ? info.name.slice(0, 80) : null;
    await this.notify('notifications/initialized');
  }

  async listTools(): Promise<McpTool[]> {
    const tools: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page++) {
      const result = asRecord(await this.request('tools/list', cursor ? { cursor } : {}));
      tools.push(...(Array.isArray(result.tools) ? result.tools : []));
      cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor || tools.length >= 100) break;
    }
    return toCatalog(tools);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    return callResultText(await this.request('tools/call', { name, arguments: args }));
  }
}

class StreamableHttpSession extends BaseSession {
  private sessionId: string | null = null;

  private async post(body: JsonRpcMessage, expectAnswer: boolean): Promise<JsonRpcMessage | null> {
    const signal = deadlineSignal(this.options.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: this.headers({
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': this.protocolVersion,
          ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
        }),
        body: JSON.stringify({ jsonrpc: '2.0', ...body }),
        redirect: 'error',
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new McpError('Sunucu zamanında cevap vermedi.');
      throw unreachable(error);
    }
    const session = response.headers.get('mcp-session-id');
    if (session && /^[\x21-\x7e]{1,256}$/.test(session)) this.sessionId = session;
    if (!response.ok) {
      await response.body?.cancel();
      throw httpProblem(response.status);
    }
    if (!expectAnswer || response.status === 202 || response.body === null) {
      await response.body?.cancel();
      return null;
    }
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    try {
      if (type.includes('text/event-stream')) {
        for await (const event of sseEvents(response.body)) {
          if (event.event !== 'message') continue;
          const found = parseMessages(event.data).find((message) => message.id === body.id && message.method === undefined);
          if (found) return found;
        }
        throw new McpError('Sunucu cevabı göndermeden akışı kapattı.');
      }
      // Security R-20: read at most the limit, never the whole body first.
      const { bytes, truncated } = await readLimited(response.body, MAX_MESSAGE_BYTES);
      if (truncated) throw new McpError('Sunucunun cevabı çok büyük.');
      const text = new TextDecoder().decode(bytes);
      const found = parseMessages(text).find((message) => message.id === body.id);
      if (!found) throw new McpError('Sunucunun cevabı anlaşılamadı.');
      return found;
    } catch (error) {
      if (error instanceof McpError) throw error;
      if (signal.aborted) throw new McpError('Sunucu zamanında cevap vermedi.');
      throw new McpError('Sunucunun cevabı okunamadı.');
    }
  }

  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const message = await this.post({ id: this.nextId++, method, params } as JsonRpcMessage & { params: unknown }, true);
    return resultOf(message!);
  }

  async notify(method: string): Promise<void> {
    await this.post({ method } as JsonRpcMessage, false);
  }

  async close(): Promise<void> {
    if (!this.sessionId) return;
    await this.fetchImpl(this.url, {
      method: 'DELETE',
      headers: this.headers({ 'Mcp-Session-Id': this.sessionId, 'MCP-Protocol-Version': this.protocolVersion }),
      signal: AbortSignal.timeout(3_000),
    })
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
  }
}

class LegacySseSession extends BaseSession {
  private endpoint: URL | null = null;
  private readonly abort = new AbortController();
  private readonly pending = new Map<number, { resolve: (message: JsonRpcMessage) => void; reject: (error: Error) => void }>();
  private closedWith: Error | null = null;

  async open(): Promise<void> {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(this.options.timeoutMs)]);
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: 'GET',
        headers: this.headers({ Accept: 'text/event-stream' }),
        redirect: 'error',
        signal: this.abort.signal,
      });
    } catch (error) {
      throw unreachable(error);
    }
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      throw httpProblem(response.status);
    }
    const events = sseEvents(response.body);
    const first = await Promise.race([
      events.next(),
      new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new McpError('Sunucu uç noktasını zamanında bildirmedi.')), { once: true }),
      ),
    ]);
    if (first.done || first.value.event !== 'endpoint') throw new McpError('Sunucu bir SSE uç noktası bildirmedi.');
    const endpoint = new URL(first.value.data.trim(), this.url);
    // The token goes to the address the student gave, and nowhere else.
    if (endpoint.origin !== this.url.origin) throw new McpError('Sunucu başka bir adrese yönlendirdi; güvenlik için durduruldu.');
    this.endpoint = endpoint;
    void this.pump(events);
  }

  private async pump(events: AsyncGenerator<SseEvent>): Promise<void> {
    try {
      for await (const event of events) {
        if (event.event !== 'message') continue;
        for (const message of parseMessages(event.data)) {
          if (typeof message.id !== 'number' || message.method !== undefined) continue;
          this.pending.get(message.id)?.resolve(message);
          this.pending.delete(message.id);
        }
      }
      this.closedWith = new McpError('Sunucu bağlantıyı kapattı.');
    } catch (error) {
      this.closedWith = error instanceof McpError ? error : new McpError('Sunucu bağlantısı koptu.');
    }
    for (const waiter of this.pending.values()) waiter.reject(this.closedWith);
    this.pending.clear();
  }

  private async send(body: Record<string, unknown>): Promise<void> {
    if (!this.endpoint) throw new McpError('Sunucuya bağlanılmadı.');
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
      redirect: 'error',
      signal: AbortSignal.timeout(this.options.timeoutMs),
    }).catch((error: unknown) => {
      throw new McpError(`Sunucuya yazılamadı: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`);
    });
    await response.body?.cancel();
    if (!response.ok) throw httpProblem(response.status);
  }

  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.closedWith) throw this.closedWith;
    const id = this.nextId++;
    const answer = new Promise<JsonRpcMessage>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new McpError('Sunucu zamanında cevap vermedi.'));
      }, this.options.timeoutMs);
    });
    try {
      await this.send({ id, method, params });
    } catch (error) {
      this.pending.delete(id);
      throw error;
    }
    return resultOf(await answer);
  }

  async notify(method: string): Promise<void> {
    await this.send({ method });
  }

  close(): Promise<void> {
    this.abort.abort();
    return Promise.resolve();
  }
}

/** Opens a session, hands it to `work`, and closes it whatever happens. */
export async function withMcpSession<T>(options: McpClientOptions, work: (session: McpSession) => Promise<T>): Promise<T> {
  let url: URL;
  try {
    url = checkUrl(options.url, { httpsOnly: true });
    if (options.resolveHost !== false) await assertPublicHost(url);
  } catch (error) {
    throw new McpError(error instanceof Error ? error.message : 'Geçersiz adres.');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const session =
    options.transport === 'sse' ? new LegacySseSession(options, url, fetchImpl) : new StreamableHttpSession(options, url, fetchImpl);
  try {
    if (session instanceof LegacySseSession) await session.open();
    await session.initialize();
    return await work(session);
  } finally {
    await session.close();
  }
}

/** "query: string*, limit: integer": a tool's arguments in one line for the prompt. */
export function describeArguments(inputSchema: Record<string, unknown>, maxChars = 300): string {
  const properties = asRecord(inputSchema.properties);
  const required = new Set(Array.isArray(inputSchema.required) ? inputSchema.required.filter((key) => typeof key === 'string') : []);
  const parts = Object.entries(properties).map(([key, value]) => {
    const field = asRecord(value);
    const type = Array.isArray(field.type) ? field.type.join('|') : typeof field.type === 'string' ? field.type : 'any';
    const choices = Array.isArray(field.enum) ? ` (${field.enum.slice(0, 6).map(String).join('/')})` : '';
    return `${key}: ${type}${choices}${required.has(key) ? '*' : ''}`;
  });
  const text = parts.length === 0 ? 'argüman yok' : parts.join(', ');
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

/** The arguments the model wrote: one JSON object carrying every required field. */
export function parseArguments(json: string, inputSchema: Record<string, unknown>): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(json.trim() || '{}');
  } catch {
    throw new McpError('Argümanlar geçerli JSON değil.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new McpError('Argümanlar bir JSON nesnesi olmalı.');
  const missing = (Array.isArray(inputSchema.required) ? inputSchema.required : []).filter(
    (key): key is string => typeof key === 'string' && !(key in (value as Record<string, unknown>)),
  );
  if (missing.length > 0) throw new McpError(`Eksik argüman: ${missing.join(', ')}.`);
  return value as Record<string, unknown>;
}
