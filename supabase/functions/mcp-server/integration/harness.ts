// Live integration test harness for mcp-server (TASARIM B.8).
//
// Runs only when TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY
// are set; otherwise tests skip cleanly via Deno.test({ ignore: !IT_ENABLED }).
// Uses a plain Supabase Auth JWT (clientId = 'direct'), creates a fresh user
// per test, and always removes that user in `finally` (cascade cleanup).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../_shared/database.types.ts';

export type TypedClient = SupabaseClient<Database>;

const envGet = (key: string): string => {
  try {
    return Deno.env.get(key)?.trim() ?? '';
  } catch {
    return '';
  }
};

export const IT_URL = envGet('TEKRAR_IT_URL').replace(/\/+$/, '');
export const IT_ANON_KEY = envGet('TEKRAR_IT_ANON_KEY');
export const IT_SERVICE_KEY = envGet('TEKRAR_IT_SERVICE_KEY');
export const IT_LLM_CONTROL = (envGet('TEKRAR_IT_LLM_CONTROL') || 'http://127.0.0.1:56699').replace(/\/+$/, '');
export const IT_ENABLED = Boolean(IT_URL && IT_ANON_KEY && IT_SERVICE_KEY);

export interface ToolCallOutcome {
  text: string;
  images: { data: string; mimeType: string }[];
  isError: boolean;
  structured: Record<string, unknown>;
  raw: Record<string, unknown>;
}

/** Parses either application/json or text/event-stream (taking the JSON-RPC data: line). */
export async function parseRpcResponse(res: Response): Promise<Record<string, unknown>> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  const body = await res.text();
  if (ct.includes('text/event-stream')) {
    const dataLines = body
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0 && line !== '[DONE]');
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]!) as Record<string, unknown>;
      } catch {
        // continue scanning earlier data lines
      }
    }
    throw new Error(`SSE response contained no JSON-RPC payload (status ${res.status}): ${body.slice(0, 300)}`);
  }
  if (!body.trim()) {
    throw new Error(`Empty response body (status ${res.status})`);
  }
  return JSON.parse(body) as Record<string, unknown>;
}

export class McpClient {
  private seq = 0;
  sessionId: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private endpoint(): string {
    return `${this.baseUrl}/functions/v1/mcp-server`;
  }

  private async post(method: string, params?: Record<string, unknown>): Promise<{ res: Response; payload: Record<string, unknown> }> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    const res = await fetch(this.endpoint(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.seq, method, ...(params ? { params } : {}) }),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    const payload = await parseRpcResponse(res);
    return { res, payload };
  }

  async initialize(clientName = 'tekrar-it'): Promise<Record<string, unknown>> {
    const { res, payload } = await this.post('initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: clientName, version: '1.0.0' },
      capabilities: {},
    });
    if (!res.ok || !this.sessionId) {
      throw new Error(`MCP initialize failed (${res.status}): ${JSON.stringify(payload)}`);
    }
    return payload;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolCallOutcome> {
    const { payload } = await this.post('tools/call', { name, arguments: args });
    if (payload.error) {
      throw new Error(`JSON-RPC error calling ${name}: ${JSON.stringify(payload.error)}`);
    }
    const result = (payload.result ?? {}) as {
      content?: { type?: string; text?: string; data?: string; mimeType?: string }[];
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
    };
    const text = (result.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text!)
      .join('\n');
    const images = (result.content ?? [])
      .filter((b) => b.type === 'image' && typeof b.data === 'string' && typeof b.mimeType === 'string')
      .map((b) => ({ data: b.data!, mimeType: b.mimeType! }));
    return {
      text,
      images,
      isError: result.isError === true,
      structured: result.structuredContent ?? {},
      raw: payload,
    };
  }
}

export interface TestFixture {
  userId: string;
  email: string;
  token: string;
  service: TypedClient;
  user: TypedClient;
  mcp: McpClient;
  today: string;
  setCanWrite: (enabled: boolean) => Promise<void>;
}

/**
 * Creates an isolated student user, signs in, opens an MCP session, and deletes the user in `finally`.
 *
 * The suites were written for a student who has been here for a while: every
 * part of the app open, the original study style. `freshAccount` leaves the
 * account as a sign-up makes it, with the advanced parts closed and the
 * recommended style.
 */
