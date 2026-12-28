// POST /functions/v1/google-calendar-sync
//   { action: 'status' }                          → connection + last sync + error + synced count
//   { action: 'connect', redirectUri }            → Google OAuth URL (calendar.app.created, PKCE) + state
//   { action: 'exchange', code, state, redirectUri } → trade code, store refresh token in Vault, ensure "Tekrar" calendar, sync
//   { action: 'run' }                             → immediate sync for authenticated user
//   { action: 'settings', syncSchedule }          → toggle optional 5.1 class schedule sync
//   { action: 'disconnect' }                      → give the permission back to Google, clear Vault refresh token & mappings
//   { action: 'cron', userId }                    → service-role only (called by pg_cron every 5 min)
//
// Study side of the glass wall: uses shared OAuth client via Vault RPC read_gcal_credentials
// without touching any mas_* table or MAS RPC.
import { GCAL_STATE_PREFIX, GoogleCalendarRequestSchema } from '../_shared/contracts/gcal.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { endConnection, finishConnection, startConnection } from './connection.ts';
import { getCalendarStatus, runCalendarSync, triggerCalendarSyncInBackground } from './sync.ts';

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

    // Reading the status and leaving are never refused.
    if (body.action !== 'status' && body.action !== 'disconnect') await enforceRateLimit(service, userId, 'gcal');

    switch (body.action) {
      case 'status': {
        return jsonResponse(await getCalendarStatus({ service, env, userId }));
      }

      case 'connect': {
        const origin = req.headers.get('origin');
        const response = await startConnection({ service, env, userId }, { redirectUri: body.redirectUri, origin });
        log.info('gcal_connect');
        return jsonResponse(response);
      }

      case 'exchange': {
        if (!body.state.startsWith(GCAL_STATE_PREFIX)) {
          throw new HttpError('bad_request', 'Geçersiz Google Takvim OAuth durumu.');
        }
        await finishConnection({ service, env, userId }, { ...body, origin: req.headers.get('origin') });
        log.info('gcal_connected');
        const sync = await runCalendarSync({ service, env, userId, log });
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
        const response = await endConnection({ service, env, userId });
        log.info('gcal_disconnected', { googleAccess: response.googleAccess ?? null });
        return jsonResponse(response);
      }
    }
  }),
);
