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
import {
  type GmailConnectResponse,
  type GmailExchangeResponse,
  GmailRadarRequestSchema,
  type GmailStatusResponse,
} from '../_shared/contracts/mas.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { consentUrl, exchangeCode, type Fetch, profileEmail } from './gmail.ts';
import { dbFailure, readCredentials, runGmailScan } from './scan.ts';

/** A consent screen left open longer than this has to be started again. */
const STATE_TTL_MS = 10 * 60 * 1000;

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
        const started = Date.now();
        const result = await runGmailScan({ service, env, userId, log, credentials });
        log.info('radar_scanned', { ...result, ms: Date.now() - started });
        return jsonResponse(result);
      }
    }
  }),
);