export async function withTestUser(
  fn: (fixture: TestFixture) => Promise<void>,
  { freshAccount = false }: { freshAccount?: boolean } = {},
): Promise<void> {
  const service = createClient<Database>(IT_URL, IT_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anon = createClient<Database>(IT_URL, IT_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `it-faz1a-${crypto.randomUUID().slice(0, 10)}@tekrar.test`;
  const password = `Tekrar-IT-${crypto.randomUUID().slice(0, 12)}!`;

  // Sign-up is open to school addresses only; the test's own address is let in by name.
  await service.from('signup_allowed_emails').upsert({ email, note: 'Bütünleşme testi' });
  const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) {
    throw new Error(`createUser failed: ${created.error?.message ?? 'no user'}`);
  }
  const userId = created.data.user.id;
  try {
    const profile = await service
      .from('profiles')
      .update({
        timezone: 'Europe/Istanbul',
        ...(freshAccount ? {} : { hidden_modules: [], study_style: 'feynman' }),
      })
      .eq('id', userId);
    if (profile.error) throw new Error(`profile update failed: ${profile.error.message}`);
    const signed = await anon.auth.signInWithPassword({ email, password });
    if (signed.error || !signed.data.session?.access_token) {
      throw new Error(`signInWithPassword failed: ${signed.error?.message ?? 'no session'}`);
    }
    const token = signed.data.session.access_token;
    const user = createClient<Database>(IT_URL, IT_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: todayData, error: todayErr } = await service.rpc('user_today', { p_user_id: userId });
    if (todayErr || !todayData) throw new Error(`user_today failed: ${todayErr?.message}`);

    const mcp = new McpClient(IT_URL, token);
    await mcp.initialize();

    const fixture: TestFixture = {
      userId,
      email,
      token,
      service,
      user,
      mcp,
      today: todayData,
      async setCanWrite(enabled: boolean) {
        const { error } = await service
          .from('mcp_connections')
          .update({ can_write: enabled })
          .eq('user_id', userId)
          .eq('client_id', 'direct');
        if (error) throw new Error(`setCanWrite failed: ${error.message}`);
      },
    };
    await fn(fixture);
  } finally {
    await service.auth.admin.deleteUser(userId);
    await service.from('signup_allowed_emails').delete().eq('email', email);
  }
}

/** Extracts the permanent or sequential handle (e.g. Tb3f91a2c, T1, K2) for a titled row from `get_state` output. */
export function findHandleByTitle(stateText: string, prefix: 'D' | 'K' | 'T' | 'S', title: string): string {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const token = `${prefix}(?:[0-9a-f]{8}|\\d+)`;
  const exactCell = new RegExp(`^(${token})\\s*\\|[^\\n]*\\|\\s*${escaped}\\s*(?:\\||$)`, 'm');
  const match = exactCell.exec(stateText) ?? new RegExp(`^(${token})\\s*\\|[^\\n]*${escaped}`, 'm').exec(stateText);
  if (!match) throw new Error(`Handle ${prefix}* for "${title}" not found in get_state:\n${stateText.slice(0, 1500)}`);
  return match[1]!;
}

/**
 * Resets the external mock LLM container's queue and recorded call log.
 * Always call before any test that exercises an LLM-backed Edge Function.
 */
export async function llmReset(): Promise<void> {
  const res = await fetch(`${IT_LLM_CONTROL}/__reset`, { method: 'POST' });
  const text = await res.text();
  if (!res.ok) throw new Error(`mock LLM /__reset failed (${res.status}): ${text}`);
}

/**
 * Queues one or more mock assistant message contents on the external mock LLM container
 * (`POST /__queue` with `{ content }` or `{ contents }`).
 */
export async function llmQueue(input: string | readonly string[]): Promise<void> {
  const body = typeof input === 'string' ? { content: input } : { contents: [...input] };
  const res = await fetch(`${IT_LLM_CONTROL}/__queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`mock LLM /__queue failed (${res.status}): ${text}`);
}

/** Reads the recorded request bodies and remaining queue size from the mock LLM container. */
export async function llmCalls(): Promise<{ calls: Record<string, unknown>[]; queued: number }> {
  const res = await fetch(`${IT_LLM_CONTROL}/__calls`);
  const text = await res.text();
  if (!res.ok) throw new Error(`mock LLM /__calls failed (${res.status}): ${text}`);
  return JSON.parse(text) as { calls: Record<string, unknown>[]; queued: number };
}
