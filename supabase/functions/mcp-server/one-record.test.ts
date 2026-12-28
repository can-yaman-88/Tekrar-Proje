// Every chat of an outside AI writes into that AI's one record: a call never
// opens an assistant thread by itself (the database does, once per
// connection), and its question goes to the end of the thread in one step.
import { assertEquals, assertFalse } from 'jsr:@std/assert@1';
import type { TypedClient } from '../_shared/supabase.ts';
import { type CallDeps, type CallPlan, runCall } from './run.ts';
import { McpStore, type SessionRow } from './store.ts';
import { cardActorOf } from './tools-autonomous.ts';

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const CONNECTION = {
  id: 'c0000000-0000-4000-8000-000000000001', clientId: 'x', clientName: 'claude-ai', kind: 'claude' as const,
  label: null, canWrite: true, name: 'Claude',
};

/** A client that answers every query with nothing, records writes, and keeps one record thread per connection. */
function fakeService() {
  const calls: { rpc: { name: string; args: Record<string, unknown> }[]; inserted: { table: string; row: Record<string, unknown> }[] } = {
    rpc: [],
    inserted: [],
  };
  const records = new Map<string, string>();
  let answers = 0;
  const rpcResult = (name: string, args: Record<string, unknown>): unknown => {
    if (name === 'mcp_session_lock') return true;
    if (name === 'user_today') return '2026-12-28';
    if (name === 'mcp_call_thread') {
      const connection = String(args.p_connection_id);
      if (!records.has(connection)) records.set(connection, `record-${records.size + 1}`);
      return records.get(connection);
    }
    if (name === 'mcp_append_call') {
      answers += 1;
      return { question_id: `q${answers}`, answer_id: `a${answers}` };
    }
    return null;
  };
  const query = (data: unknown): unknown =>
    new Proxy({}, {
      get(_target, key) {
        if (key === 'then') return (resolve: (value: unknown) => unknown) => resolve({ data, error: null });
        return () => query(data);
      },
    });
  const service = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.rpc.push({ name, args });
      return query(rpcResult(name, args));
    },
    from(table: string) {
      return new Proxy({}, {
        get(_target, key) {
          if (key === 'insert') {
            return (row: Record<string, unknown>) => {
              calls.inserted.push({ table, row });
              return query({ id: 'made' });
            };
          }
          return () => query([{ id: 'row' }]);
        },
      });
    },
  } as unknown as TypedClient;
  return { service, calls };
}

const session = (id: string, actorKind: SessionRow['actorKind'] = 'claude_chat'): SessionRow => ({
  id, connectionId: CONNECTION.id, threadId: null, protocolVersion: '2025-11-25', actorKind, actorLabel: null, begunAt: null,
});

const plan = (shows: string | null, extra: Partial<CallPlan> = {}): CallPlan => ({
  shows, label: 'Gününe baktı', refs: [], files: [], about: '', drafts: new Map(), light: true, toolName: 'mas_get_day', ...extra,
});

function depsFor(service: TypedClient, row: SessionRow): CallDeps {
  return {
    env: { EDGE_WALL_CLOCK_MS: 150_000, LLM_PROVIDER: 'openai', TEKRAR_WEB_URL: 'https://tekrar.example' },
    service, user: service, userId: USER, log: { info: () => {}, warn: () => {}, error: () => {} },
    settings: {}, preferences: { hiddenModules: [] }, store: new McpStore(service, USER), connection: CONNECTION, session: row,
  } as unknown as CallDeps;
}

const done = () => Promise.resolve({ text: 'Tamam.' });

Deno.test('three chats of one AI, reading and writing, land in one record and open no thread themselves', async () => {
  const { service, calls } = fakeService();
  const threads = new Set<string>();
  for (const [id, shows] of [['s1', null], ['s2', 'Günü yazdı'], ['s3', null]] as const) {
    threads.add((await runCall(depsFor(service, session(id)), plan(shows), done)).threadId);
  }
  assertEquals([...threads], ['record-1']);
  assertFalse(calls.inserted.some((write) => write.table === 'assistant_threads'), 'no thread per chat');
  assertFalse(calls.inserted.some((write) => write.table === 'assistant_messages'), 'messages go in through mcp_append_call');
  assertEquals(calls.rpc.filter((call) => call.name === 'mcp_append_call').length, 1, 'a read writes no message');
});

Deno.test('the log line and the link still name the chat itself, not only the record', async () => {
  const { service, calls } = fakeService();
  const result = await runCall(depsFor(service, session('chat-7')), plan('Günü yazdı'), done);
  const events = calls.inserted.filter((write) => write.table === 'mcp_live_events');
  assertEquals(events.map((event) => [event.row.thread_id, event.row.session_id]), [['record-1', 'chat-7'], ['record-1', 'chat-7']]);
  assertEquals(result.text.includes('konusma=record-1&oturum=chat-7'), true);
});

Deno.test('a scheduled job says so on its answer', async () => {
  const { service, calls } = fakeService();
  await runCall(depsFor(service, session('s1', 'claude_scheduled')), plan('Günü yazdı'), done);
  assertEquals(calls.rpc.find((call) => call.name === 'mcp_append_call')?.args.p_actor, 'claude_scheduled');
});

Deno.test('opening a hand-off moves the chat to its thread and asks for no record', async () => {
  const { service, calls } = fakeService();
  const row = session('s1');
  const result = await runCall(depsFor(service, row), plan('Devir', { threadId: 'handoff-thread' }), done);
  assertEquals([result.threadId, row.threadId], ['handoff-thread', 'handoff-thread']);
  assertFalse(calls.rpc.some((call) => call.name === 'mcp_call_thread'));
});

Deno.test('a waiting card names who left it: its answer first, its thread for older rows', () => {
  assertEquals(cardActorOf('claude_scheduled', 'claude_chat'), 'claude_scheduled');
  assertEquals(cardActorOf(null, 'claude_scheduled'), 'claude_scheduled');
  assertEquals(cardActorOf(null, undefined), 'tekrar_assistant');
});
