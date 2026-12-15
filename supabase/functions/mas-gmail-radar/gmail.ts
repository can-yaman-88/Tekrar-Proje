// Google's side of the radar: the consent screen, the token, and four read
// calls. The scope is gmail.readonly and nothing else — this file has no call
// that could send, label, archive or delete a mail, and must never get one.
import { z } from 'zod';
import type { GmailThreadMeta } from '../_shared/domain/mas.ts';
import { HttpError } from '../_shared/errors.ts';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
/** The radar's window: the primary inbox of the last week. */
export const RADAR_QUERY = 'in:inbox category:primary newer_than:7d';
const TIMEOUT_MS = 15_000;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

/** The Gmail page of the app; Google may only send the student back there. */
export const GMAIL_RETURN_PATH = '/mas';

/**
 * Security R-13: Google may send the student back only to the app's own Gmail
 * page, over https (or a local dev server), on the origin the request itself
 * came from when the browser said it.
 */
export function checkRedirect(redirectUri: string, requestOrigin: string | null): string {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if ((url.protocol !== 'https:' && !local) || url.hash !== '' || url.username !== '' || url.password !== '' || url.search !== '') {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  if (url.pathname !== GMAIL_RETURN_PATH || (requestOrigin !== null && url.origin !== requestOrigin)) {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  return redirectUri;
}

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** PKCE (RFC 7636): a secret kept on the server and its S256 challenge for the consent screen. */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64Url(digest) };
}

/** The consent screen, asking for read-only access and a refresh token. */
export function consentUrl(client: OAuthClient, redirectUri: string, state: string, codeChallenge?: string): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SCOPE,
    // A refresh token is only issued offline, and only again on a fresh consent.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  if (codeChallenge) {
    params.set('code_challenge', codeChallenge);
    params.set('code_challenge_method', 'S256');
  }
  return `${AUTH_URL}?${params.toString()}`;
}

const TokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

const TokenErrorSchema = z.object({ error: z.string(), error_description: z.string().optional() });

async function call(fetcher: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (cause) {
    throw new HttpError('internal', 'Google\'a ulaşılamadı. Biraz sonra tekrar dene.', { cause });
  }
}

/** Google said the token is no good any more: revoked, expired or for another client. */
export class GmailAuthRevoked extends Error {}

async function tokenRequest(fetcher: Fetch, body: Record<string, string>): Promise<z.infer<typeof TokenSchema>> {
  const response = await call(fetcher, TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = TokenErrorSchema.safeParse(json);
    if (error.success && (error.data.error === 'invalid_grant' || error.data.error === 'unauthorized_client')) {
      throw new GmailAuthRevoked(error.data.error);
    }
    if (error.success && error.data.error === 'invalid_client') {
      throw new HttpError('bad_request', 'Google OAuth istemcisi reddedildi: istemci kimliğini ve gizli anahtarı kontrol et.');
    }
    throw new HttpError('internal', `Google token isteği başarısız (${response.status}).`);
  }
  const parsed = TokenSchema.safeParse(json);
  if (!parsed.success) throw new HttpError('internal', 'Google beklenmeyen bir token yanıtı verdi.');
  return parsed.data;
}

/** The consent screen's code, traded for a refresh token. */
export async function exchangeCode(
  fetcher: Fetch,
  client: OAuthClient,
  code: string,
  redirectUri: string,
  codeVerifier?: string | null,
): Promise<{ refreshToken: string; accessToken: string }> {
  let token: z.infer<typeof TokenSchema>;
  try {
    token = await tokenRequest(fetcher, {
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
    });
  } catch (error) {
    if (error instanceof GmailAuthRevoked) {
      throw new HttpError('bad_request', 'Google onay kodu geçersiz ya da süresi dolmuş. "Gmail\'i bağla" ile yeniden dene.');
    }
    throw error;
  }
  const scopes = (token.scope ?? GMAIL_SCOPE).split(/\s+/);
  if (!scopes.includes(GMAIL_SCOPE)) {
    throw new HttpError('bad_request', 'Gmail okuma izni verilmedi. Onay ekranında Gmail erişimini işaretle.');
  }
  if (!token.refresh_token) {
    throw new HttpError('bad_request', 'Google kalıcı erişim vermedi. Google hesabındaki eski izni kaldırıp yeniden bağla.');
  }
  return { refreshToken: token.refresh_token, accessToken: token.access_token };
}

/** A short-lived access token for this scan. */
export async function accessToken(fetcher: Fetch, client: OAuthClient, refreshToken: string): Promise<string> {
  const token = await tokenRequest(fetcher, {
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    grant_type: 'refresh_token',
  });
  return token.access_token;
}

async function getJson(fetcher: Fetch, token: string, path: string): Promise<unknown> {
  const response = await call(fetcher, `${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new GmailAuthRevoked('unauthorized');
  if (!response.ok) throw new HttpError('internal', `Gmail okuma isteği başarısız (${response.status}).`);
  return await response.json();
}

const ProfileSchema = z.object({ emailAddress: z.string() });

/** The address the token reads: the student's own, for "who had the last word". */
export async function profileEmail(fetcher: Fetch, token: string): Promise<string> {
  return ProfileSchema.parse(await getJson(fetcher, token, '/profile')).emailAddress.toLowerCase();
}

const ThreadListSchema = z.object({ threads: z.array(z.object({ id: z.string() })).optional() });

export async function listThreadIds(fetcher: Fetch, token: string, maxResults: number): Promise<string[]> {
  const params = new URLSearchParams({ q: RADAR_QUERY, maxResults: String(maxResults) });
  const list = ThreadListSchema.parse(await getJson(fetcher, token, `/threads?${params.toString()}`));
  return (list.threads ?? []).map((thread) => thread.id);
}

const ThreadSchema = z.object({
  id: z.string(),
  messages: z
    .array(
      z.object({
        id: z.string(),
        labelIds: z.array(z.string()).optional(),
        snippet: z.string().optional(),
        internalDate: z.string().optional(),
        payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).optional() }).optional(),
      }),
    )
    .optional(),
});

/** One thread's messages: who, what, when and its labels — never a body. */
export async function threadMeta(fetcher: Fetch, token: string, threadId: string): Promise<GmailThreadMeta> {
  const params = new URLSearchParams({ format: 'metadata' });
  params.append('metadataHeaders', 'From');
  params.append('metadataHeaders', 'Subject');
  const thread = ThreadSchema.parse(await getJson(fetcher, token, `/threads/${encodeURIComponent(threadId)}?${params.toString()}`));
  return {
    id: thread.id,
    messages: (thread.messages ?? []).map((message) => {
      const header = (name: string) =>
        message.payload?.headers?.find((entry) => entry.name.toLowerCase() === name.toLowerCase())?.value ?? '';
      return {
        id: message.id,
        labelIds: message.labelIds ?? [],
        internalDate: message.internalDate ?? '0',
        snippet: message.snippet ?? '',
        from: header('From'),
        subject: header('Subject') || '(konu yok)',
      };
    }),
  };
}

/** Runs `work` over `items`, a few at a time: Gmail's per-user quota likes a gentle pace. */
export async function inBatches<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  }
  return out;
}
