import type { TypedSupabaseClient } from '@shared/api/supabase';
import { describe, expect, it } from 'vitest';
import { AssistantRepository } from './assistant.repository';

interface Row {
  id: string;
  outside_client: string | null;
  last_message_at: string;
}

/** assistant_threads as the database answers it: filtered, newest first, cut at the limit. */
function repository(rows: Row[]) {
  const from = () => {
    let keep = [...rows];
    let limit = Number.POSITIVE_INFINITY;
    const query = {
      select: () => query,
      order: () => query,
      limit: (count: number) => {
        limit = count;
        return query;
      },
      is: (column: string, value: null) => {
        if (column === 'outside_client') keep = keep.filter((row) => row.outside_client === value);
        return query;
      },
      not: (column: string) => {
        if (column === 'outside_client') keep = keep.filter((row) => row.outside_client !== null);
        return query;
      },
      then: (resolve: (value: unknown) => unknown) => {
        const data = keep
          .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
          .slice(0, limit)
          .map((row) => ({ title: 't', active_leaf_id: null, capabilities: {}, llm_model: null, archived_at: null, created_at: row.last_message_at, ...row }));
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return query;
  };
  return new AssistantRepository({ from } as unknown as TypedSupabaseClient);
}

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 28, 0, minutes)).toISOString();

describe('sohbet listesi', () => {
  it('dış yapay zekâların kayıtları öğrencinin kendi sohbetlerini listeden düşürmez', async () => {
    const own = [{ id: 'eski-sohbetim', outside_client: null, last_message_at: at(0) }];
    const outside = Array.from({ length: 400 }, (_, n) => ({ id: `dis-${n}`, outside_client: 'Claude', last_message_at: at(n + 1) }));
    const threads = await repository([...own, ...outside]).listThreads(false);
    expect(threads.map((thread) => thread.id)).toContain('eski-sohbetim');
  });

  it('ikisi tek listede, en yeni üstte', async () => {
    const threads = await repository([
      { id: 'a', outside_client: null, last_message_at: at(1) },
      { id: 'b', outside_client: 'Claude', last_message_at: at(2) },
      { id: 'c', outside_client: null, last_message_at: at(3) },
    ]).listThreads(false);
    expect(threads.map((thread) => thread.id)).toEqual(['c', 'b', 'a']);
  });
});
