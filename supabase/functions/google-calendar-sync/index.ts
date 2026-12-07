// POST /functions/v1/google-calendar-sync
//   { action: 'status' }                          → connection + last sync + error + synced count
//   { action: 'connect', redirectUri }            → Google OAuth URL (calendar.app.created) + state
//   { action: 'exchange', code, state, redirectUri } → trade code, store refresh token in Vault, ensure "Tekrar" calendar, sync
//   { action: 'run' }                             → immediate sync for authenticated user
//   { action: 'settings', syncSchedule }          → toggle optional 5.1 class schedule sync
//   { action: 'disconnect' }                      → clear Vault refresh token & mappings
//   { action: 'cron', userId }                    → service-role only (called by pg_cron every 5 min)
//
// Study side of the glass wall: uses shared OAuth client via Vault RPC read_gcal_credentials
// without touching any mas_* table or MAS RPC.
import {
  GCAL_STATE_PREFIX,
  type GoogleCalendarConnectResponse,
  type GoogleCalendarDisconnectResponse,
  GoogleCalendarRequestSchema,
} from '../_shared/contracts/gcal.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { buildGoogleAuthUrl, createGoogleCalendarClient, resolveGoogleBaseUrls } from './gcal.ts';
import { getCalendarStatus, readCalendarCredentials, runCalendarSync, triggerCalendarSyncInBackground } from './sync.ts';

const STATE_TTL_MS = 15 * 60_000;

async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomStateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${GCAL_STATE_PREFIX}${hex}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(
  createHandler('google-calendar-sync', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const body = GoogleCalendarRequestSchema.parse(await readJson(req));

    // Service-role cron path (identical pattern to generate-weekly-plan).
    const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const isServiceRole = bearer.length > 0 && timingSafeEqual(bearer, env.SUPABASE_SERVICE_ROLE_KEY);

    if (body.action === 'cron') {
      if (!isServiceRole) {
        throw new HttpError('unauthorized', 'Cron eşitlemesi yalnızca servis rolüyle çağrılabilir.');
      }
      identify(body.userId);
      const outcome = await runCalendarSync({ service, env, userId: body.userId, log });
      return jsonResponse(outcome);
    }

    const { userId } = await authenticate(req, env, service);
    identify(userId);

    switch (body.action) {
      case 'status': {
        return jsonResponse(await getCalendarStatus({ service, env, userId }));
      }

      case 'connect': {
        const creds = await readCalendarCredentials(service, env, userId);
        if (!creds.clientId || !creds.clientSecret) {
          throw new HttpError(
            'bad_request',
            'Önce Google OAuth istemci kimliği ve sırrı tanımlanmalı (Radar → Gmail bağla ayarından veya sunucu ortam değişkenlerinden).',
          );
        }
        const state = randomStateToken();
        const stateHash = await sha256Hex(state);
        const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();
        const { error } = await service.from('google_calendar_links').upsert(
          {
            user_id: userId,
            oauth_state_hash: stateHash,
            oauth_state_expires_at: expiresAt,
            last_error: null,
          },
          { onConflict: 'user_id' },
        );
        if (error) throw new HttpError('internal', 'OAuth durumu kaydedilemedi.', { cause: error });
        const authUrl = buildGoogleAuthUrl({
          clientId: creds.clientId,
          redirectUri: body.redirectUri,
          state,
        });
        const response: GoogleCalendarConnectResponse = { authUrl, state };
        return jsonResponse(response);
      }

      case 'exchange': {
        if (!body.state.startsWith(GCAL_STATE_PREFIX)) {
          throw new HttpError('bad_request', 'Geçersiz Google Takvim OAuth durumu.');
        }
        const { data: link, error: linkErr } = await service
          .from('google_calendar_links')
          .select('oauth_state_hash, oauth_state_expires_at, calendar_id, calendar_name')
          .eq('user_id', userId)
          .maybeSingle();
        if (linkErr) throw new HttpError('internal', 'Takvim bağlantısı okunamadı.', { cause: linkErr });

        const expectedHash = link?.oauth_state_hash ?? '';
        const providedHash = await sha256Hex(body.state);
        const expired = !link?.oauth_state_expires_at || Date.parse(link.oauth_state_expires_at) < Date.now();
        if (!expectedHash || expired || !timingSafeEqual(expectedHash, providedHash)) {
          throw new HttpError('bad_request', 'OAuth doğrulama kodu geçersiz veya süresi dolmuş; yeniden bağlan.');
        }

        const creds = await readCalendarCredentials(service, env, userId);
        if (!creds.clientId || !creds.clientSecret) {
          throw new HttpError('bad_request', 'Google OAuth istemci kimliği bulunamadı.');
        }

        const api = createGoogleCalendarClient(resolveGoogleBaseUrls(env));
        const tokens = await api.exchangeCode({
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
          code: body.code,
          redirectUri: body.redirectUri,
        });
        const refreshToken = tokens.refreshToken ?? creds.refreshToken;
        if (!refreshToken) {
          throw new HttpError(
            'bad_request',
            'Google yenileme jetonu (refresh token) vermedi. Google hesabında Tekrar iznini kaldırıp yeniden bağla.',
          );
        }

        const { data: profile } = await service.from('profiles').select('timezone').eq('id', userId).maybeSingle();
        const calendarId = await api.ensureCalendar({
          accessToken: tokens.accessToken,
          existingCalendarId: link?.calendar_id ?? null,
          summary: link?.calendar_name ?? 'Tekrar',
          timeZone: profile?.timezone ?? 'Europe/Istanbul',
        });

        const { error: saveErr } = await service.rpc('set_gcal_credentials', {
          p_user_id: userId,
          p_refresh_token: refreshToken,
          p_calendar_id: calendarId,
          p_calendar_name: link?.calendar_name ?? 'Tekrar',
        });
        if (saveErr) throw new HttpError('internal', 'Google Takvim jetonu kaydedilemedi.', { cause: saveErr });

        const sync = await runCalendarSync({ service, env, userId, log, client: api });
        const status = await getCalendarStatus({ service, env, userId });
        return jsonResponse({ status, sync });
      }

      case 'run': {
        return jsonResponse(await runCalendarSync({ service, env, userId, log }));
      }

      case 'settings': {
        const { error } = await service.from('google_calendar_links').upsert(
          {
            user_id: userId,
            sync_schedule: body.syncSchedule,
            dirty_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' },
        );
        if (error) throw new HttpError('internal', 'Takvim ayarı kaydedilemedi.', { cause: error });
        triggerCalendarSyncInBackground({ service, env, userId, log });
        return jsonResponse(await getCalendarStatus({ service, env, userId }));
      }

      case 'disconnect': {
        const { error } = await service.rpc('clear_gcal_credentials', { p_user_id: userId });
        if (error) throw new HttpError('internal', 'Google Takvim bağlantısı kesilemedi.', { cause: error });
        const response: GoogleCalendarDisconnectResponse = { disconnected: true };
        return jsonResponse(response);
      }
    }
  }),
);
