import { BaseRepository } from '@shared/api/repository';
import { AppError } from '@shared/lib/errors';
import {
  type ClaudeBoard,
  type ClaudeBoardVersion,
  handoffStatusOf,
  OUTSIDE_AI_KINDS,
  type OutsideAiKind,
  outsideAiName,
  type OutsideConnection,
  type OutsideHandoff,
  parseBoardSections,
  parseStringList,
  type PendingGrant,
  type StudentQuestion,
  taggedRefs,
  type HandoffRef,
} from '../domain/outside-ai';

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

  /** Async questions Claude left for the student ("Claude soruyor"). */
  async studentQuestions(): Promise<StudentQuestion[]> {
    const { data, error } = await this.db
      .from('student_questions')
      .select('id, text, options, row_refs, urgent, actor, answer_text, answered_option, answered_at, created_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error?.code === UNDEFINED_TABLE) return [];
    if (error) throw new AppError('server', 'Claude soruları okunamadı.', { cause: error });
    return (data ?? []).map((row) => ({
      id: row.id,
      text: row.text,
      options: parseStringList(row.options),
      rows: parseStringList(row.row_refs),
      urgent: row.urgent,
      actor: row.actor,
      answerText: row.answer_text,
      answeredOption: row.answered_option,
      answeredAt: row.answered_at,
      createdAt: row.created_at,
    }));
  }

  /** Student-only answer to a pending Claude question (via answer_student_question RPC). */
  async answerQuestion(input: {
    questionId: string;
    answerText?: string | null;
    answeredOption?: string | null;
  }): Promise<void> {
    const text = input.answerText?.trim() || undefined;
    const option = input.answeredOption?.trim() || undefined;
    await this.execute(
      'student_questions.answer',
      this.db.rpc('answer_student_question', {
        p_question_id: input.questionId,
        ...(text ? { p_answer_text: text } : {}),
        ...(option ? { p_answered_option: option } : {}),
      }),
    );
  }

  /** Handoff queue rows with status & Claude completion summary. */
  async handoffs(): Promise<OutsideHandoff[]> {
    const { data, error } = await this.db
      .from('mcp_handoffs')
      .select('id, code, request, status, thread_id, claimed_by_label, claimed_at, done_summary, done_at, created_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error?.code === UNDEFINED_TABLE) return [];
    if (error) throw new AppError('server', 'Devir kuyruğu okunamadı.', { cause: error });
    return (data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      request: row.request,
      status: handoffStatusOf(row.status),
      threadId: row.thread_id,
      claimedByLabel: row.claimed_by_label,
      claimedAt: row.claimed_at,
      doneSummary: row.done_summary,
      doneAt: row.done_at,
      createdAt: row.created_at,
    }));
  }

  /** The student's single pinned Claude board ("Claude panosu"), or null if none yet. */
  async claudeBoard(): Promise<ClaudeBoard | null> {
    const { data, error } = await this.db
      .from('claude_boards')
      .select('markdown, sections, version, actor, created_at, updated_at')
      .maybeSingle();
    if (error?.code === UNDEFINED_TABLE) return null;
    if (error) throw new AppError('server', 'Claude panosu okunamadı.', { cause: error });
    if (!data) return null;
    return {
      markdown: data.markdown,
      sections: parseBoardSections(data.sections),
      version: data.version,
      actor: data.actor,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }

  /** Archived revisions of the pinned Claude board, newest first. */
  async claudeBoardVersions(): Promise<ClaudeBoardVersion[]> {
    const { data, error } = await this.db
      .from('claude_board_versions')
      .select('id, version, markdown, sections, actor, created_at')
      .order('version', { ascending: false })
      .limit(20);
    if (error?.code === UNDEFINED_TABLE) return [];
    if (error) throw new AppError('server', 'Pano sürümleri okunamadı.', { cause: error });
    return (data ?? []).map((row) => ({
      id: row.id,
      version: row.version,
      markdown: row.markdown,
      sections: parseBoardSections(row.sections),
      actor: row.actor,
      createdAt: row.created_at,
    }));
  }
}

export const outsideAiRepository = new OutsideAiRepository();
