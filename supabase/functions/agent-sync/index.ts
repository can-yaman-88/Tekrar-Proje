// Edge Function entrypoint for /functions/v1/agent-sync (verify_jwt = false).
import { getEnv } from '../_shared/env.ts';
import { createServiceClient } from '../_shared/supabase.ts';
import { createSupabaseSyncBackend, handleAgentSyncRequest } from './sync.ts';

Deno.serve(async (req) => {
  const env = getEnv();
  const service = createServiceClient(env);
  const backend = createSupabaseSyncBackend(service);
  return await handleAgentSyncRequest(req, backend);
});
