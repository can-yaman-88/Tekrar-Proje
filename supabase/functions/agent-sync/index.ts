// Edge Function entrypoint for /functions/v1/agent-sync (verify_jwt = false).
import { withCors } from '../_shared/cors.ts';
import { getEnv } from '../_shared/env.ts';
import { createServiceClient } from '../_shared/supabase.ts';
import { createSupabaseSyncBackend, handleAgentSyncRequest, SYNC_CORS_HEADERS } from './sync.ts';

Deno.serve(async (req) => {
  const env = getEnv();
  const service = createServiceClient(env);
  const backend = createSupabaseSyncBackend(service);
  return withCors(req, await handleAgentSyncRequest(req, backend), SYNC_CORS_HEADERS);
});
