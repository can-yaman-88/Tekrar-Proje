// POST /functions/v1/mas-gmail-radar
//   { action: 'status' }                         → is there a client, is Gmail connected
//   { action: 'connect', redirectUri }           → the consent screen's address (gmail.readonly)
//   { action: 'exchange', code, state, redirectUri } → the code traded for a refresh token, kept in Vault
//   { action: 'scan' }                           → read the last week of the primary inbox, keep what matters
//
// MAS side of the glass wall: it writes mas_inbox_radar and mas_gmail_links
// only, and reads no study table at all. The refresh token goes from Google
// straight into Vault (set_gmail_credentials) and is read back only here
// (read_gmail_credentials, service role). Gmail is only ever read.
import { z } from 'zod';
import {
  type GmailConnectResponse,
  type GmailExchangeResponse,
  GmailRadarRequestSchema,
  type GmailScanResponse,
  type GmailStatusResponse,
  type RadarTriageStatus,
} from '../_shared/contracts/mas.contract.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { type Env, getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import {
  accessToken,
  consentUrl,
  exchangeCode,
  type Fetch,
  GmailAuthRevoked,
  inBatches,
  listThreadIds,
  type OAuthClient,
  profileEmail,
  threadMeta,
} from './gmail.ts';
import { alertRow, type RadarStore, scanInbox } from './radar.ts';

/** A consent screen left open longer than this has to be started again. */
const STATE_TTL_MS = 10 * 60 * 1000;
const TRIAGE_TIMEOUT_MS = 60_000;

const CredentialsSchema = z.object({
  client_id: z.string().nullable(),
  client_secret: z.string().nullable(),
  refresh_token: z.string().nullable(),
});

interface Credentials {
  client: OAuthClient | null;
  source: GmailStatusResponse['clientSource'];
  refreshToken: string | null;
}

async function readCredentials(service: TypedClient, env: Env, userId: string): Promise<Credentials> {
  const { data, error } = await service.rpc('read_gmail_credentials', { p_user_id: userId });
  if (error) throw new HttpError('internal', 'Database error during read Gmail credentials.', { cause: error });
  const stored = CredentialsSchema.parse(data);
  if (stored.client_id && stored.client_secret) {
    return { client: { clientId: stored.client_id, clientSecret: stored.client_secret }, source: 'own', refreshToken: stored.refresh_token };
  }
  if (env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET) {
    return {
      client: { clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET },
      source: 'deployment',
      refreshToken: stored.refresh_token,
    };
  }
  return { client: null, source: 'none', refreshToken: stored.refresh_token };
}

/** Where Google may send the student back: the app's own page, over https (or a local dev server). */
function checkRedirect(redirectUri: string): string {
  const url = new URL(redirectUri);
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if ((url.protocol !== 'https:' && !local) || url.hash !== '' || url.username !== '' || url.password !== '') {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  return redirectUri;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

function dbFailure(operation: string, error: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause: error });
}

