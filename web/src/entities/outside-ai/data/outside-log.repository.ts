import { AssistantCardSchema, parseEach } from '@contracts/assistant.contract';
import { BaseRepository } from '@shared/api/repository';
import { AppError } from '@shared/lib/errors';
import type { OutsideCardMessage, OutsideLogRow, OutsideLogStatus } from '../domain/outside-log';

const LOG_COLUMNS =
  'id, thread_id, message_id, connection_id, client, label, status, invalidate, canvas, call_id, tool, session_id, detail, card_count, duration_ms, read_at, pinned_at, created_at';
/** The columns every database has, for one from before the log migration. */
const OLD_LOG_COLUMNS = 'id, thread_id, message_id, connection_id, client, label, status, invalidate, canvas, created_at';

/** Postgres' "undefined column": a database before the log migration (20261214000000). */
const UNDEFINED_COLUMN = '42703';
/** Postgres' "undefined table": a database before the MCP migration. */
const UNDEFINED_TABLE = '42P01';
/** How many rows the page reads at most (two per call). */
const MAX_ROWS = 2_000;
/** How far back pending approvals are looked for. */
const PENDING_DAYS = 30;

const statusOf = (value: unknown): OutsideLogStatus => (value === 'running' || value === 'failed' ? value : 'done');
const str = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A row of mcp_live_events, read loosely: a row that does not read is dropped. */
export function toLogRow(row: Record<string, unknown>): OutsideLogRow | null {
  if (typeof row.id !== 'number' || typeof row.label !== 'string' || typeof row.created_at !== 'string') return null;
  return {
    id: row.id,
    threadId: str(row.thread_id),
    messageId: str(row.message_id),
    connectionId: str(row.connection_id),
    client: str(row.client) ?? 'Dış yapay zekâ',
    label: row.label,
    status: statusOf(row.status),
    invalidate: Array.isArray(row.invalidate) ? row.invalidate.filter((v): v is string => typeof v === 'string') : [],
    canvas: str(row.canvas),
    callId: str(row.call_id),
    tool: str(row.tool),
    sessionId: str(row.session_id),
    detail: str(row.detail),
    cardCount: num(row.card_count) ?? 0,
    durationMs: num(row.duration_ms),
    readAt: str(row.read_at),
    pinnedAt: str(row.pinned_at),
    createdAt: row.created_at,
  };
}

export interface OutsideLogSettings {
  /** How many days lines are kept: 1, 7, 30 or 90. */
  keepDays: number;
  /** Approvals whose time has passed are dismissed on their own. */
  dismissExpired: boolean;
  /** False while the database does not have the log migration yet: the page says so. */
  ready: boolean;
}

export const LOG_KEEP_DAYS = [1, 7, 30, 90] as const;

/**
 * The Dış Asistan page's data: the log lines (mcp_live_events), the student's
 * log settings (profiles) and the answers of outside AIs' conversations that
 * still hold cards waiting for the student.
 */
class OutsideLogRepository extends BaseRepository {
  /** Whether the log columns are there (null until the first read). */
  private ready: boolean | null = null;

  async rows(): Promise<{ rows: OutsideLogRow[]; ready: boolean }> {
    const read = (columns: string) =>
      this.db.from('mcp_live_events').select(columns).order('created_at', { ascending: false }).limit(MAX_ROWS);
    let result = await read(this.ready === false ? OLD_LOG_COLUMNS : LOG_COLUMNS);
    if (result.error?.code === UNDEFINED_COLUMN) {
      this.ready = false;
      result = await read(OLD_LOG_COLUMNS);
    } else if (!result.error) {
      this.ready ??= true;
    }
    if (result.error?.code === UNDEFINED_TABLE) return { rows: [], ready: false };
    if (result.error) throw new AppError('server', 'Dış Asistan günlüğü okunamadı.', { cause: result.error });
    const data = (result.data ?? []) as unknown as Record<string, unknown>[];
    return {
      rows: data.map(toLogRow).filter((row): row is OutsideLogRow => row !== null),
      ready: this.ready !== false,
    };
  }

