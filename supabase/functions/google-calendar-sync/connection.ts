// Connecting and disconnecting Google Calendar: the consent screen, the trade of
// its code and the way back out. Held to the same rules as the Gmail radar's
// (security R-13): the return address is the app's own, the state is matched and
// spent in one statement, the consent uses PKCE, and the token that comes back
// has to carry the calendar permission.
import {
  GCAL_STATE_PREFIX,
  type GoogleCalendarConnectResponse,
  type GoogleCalendarDisconnectResponse,
} from '../_shared/contracts/gcal.contract.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { checkRedirect, pkcePair, SPENT_STATE } from '../_shared/google-oauth.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { buildGoogleAuthUrl, calendarNameOf, createGoogleCalendarClient, GoogleCalendarApiError, type GoogleCalendarClient, resolveGoogleBaseUrls } from './gcal.ts';
import { readCalendarCredentials } from './sync.ts';

export const STATE_TTL_MS = 15 * 60_000;

export interface ConnectionDeps {
  service: TypedClient;
  env: Pick<Env, 'GMAIL_CLIENT_ID' | 'GMAIL_CLIENT_SECRET' | 'GOOGLE_API_BASE_URL' | 'GOOGLE_OAUTH_BASE_URL'>;
  userId: string;
  client?: GoogleCalendarClient;
}

const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

const sha256Hex = async (value: string): Promise<string> =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));

async function oauthClient(deps: ConnectionDeps) {
  const creds = await readCalendarCredentials(deps.service, deps.env, deps.userId);
  if (!creds.clientId || !creds.clientSecret) {
    throw new HttpError('bad_request', 'Önce Okul takvimi sayfasındaki Gmail kurulumunda Google istemcini kaydet; takvim aynı istemciyi kullanır.');
  }
  return { clientId: creds.clientId, clientSecret: creds.clientSecret };
}

/** "Google Takvim'i bağla": the consent screen's address, its state and verifier kept on the server. */
export async function startConnection(
  deps: ConnectionDeps,
  input: { redirectUri: string; origin: string | null },
): Promise<GoogleCalendarConnectResponse> {
  const redirectUri = checkRedirect(input.redirectUri, input.origin);
  const { clientId } = await oauthClient(deps);
  const state = `${GCAL_STATE_PREFIX}${hex(crypto.getRandomValues(new Uint8Array(24)))}`;
  const pkce = await pkcePair();
  const { error } = await deps.service.from('google_calendar_links').upsert(
    {
      user_id: deps.userId,
      oauth_state_hash: await sha256Hex(state),
      oauth_state_expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
      oauth_code_verifier: pkce.verifier,
    },
    { onConflict: 'user_id' },
  );
  if (error) throw new HttpError('internal', 'Bağlantı başlatılamadı. Biraz sonra yeniden dene.', { cause: error });
  return { authUrl: buildGoogleAuthUrl({ clientId, redirectUri, state, codeChallenge: pkce.challenge }), state };
}

/** The student is back from Google with a code: traded once, for a token that is stored in the Vault. */
export async function finishConnection(
  deps: ConnectionDeps,
  input: { code: string; state: string; redirectUri: string; origin: string | null },
): Promise<void> {
  const redirectUri = checkRedirect(input.redirectUri, input.origin);
  const { data: spent, error } = await deps.service
    .from('google_calendar_links')
    .update(SPENT_STATE)
    .eq('user_id', deps.userId)
    .eq('oauth_state_hash', await sha256Hex(input.state))
    .gt('oauth_state_expires_at', new Date().toISOString())
    .select('oauth_code_verifier, calendar_id, calendar_name')
    .maybeSingle();
  if (error) throw new HttpError('internal', 'Takvim bağlantısı okunamadı.', { cause: error });
  if (!spent) {
    throw new HttpError('bad_request', 'Bağlantı isteği eşleşmedi ya da süresi doldu. "Google Takvim\'i bağla" ile yeniden başlat.');
  }

  const client = await oauthClient(deps);
  const api = deps.client ?? createGoogleCalendarClient(resolveGoogleBaseUrls(deps.env));
  const calendarName = calendarNameOf(spent);
  try {
    const tokens = await api.exchangeCode({ ...client, code: input.code, redirectUri, codeVerifier: spent.oauth_code_verifier });
    const { data: profile } = await deps.service.from('profiles').select('timezone').eq('id', deps.userId).maybeSingle();
    const calendarId = await api.ensureCalendar({
      accessToken: tokens.accessToken,
      existingCalendarId: spent.calendar_id,
      summary: calendarName,
      timeZone: profile?.timezone ?? 'Europe/Istanbul',
    });
    const { error: saveError } = await deps.service.rpc('set_gcal_credentials', {
      p_user_id: deps.userId,
      p_refresh_token: tokens.refreshToken,
      p_calendar_id: calendarId,
      p_calendar_name: calendarName,
    });
    if (saveError) throw new HttpError('internal', 'Google Takvim bağlantısı kaydedilemedi.', { cause: saveError });
  } catch (cause) {
    // What Google refused is said in the student's words; anything else stays an internal error.
    if (cause instanceof GoogleCalendarApiError) throw new HttpError('conflict', cause.message, { cause });
    throw cause;
  }
}

/**
 * "Bağlantıyı kes". Google takes back a project's whole permission at once, and
 * the client is shared with the Gmail radar: while that is connected the
 * permission stays, and the answer says so.
 */
export async function endConnection(deps: ConnectionDeps): Promise<GoogleCalendarDisconnectResponse> {
  const creds = await readCalendarCredentials(deps.service, deps.env, deps.userId);
  const api = deps.client ?? createGoogleCalendarClient(resolveGoogleBaseUrls(deps.env));
  let googleAccess: GoogleCalendarDisconnectResponse['googleAccess'];
  if (creds.gmailConnected) googleAccess = 'kept_for_gmail';
  else if (creds.refreshToken) googleAccess = (await api.revoke(creds.refreshToken)) ? 'removed' : 'unknown';

  const { error } = await deps.service.rpc('clear_gcal_credentials', { p_user_id: deps.userId });
  if (error) throw new HttpError('internal', 'Google Takvim bağlantısı kesilemedi.', { cause: error });
  return { disconnected: true, ...(googleAccess ? { googleAccess } : {}) };
}
