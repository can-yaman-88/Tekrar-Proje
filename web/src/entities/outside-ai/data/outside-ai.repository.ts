import { BaseRepository } from '@shared/api/repository';
import { AppError } from '@shared/lib/errors';
import { OUTSIDE_AI_KINDS, type OutsideAiKind, outsideAiName, type OutsideConnection, type PendingGrant, taggedRefs, type HandoffRef } from '../domain/outside-ai';

interface ConnectionRecord {
  id: string;
  client_id: string;
  client_name: string;
  kind: string;
  label: string | null;
  can_write: boolean;
  last_seen_at: string;
  created_at: string;
}

const COLUMNS = 'id, client_id, client_name, kind, label, can_write, last_seen_at, created_at';

const kindOf = (value: string): OutsideAiKind => OUTSIDE_AI_KINDS.find((kind) => kind === value) ?? 'other';

const toConnection = (row: ConnectionRecord): OutsideConnection => {
  const kind = kindOf(row.kind);
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    kind,
    label: row.label,
    name: outsideAiName({ label: row.label, kind, clientName: row.client_name }),
    canWrite: row.can_write,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
};

/** Postgres' "undefined table": a database before the MCP migration. */
const UNDEFINED_TABLE = '42P01';

export interface StartedHandoff {
  handoffId: string;
  code: string;
  threadId: string;
}

/**
 * The outside AIs connected over MCP. Tekrar's own rows (mcp_connections) are
 * made by the mcp-server function the first time an AI calls; the approvals
 * themselves are Supabase Auth's (OAuth grants), which is where removing one
 * signs it out.
 */
class OutsideAiRepository extends BaseRepository {
  async connections(): Promise<OutsideConnection[]> {
    const { data, error } = await this.db.from('mcp_connections').select(COLUMNS).order('last_seen_at', { ascending: false });
    if (error?.code === UNDEFINED_TABLE) return [];
    if (error) throw new AppError('server', 'Dış yapay zekâ bağlantıları okunamadı.', { cause: error });
    return (data as ConnectionRecord[]).map(toConnection);
  }

  /** Approvals Supabase Auth holds that have not called Tekrar yet; empty where the OAuth server is off. */
  async pendingGrants(known: readonly OutsideConnection[]): Promise<PendingGrant[]> {
    try {
      const { data, error } = await this.db.auth.oauth.listGrants();
      if (error || !data) return [];
      const seen = new Set(known.map((connection) => connection.clientId));
      return data
        .filter((grant) => !seen.has(grant.client.id))
        .map((grant) => ({ clientId: grant.client.id, name: grant.client.name || 'Dış yapay zekâ', grantedAt: grant.granted_at }));
    } catch {
      return [];
    }
  }

  async rename(id: string, label: string | null): Promise<void> {
    await this.execute('mcp_connections.rename', this.db.from('mcp_connections').update({ label: label?.trim() || null }).eq('id', id).select('id'));
  }

  async setWrite(id: string, canWrite: boolean): Promise<void> {
    await this.execute('mcp_connections.write', this.db.from('mcp_connections').update({ can_write: canWrite }).eq('id', id).select('id'));
  }

  /** Signs the AI out (its sessions and refresh tokens go) and forgets it; it has to be approved again to come back. */
  async remove(clientId: string, connectionId: string | null): Promise<void> {
    if (clientId !== 'direct') {
      const { error } = await this.db.auth.oauth.revokeGrant({ clientId });
      if (error) throw new AppError('server', `Bağlantı kesilemedi: ${error.message}`, { cause: error });
    }
    if (connectionId) await this.execute('mcp_connections.delete', this.db.from('mcp_connections').delete().eq('id', connectionId).select('id'));
  }

  /** "Dış yapay zekâyla çalış": the question kept under a short code, its live thread opened already. */
  async startHandoff(input: { request: string; refs: readonly HandoffRef[]; needs: 'files' | 'web' | 'write' | null; connectionId: string | null }): Promise<StartedHandoff> {
    const rows = await this.execute(
      'mcp_handoffs.create',
      this.db.rpc('create_mcp_handoff', {
        p_request: input.request,
        p_refs: taggedRefs(input.refs),
        ...(input.needs ? { p_needs: input.needs } : {}),
        ...(input.connectionId ? { p_connection_id: input.connectionId } : {}),
      }),
    );
    const row = rows.at(0);
    if (!row) throw new AppError('server', 'Devir başlatılamadı.');
    return { handoffId: row.handoff_id, code: row.code, threadId: row.thread_id };
  }
}

export const outsideAiRepository = new OutsideAiRepository();
