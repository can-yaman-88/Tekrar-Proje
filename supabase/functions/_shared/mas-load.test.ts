import { assertEquals } from 'jsr:@std/assert@1';
import { readSideLoad } from './mas-load.ts';
import type { TypedClient } from './supabase.ts';

const DEEP_WORK = {
  id: 'm1',
  title: 'Kalem prototipi',
  scheduled_date: '2026-10-07',
  start_time: null,
  routine_id: null,
  estimated_minutes: 90,
  consumes_capacity: true,
  status: 'todo',
  completed_at: null,
  project: { title: 'Akıllı kalem' },
};

/** A client that answers each table with fixed rows, whatever is asked of it. */
const clientWith = (rows: Record<string, { data: unknown; error: unknown }>): TypedClient => {
  const from = (table: string) => {
    const answer = rows[table] ?? { data: [], error: null };
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => void) => resolve(answer),
    };
    for (const step of ['select', 'eq', 'or', 'order', 'limit', 'not', 'gte', 'lte', 'maybeSingle']) query[step] = () => query;
    return query;
  };
  return { from } as unknown as TypedClient;
};

const WINDOW = { historyFrom: '2026-09-01', from: '2026-10-05', to: '2026-10-11', timeZone: 'Europe/Istanbul' };

Deno.test('açık Projeler: derin iş günü daraltır', async () => {
  const client = clientWith({ profiles: { data: { hidden_modules: [] }, error: null }, mas_tasks: { data: [DEEP_WORK], error: null } });
  assertEquals((await readSideLoad(client, 'u', WINDOW)).tasks.map((task) => task.title), ['Kalem prototipi']);
});

Deno.test('kapalı Projeler: eski proje işleri çalışma gününden düşmez', async () => {
  const client = clientWith({ profiles: { data: { hidden_modules: ['mas'] }, error: null }, mas_tasks: { data: [DEEP_WORK], error: null } });
  assertEquals(await readSideLoad(client, 'u', WINDOW), { sideWork: [], tasks: [] });
});

Deno.test('ayar okunamazsa bölüm açık sayılır, plan düşmez', async () => {
  const client = clientWith({ profiles: { data: null, error: { message: 'down' } }, mas_tasks: { data: [DEEP_WORK], error: null } });
  assertEquals((await readSideLoad(client, 'u', WINDOW)).tasks.length, 1);
});