function radarStore(service: TypedClient, userId: string): RadarStore {
  return {
    async known(threadIds) {
      if (threadIds.length === 0) return [];
      const { data, error } = await service
        .from('mas_inbox_radar')
        .select('id, gmail_thread_id, triage_status')
        .eq('user_id', userId)
        .in('gmail_thread_id', [...threadIds]);
      if (error) throw dbFailure('load radar threads', error);
      return data.map((row) => ({ id: row.id, threadId: row.gmail_thread_id, status: row.triage_status as RadarTriageStatus }));
    },
    async dismissAnswered(alertIds) {
      const { data, error } = await service
        .from('mas_inbox_radar')
        .update({ triage_status: 'dismissed', triaged_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('triage_status', 'pending')
        .in('id', [...alertIds])
        .select('id');
      if (error) throw dbFailure('dismiss answered alerts', error);
      return data.length;
    },
    async insert(picks) {
      const { data, error } = await service
        .from('mas_inbox_radar')
        .upsert(
          picks.map((pick) => alertRow(userId, pick)),
          { onConflict: 'user_id,gmail_thread_id', ignoreDuplicates: true },
        )
        .select('id');
      if (error) throw dbFailure('save radar alerts', error);
      return data.length;
    },
  };
}

Deno.serve(
  createHandler('mas-gmail-radar', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId } = await authenticate(req, env, service);
    identify(userId);
    const body = GmailRadarRequestSchema.parse(await readJson(req));
    const credentials = await readCredentials(service, env, userId);
    const links = service.from('mas_gmail_links');

    switch (body.action) {
      case 'status': {
        const { data, error } = await links.select('email, connected_at, last_scan_at').eq('user_id', userId).maybeSingle();
        if (error) throw dbFailure('load Gmail link', error);
        const result: GmailStatusResponse = {
          clientSource: credentials.source,
          connected: credentials.refreshToken !== null && data?.connected_at != null,
          email: data?.email ?? null,
          lastScanAt: data?.last_scan_at ?? null,
        };
        return jsonResponse(result);
      }

      case 'connect': {
        if (!credentials.client) {
          throw new HttpError('bad_request', 'Önce Google OAuth istemci kimliğini ve gizli anahtarını kaydet.');
        }
        const redirectUri = checkRedirect(body.redirectUri);
        const state = randomState();
        const { error } = await links.upsert(
          {
            user_id: userId,
            oauth_state_hash: await sha256Hex(state),
            oauth_state_expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
          },
          { onConflict: 'user_id' },
        );
        if (error) throw dbFailure('save OAuth state', error);
        const result: GmailConnectResponse = { authUrl: consentUrl(credentials.client, redirectUri, state) };
        log.info('gmail_connect', { source: credentials.source });
        return jsonResponse(result);
      }

      case 'exchange': {
        if (!credentials.client) throw new HttpError('bad_request', 'Google OAuth istemcisi kayıtlı değil.');
        const redirectUri = checkRedirect(body.redirectUri);
        const { data: link, error } = await links
          .select('oauth_state_hash, oauth_state_expires_at')
          .eq('user_id', userId)
          .maybeSingle();
        if (error) throw dbFailure('load OAuth state', error);
        const fresh = link?.oauth_state_expires_at != null && Date.parse(link.oauth_state_expires_at) > Date.now();
        if (!link?.oauth_state_hash || !fresh || link.oauth_state_hash !== (await sha256Hex(body.state))) {
          throw new HttpError('bad_request', 'Bağlantı isteği eşleşmedi ya da süresi doldu. "Gmail\'i bağla" ile yeniden başlat.');
        }
        // The state is spent whatever Google says next.
        await links.update({ oauth_state_hash: null, oauth_state_expires_at: null }).eq('user_id', userId);

        const token = await exchangeCode(fetch as Fetch, credentials.client, body.code, redirectUri);
        const email = await profileEmail(fetch as Fetch, token.accessToken).catch(() => null);
        const { error: saveError } = await service.rpc('set_gmail_credentials', {
          p_user_id: userId,
          p_refresh_token: token.refreshToken,
          p_email: email ?? '',
        });
        if (saveError) throw dbFailure('save Gmail token', saveError);
        log.info('gmail_connected', { source: credentials.source, email: email !== null });
        const result: GmailExchangeResponse = { email };
        return jsonResponse(result);
      }

      case 'scan': {
        if (!credentials.client || !credentials.refreshToken) {
          throw new HttpError('conflict', 'Gmail bağlı değil. Önce "Gmail\'i bağla".');
        }
        await enforceRateLimit(service, userId, 'mas_radar');
        const client = credentials.client;
        const started = Date.now();
        let result: GmailScanResponse;
        try {
          const token = await accessToken(fetch as Fetch, client, credentials.refreshToken);
          const settings = await readUserLlmSettings(service, userId);
          let email: string | null = null;
          result = await scanInbox({
            gmail: {
              email: async () => (email = await profileEmail(fetch as Fetch, token)),
              threadIds: (max) => listThreadIds(fetch as Fetch, token, max),
              threads: (ids) => inBatches(ids, 5, (id) => threadMeta(fetch as Fetch, token, id)),
            },
            store: radarStore(service, userId),
            llm: () =>
              createLlmProvider(
                { ...env, LLM_TIMEOUT_MS: Math.min(env.LLM_TIMEOUT_MS, TRIAGE_TIMEOUT_MS) },
                settings.model,
                settings.apiKey,
                quickEffort(settings.effort),
              ),
            log,
            now: new Date(),
          });
          await links
            .update({
              last_scan_at: new Date().toISOString(),
              last_scan_found: result.added,
              last_scan_error: result.skipped === 'model_failed' ? 'Model şu an yanıt vermedi; yeni mailler sınıflandırılamadı.' : null,
              ...(email ? { email } : {}),
            })
            .eq('user_id', userId);
        } catch (error) {
          if (error instanceof GmailAuthRevoked) {
            await links
              .update({ connected_at: null, last_scan_error: 'Gmail erişimi geri alınmış ya da süresi dolmuş. Yeniden bağla.' })
              .eq('user_id', userId);
            throw new HttpError('conflict', 'Gmail erişimi geri alınmış ya da süresi dolmuş. "Gmail\'i bağla" ile yeniden bağla.');
          }
          throw error;
        }
        log.info('radar_scanned', { ...result, ms: Date.now() - started });
        return jsonResponse(result);
      }
    }
  }),
);