  /** Marks lines read (or unread again). */
  async setRead(rowIds: readonly number[], read: boolean): Promise<void> {
    if (rowIds.length === 0) return;
    await this.execute(
      'mcp_live_events.read',
      this.db
        .from('mcp_live_events')
        .update({ read_at: read ? new Date().toISOString() : null })
        .in('id', [...rowIds]),
    );
  }

  /** Every unread line, read. */
  async markAllRead(): Promise<void> {
    await this.execute(
      'mcp_live_events.read_all',
      this.db.from('mcp_live_events').update({ read_at: new Date().toISOString() }).is('read_at', null),
    );
  }

  async setPinned(rowIds: readonly number[], pinned: boolean): Promise<void> {
    if (rowIds.length === 0) return;
    await this.execute(
      'mcp_live_events.pin',
      this.db
        .from('mcp_live_events')
        .update({ pinned_at: pinned ? new Date().toISOString() : null })
        .in('id', [...rowIds]),
    );
  }

  async remove(rowIds: readonly number[]): Promise<void> {
    // In slices, so a long selection never makes an address too long.
    const ids = [...rowIds];
    for (let start = 0; start < ids.length; start += 200) {
      await this.execute(
        'mcp_live_events.delete',
        this.db.from('mcp_live_events').delete().in('id', ids.slice(start, start + 200)),
      );
    }
  }

  /** Every line except the pinned ones. */
  async clearUnpinned(): Promise<void> {
    await this.execute('mcp_live_events.clear', this.db.from('mcp_live_events').delete().is('pinned_at', null).gte('id', 0));
  }

  async settings(): Promise<OutsideLogSettings> {
    const userId = await this.requireUserId();
    const { data, error } = await this.db
      .from('profiles')
      .select('outside_log_days, outside_dismiss_expired')
      .eq('id', userId)
      .maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return { keepDays: 1, dismissExpired: false, ready: false };
    if (error) throw new AppError('server', 'Dış Asistan ayarları okunamadı.', { cause: error });
    return {
      keepDays: data?.outside_log_days ?? 30,
      dismissExpired: data?.outside_dismiss_expired ?? true,
      ready: true,
    };
  }

  async updateSettings(fields: Partial<Pick<OutsideLogSettings, 'keepDays' | 'dismissExpired'>>): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'profiles.outside_log',
      this.db
        .from('profiles')
        .update({
          ...(fields.keepDays !== undefined ? { outside_log_days: fields.keepDays } : {}),
          ...(fields.dismissExpired !== undefined ? { outside_dismiss_expired: fields.dismissExpired } : {}),
        })
        .eq('id', userId),
    );
  }

  /**
   * Answers in outside AIs' conversations that carry cards, from the last
   * month: where plan previews and proposals wait for the student.
   */
  async cardMessages(): Promise<OutsideCardMessage[]> {
    const since = new Date(Date.now() - PENDING_DAYS * 86_400_000).toISOString();
    const { data, error } = await this.db
      .from('assistant_messages')
      .select('id, thread_id, cards, created_at, assistant_threads!assistant_messages_thread_fk!inner(title, outside_client)')
      .eq('role', 'assistant')
      .not('assistant_threads.outside_client', 'is', null)
      .neq('cards', '[]')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error?.code === UNDEFINED_COLUMN || error?.code === UNDEFINED_TABLE) return [];
    if (error) throw new AppError('server', 'Bekleyen onaylar okunamadı.', { cause: error });
    return (data ?? []).flatMap((row) => {
      const thread = Array.isArray(row.assistant_threads) ? row.assistant_threads[0] : row.assistant_threads;
      if (!thread?.outside_client) return [];
      const cards = parseEach(AssistantCardSchema, row.cards);
      if (cards.length === 0) return [];
      return [
        {
          messageId: row.id,
          threadId: row.thread_id,
          threadTitle: thread.title,
          client: thread.outside_client,
          createdAt: row.created_at,
          cards,
        },
      ];
    });
  }
}

export const outsideLogRepository = new OutsideLogRepository();
