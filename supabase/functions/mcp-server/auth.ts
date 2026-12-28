// Who is calling: the student, through an outside AI they approved.
//
// The AI signs in with Supabase Auth's OAuth 2.1 server (dynamic client
// registration, PKCE, the student's consent on the web app's /oauth/consent)
// and sends an ordinary access token of the student's — with a client_id
// claim naming the AI. So the token is checked exactly as the web app's is
// (auth.getUser: signature, expiry, and that its session still exists — a
// removed connection's sessions are revoked), RLS applies to every read, and
// every RPC sees auth.uid().
//
// A request without a valid token gets 401 with the address of this
// server's protected-resource metadata (RFC 9728), which names the sign-in
// server; that is all a client needs to start the sign-in by itself.
import { AGENT_SYNC_TOKEN_RE } from '../_shared/domain/agent-files.ts';
import { AI_CONNECTION_NAME, APP_NAME } from '../_shared/domain/app-name.ts';
import type { Env } from '../_shared/env.ts';
import { createUserClient, type TypedClient } from '../_shared/supabase.ts';
import { jsonBody } from './protocol.ts';

export interface McpCaller {
  userId: string;
  /** The OAuth client the token was issued to; 'direct' for a plain session token. */
  clientId: string;
  /** Acts as the student: RLS applies. */
  userClient: TypedClient;
}

/** This server, as outside AIs address it. */
export function serverUrl(env: Pick<Env, 'SUPABASE_URL' | 'MCP_SERVER_URL'>): string {
  return (env.MCP_SERVER_URL ?? `${env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/mcp-server`).replace(/\/+$/, '');
}

/** Supabase Auth, as the sign-in server (its issuer). */
export function authServerUrl(env: Pick<Env, 'SUPABASE_URL' | 'MCP_SERVER_URL'>): string {
  const origin = env.MCP_SERVER_URL ? new URL(env.MCP_SERVER_URL).origin : env.SUPABASE_URL.replace(/\/+$/, '');
  return `${origin}/auth/v1`;
}

export const metadataUrl = (env: Pick<Env, 'SUPABASE_URL' | 'MCP_SERVER_URL'>): string =>
  `${serverUrl(env)}/.well-known/oauth-protected-resource`;

/** RFC 9728: what this resource is and who signs its callers in. */
export function protectedResourceMetadata(env: Pick<Env, 'SUPABASE_URL' | 'MCP_SERVER_URL'>) {
  return {
    resource: serverUrl(env),
    authorization_servers: [authServerUrl(env)],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'email', 'profile'],
    resource_name: AI_CONNECTION_NAME,
    resource_documentation: 'https://modelcontextprotocol.io',
  };
}

/** 401 with the challenge that starts a client's sign-in. */
export function unauthorized(env: Pick<Env, 'SUPABASE_URL' | 'MCP_SERVER_URL'>, invalid: boolean): Response {
  const challenge =
    `Bearer resource_metadata="${metadataUrl(env)}"` +
    (invalid ? ', error="invalid_token", error_description="Oturum geçersiz ya da süresi doldu"' : '');
  return jsonBody(
    {
      error: invalid ? 'invalid_token' : 'unauthorized',
      error_description: invalid
        ? `${APP_NAME} oturumu geçersiz ya da süresi doldu; yeniden bağlan.`
        : `${APP_NAME} hesabınla giriş yapman gerekiyor.`,
    },
    401,
    { 'WWW-Authenticate': challenge },
  );
}

/** The token's claims, unverified — only read after auth.getUser has verified the token. */
export function claimsOf(token: string): Record<string, unknown> {
  const part = token.split('.')[1];
  if (!part) return {};
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const bytes = Uint8Array.from(json, (char) => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return claims !== null && typeof claims === 'object' ? (claims as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The OAuth client a verified token names; a session token of the web app's own has none. */
export function clientIdOf(claims: Record<string, unknown>): string {
  const clientId = claims.client_id;
  return typeof clientId === 'string' && clientId.trim().length > 0 ? clientId.trim().slice(0, 200) : 'direct';
}

export const bearerOf = (req: Request): string | null => req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

/** The caller, or null when the token is missing, invalid, expired or its session revoked. */
export async function authenticateMcp(token: string, env: Env, service: TypedClient): Promise<McpCaller | null> {
  // Sync tokens (tekrar-sync) are scoped strictly to agent-sync and never accepted by MCP.
  if (AGENT_SYNC_TOKEN_RE.test(token)) return null;
  const { data, error } = await service.auth.getUser(token);
  if (error || !data.user) return null;
  return {
    userId: data.user.id,
    clientId: clientIdOf(claimsOf(token)),
    userClient: createUserClient(env, `Bearer ${token}`),
  };
}
