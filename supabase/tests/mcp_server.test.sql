-- Tekrar as an MCP server: connections, sessions, hand-offs and live events.
-- Run with: npx supabase test db
--
-- Proves that a student sees and changes only their own connections — and of
-- them only the name and the write switch — that a hand-off opens its thread
-- under a short code, that sessions are the service role's alone, that the
-- session lock lets one call in at a time, and that live events reach only
-- their owner.
begin;
select plan(17);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'mcp-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'mcp-b@tekrar.test', 'x', now(), now(), now());

-- What the mcp-server function writes with the service role.
insert into public.mcp_connections (id, user_id, client_id, client_name, kind) values
  ('c0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'client-claude', 'claude-ai', 'claude'),
  ('c0000000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'client-gpt', 'openai-mcp', 'chatgpt');

select throws_ok(
  $$ insert into public.mcp_connections (user_id, client_id, kind) values ('aaaaaaaa-0000-4000-8000-0000000000f1', 'x', 'skynet') $$,
  '23514', NULL, 'a connection is one of the known families (or other)'
);
select throws_ok(
  $$ insert into public.mcp_connections (user_id, client_id) values ('aaaaaaaa-0000-4000-8000-0000000000f1', 'client-claude') $$,
  '23505', NULL, 'one row per OAuth client and student'
);

insert into public.assistant_threads (id, user_id, title, mcp_connection_id, outside_client) values
  ('d0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Claude sohbeti',
   'c0000000-0000-4000-8000-0000000000a1', 'Claude');
insert into public.mcp_sessions (id, user_id, connection_id, thread_id, protocol_version) values
  ('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'c0000000-0000-4000-8000-0000000000a1',
   'd0000000-0000-4000-8000-0000000000a1', '2025-06-18');

select ok(
  public.mcp_session_lock('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 60),
  'a free session can be locked'
);
select ok(
  not public.mcp_session_lock('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 60),
  'a locked session cannot be locked again'
);
select lives_ok(
  $$ select public.mcp_session_unlock('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1') $$,
  'the lock is let go'
);
select ok(
  not public.mcp_session_lock('e0000000-0000-4000-8000-0000000000a1', 'bbbbbbbb-0000-4000-8000-0000000000f2', 60),
  'another student cannot lock it'
);

insert into public.mcp_live_events (user_id, thread_id, client, label, invalidate) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000a1', 'Claude', 'Plan önizlemesi', '{tasks}');

-- ---------------------------------------------------------------------------
-- As student A
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

select is((select count(*)::int from public.mcp_connections), 1, 'a student sees only their own connections');
select is((select count(*)::int from public.mcp_live_events), 1, 'and their own live events');

update public.mcp_connections set label = '  Masaüstü   Claude ', can_write = false where id = 'c0000000-0000-4000-8000-0000000000a1';
select is(
  (select label || ':' || can_write::text from public.mcp_connections where id = 'c0000000-0000-4000-8000-0000000000a1'),
  'Masaüstü Claude:false',
  'the student renames a connection and turns its writing off'
);
select throws_ok(
  $$ update public.mcp_connections set client_id = 'stolen' where id = 'c0000000-0000-4000-8000-0000000000a1' $$,
  '42501', NULL, 'the client a connection belongs to is not the student''s to change'
);
select throws_ok(
  $$ insert into public.mcp_connections (user_id, client_id) values ('aaaaaaaa-0000-4000-8000-0000000000f1', 'mine') $$,
  '42501', NULL, 'connections are made by the server, not the app'
);
select throws_ok(
  $$ select * from public.mcp_sessions $$,
  '42501', NULL, 'sessions are the service role''s alone'
);
select throws_ok(
  $$ select public.mcp_session_lock('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 60) $$,
  '42501', NULL, 'the app cannot take a session''s lock'
);

select matches(
  (select h.code from public.create_mcp_handoff(
     'K1 konusundan mini sınav hazırla',
     '[{"kind": "topic", "id": "a1a00000-0000-4000-8000-000000000001", "tag": "K1"}]'::jsonb,
     'files',
     'c0000000-0000-4000-8000-0000000000a1'
   ) h),
  '^[0-9A-HJKMNP-TV-Z]{6}$',
  'a hand-off gets a six-letter code'
);
select is(
  (select t.outside_client || ':' || (t.capabilities ->> 'write')
     from public.assistant_threads t
     join public.mcp_handoffs h on h.thread_id = t.id),
  'Masaüstü Claude:false',
  'its thread is open already, named for the AI and with its write switch'
);
select throws_ok(
  $$ select * from public.create_mcp_handoff('x', '[]'::jsonb, null, 'c0000000-0000-4000-8000-0000000000b1') $$,
  'P0002', NULL, 'another student''s AI cannot be picked'
);

-- ---------------------------------------------------------------------------
-- As student B
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000f2","role":"authenticated"}';
select is(
  (select count(*)::int from public.mcp_handoffs) + (select count(*)::int from public.mcp_live_events),
  0,
  'another student sees none of A''s hand-offs or events'
);

select * from finish();
rollback;
