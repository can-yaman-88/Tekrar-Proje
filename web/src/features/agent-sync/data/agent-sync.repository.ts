import { BaseRepository } from '@shared/api/repository';
import { env } from '@shared/config';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';

/** Edge Function URL for local Notes synchronization (`tekrar-sync`). */
export const AGENT_SYNC_URL = `${env.VITE_SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/agent-sync`;

const SyncTokenItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});

const SyncConflictItemSchema = z.object({
  path: z.string(),
  conflictPath: z.string(),
  at: z.string(),
});

const OverviewSchema = z.object({
  lastLocalSyncAt: z.string().nullable().catch(null),
  lastConflicts: z.array(SyncConflictItemSchema).catch([]),
  tokens: z.array(SyncTokenItemSchema).catch([]),
});

const IssuedTokenSchema = z.object({
  id: z.string(),
  token: z.string().regex(/^tsync_[0-9a-f]{64}$/),
  label: z.string(),
  createdAt: z.string(),
});

export type AgentSyncToken = z.infer<typeof SyncTokenItemSchema>;
export type AgentSyncConflict = z.infer<typeof SyncConflictItemSchema>;
export type AgentSyncOverview = z.infer<typeof OverviewSchema>;
export type IssuedAgentSyncToken = z.infer<typeof IssuedTokenSchema>;

const UNDEFINED_FUNCTION = '42883';

class AgentSyncRepository extends BaseRepository {
  async overview(): Promise<AgentSyncOverview> {
    const { data, error } = await this.db.rpc('agent_sync_overview');
    if (error?.code === UNDEFINED_FUNCTION) {
      return { lastLocalSyncAt: null, lastConflicts: [], tokens: [] };
    }
    if (error) {
      throw new AppError('server', 'Eşitleme durumu okunamadı.', { cause: error });
    }
    return OverviewSchema.parse(data ?? {});
  }

  async issueToken(label: string): Promise<IssuedAgentSyncToken> {
    const clean = label.trim();
    const data = await this.execute(
      'agent_sync.issueToken',
      this.db.rpc('issue_agent_sync_token', clean ? { p_label: clean } : {}),
    );
    return IssuedTokenSchema.parse(data);
  }

  async revokeToken(id: string): Promise<void> {
    await this.execute('agent_sync.revokeToken', this.db.rpc('revoke_agent_sync_token', { p_id: id }));
  }
}

export const agentSyncRepository = new AgentSyncRepository();
