// The Gmail radar's scan and the credentials it reads, apart from the HTTP
// handler: the Radar page's "Tara" (index.ts) and an outside AI's MAS radar
// tool (mcp-server/mas) run the same code. MAS side of the glass wall: it
// writes mas_inbox_radar and mas_gmail_links only and reads no study table.
import { z } from 'zod';
import type { GmailScanResponse, GmailStatusResponse, RadarTriageStatus } from '../_shared/contracts/mas.contract.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import type { Logger } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { TESTING_HINT } from '../_shared/google-oauth.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { accessToken, type Fetch, GmailAuthRevoked, inBatches, listThreadIds, type OAuthClient, profileEmail, threadMeta } from './gmail.ts';
import { alertRow, type RadarStore, scanInbox } from './radar.ts';

const TRIAGE_TIMEOUT_MS = 60_000;

const CredentialsSchema = z.object({
  client_id: z.string().nullable(),
  client_secret: z.string().nullable(),
  refresh_token: z.string().nullable(),
});

export interface Credentials {
  client: OAuthClient | null;
  source: GmailStatusResponse['clientSource'];
  refreshToken: string | null;
}

export async function readCredentials(service: TypedClient, env: Env, userId: string): Promise<Credentials> {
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

const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

export function dbFailure(operation: string, error: unknown): HttpError {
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

/**
 * "Tara": the last week of the primary inbox, read (gmail.readonly), the mails
 * that wait for a reply or must not be missed kept as alerts. Rate limited
 * (mas_radar); a revoked Gmail access marks the link disconnected.
 */
export async function runGmailScan(input: {
  service: TypedClient;
  env: Env;
  userId: string;
  log: Logger;
  credentials?: Credentials;
}): Promise<GmailScanResponse> {
  const { service, env, userId, log } = input;
  const credentials = input.credentials ?? (await readCredentials(service, env, userId));
  if (!credentials.client || !credentials.refreshToken) {
    throw new HttpError('conflict', 'Gmail bağlı değil. Önce "Gmail\'i bağla".');
  }
  await enforceRateLimit(service, userId, 'mas_radar');
  const client = credentials.client;
  const links = service.from('mas_gmail_links');
  try {
    const token = await accessToken(fetch as Fetch, client, credentials.refreshToken);
    const settings = await readUserLlmSettings(service, userId);
    let email: string | null = null;
    const result = await scanInbox({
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
    return result;
  } catch (error) {
    if (error instanceof GmailAuthRevoked) {
      await links
        .update({ connected_at: null, last_scan_error: `Gmail erişimi geri alınmış ya da süresi dolmuş. Yeniden bağla. ${TESTING_HINT}` })
        .eq('user_id', userId);
      throw new HttpError('conflict', 'Gmail erişimi geri alınmış ya da süresi dolmuş. "Gmail\'i bağla" ile yeniden bağla.');
    }
    throw error;
  }
}
