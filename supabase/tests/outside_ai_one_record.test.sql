-- One record per connected AI, instead of one per chat.
-- Run with: npx supabase test db
--
-- Proves that ten chats of one AI write into one conversation; that another
-- AI, a hand-off and another student keep their own; that a full, archived or
-- deleted record is followed by a new one; that calls of two chats make one
-- straight conversation in the order they came; that an answer says whether a
-- chat or a scheduled job wrote it; that the student's own thousand
-- conversations are not used up by outside AIs; and that only the server may
-- do any of this.
begin;
select plan(24);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-000000003001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kayit-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000003002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kayit-b@tekrar.test', 'x', now(), now(), now());

insert into public.mcp_connections (id, user_id, client_id, client_name, kind) values
  ('c3000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000003001', 'client-claude', 'claude-ai', 'claude'),
  ('c3000000-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000003001', 'client-gpt', 'openai-mcp', 'chatgpt'),
  ('c3000000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000003002', 'client-claude', 'claude-ai', 'claude');

-- Ten chats of Claude, one of ChatGPT, one of student B's Claude.
insert into public.mcp_sessions (id, user_id, connection_id, protocol_version)
select ('e3000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'aaaaaaaa-0000-4000-8000-000000003001',
       'c3000000-0000-4000-8000-0000000000a1', '2025-06-18'
  from generate_series(1, 10) n;
insert into public.mcp_sessions (id, user_id, connection_id, protocol_version) values
  ('e3000000-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-000000003001', 'c3000000-0000-4000-8000-0000000000a2', '2025-06-18'),
  ('e3000000-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-000000003002', 'c3000000-0000-4000-8000-0000000000b1', '2025-06-18');

create function pg_temp.a_call(p_session text, p_client text default 'Claude', p_connection text default 'a1') returns uuid
language sql as $$
  select public.mcp_call_thread(
    'aaaaaaaa-0000-4000-8000-000000003001', ('c3000000-0000-4000-8000-0000000000' || p_connection)::uuid,
    ('e3000000-0000-4000-8000-0000000000' || p_session)::uuid, p_client,
    '{"write": true, "web": false, "files": true, "mcp": false}'::jsonb)
$$;
create function pg_temp.a_line(p_thread uuid, p_text text, p_actor text default 'claude_chat') returns uuid
language sql as $$
  select answer_id from public.mcp_append_call(
    'aaaaaaaa-0000-4000-8000-000000003001', p_thread, p_text, '[]'::jsonb,
    '{"write": true, "web": false, "files": true, "mcp": false}'::jsonb, p_actor)
$$;

-- 1. One record for every chat ---------------------------------------------------
select is(
  (select count(distinct pg_temp.a_call(lpad(n::text, 2, '0')))::int from generate_series(1, 10) n), 1,
  'ten chats of one AI write into one conversation');
select is(
  (select count(*)::int from public.assistant_threads where user_id = 'aaaaaaaa-0000-4000-8000-000000003001'), 1,
  'and only one conversation is made');
select matches(
  (select title from public.assistant_threads where user_id = 'aaaaaaaa-0000-4000-8000-000000003001'),
  '^Claude ile konuşmalar · \d{2}\.\d{2}\.\d{4}$', 'it is named for the AI and the day it began');
select is(
  (select count(distinct thread_id)::int from public.mcp_sessions where connection_id = 'c3000000-0000-4000-8000-0000000000a1'), 1,
  'every chat points at it');
select isnt(pg_temp.a_call('c1', 'ChatGPT', 'a2'), pg_temp.a_call('01'), 'another AI has a record of its own');

select pg_temp.a_call('02', 'Masaüstü Claude');
select is(
  (select outside_client from public.assistant_threads where id = pg_temp.a_call('01', 'Masaüstü Claude')),
  'Masaüstü Claude', 'a new name for the AI shows on its record');

select throws_ok(
  $$ select public.mcp_call_thread('bbbbbbbb-0000-4000-8000-000000003002', 'c3000000-0000-4000-8000-0000000000a1',
       'e3000000-0000-4000-8000-000000000001', 'Claude', '{"write": false, "web": false, "files": false, "mcp": false}') $$,
  'P0002', NULL, 'another student''s connection is not found');

-- 2. Calls of two chats make one straight conversation -----------------------------
select pg_temp.a_line(pg_temp.a_call('01'), 'birinci');
select pg_temp.a_line(pg_temp.a_call('02'), 'ikinci', 'claude_scheduled');
select pg_temp.a_line(pg_temp.a_call('01'), 'üçüncü');
select results_eq(
  $$ with recursive line as (
       select id, content, role, 1 as depth from public.assistant_messages
        where thread_id = pg_temp.a_call('01') and parent_id is null
       union all
       select m.id, m.content, m.role, l.depth + 1 from public.assistant_messages m join line l on m.parent_id = l.id
     )
     select content from line where role = 'user' order by depth $$,
  array['birinci', 'ikinci', 'üçüncü'],
  'questions follow one another even while the answers before them are still being written');
select is(
  (select count(*)::int from (select parent_id from public.assistant_messages where thread_id = pg_temp.a_call('01')
     group by parent_id having count(*) > 1) forks), 0, 'and never fork');
select is(
  (select array_agg(role order by created_at) from public.assistant_messages where thread_id = pg_temp.a_call('01')),
  array['user', 'assistant', 'user', 'assistant', 'user', 'assistant'], 'read by time, each answer comes after its question');
select is(
  (select array_agg(outside_actor order by created_at) from public.assistant_messages
    where thread_id = pg_temp.a_call('01') and role = 'assistant'),
  array['claude_chat', 'claude_scheduled', 'claude_chat'], 'an answer says whether a chat or a scheduled job wrote it');
select throws_ok(
  $$ select * from public.mcp_append_call('bbbbbbbb-0000-4000-8000-000000003002',
       (select thread_id from public.mcp_sessions where id = 'e3000000-0000-4000-8000-000000000001'), 'x', '[]', null, 'claude_chat') $$,
  'P0002', NULL, 'nothing is written into another student''s conversation');

-- 3. A hand-off keeps its own thread ------------------------------------------------
insert into public.assistant_threads (id, user_id, title, outside_client) values
  ('d3000000-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-000000003001', 'Devredilen soru', 'Claude');
update public.mcp_sessions set thread_id = 'd3000000-0000-4000-8000-0000000000f1' where id = 'e3000000-0000-4000-8000-000000000003';
select is(pg_temp.a_call('03'), 'd3000000-0000-4000-8000-0000000000f1'::uuid, 'a chat that opened a hand-off goes on in its thread');
select isnt(pg_temp.a_call('04'), 'd3000000-0000-4000-8000-0000000000f1'::uuid, 'the other chats stay on the record');

-- 4. Full, archived, deleted: a new record -------------------------------------------
create temp table kept as select pg_temp.a_call('01') as first_record;
select pg_temp.a_line(pg_temp.a_call('01'), 'dolgu ' || n) from generate_series(1, 97) n;
select isnt(pg_temp.a_call('01'), (select first_record from kept), 'at 200 messages a new record begins');
select is(pg_temp.a_call('05'), pg_temp.a_call('01'), 'and the other chats move to it');
select ok(exists (select 1 from public.assistant_threads where id = (select first_record from kept)), 'the full one stays');

create temp table second as select pg_temp.a_call('01') as record;
update public.assistant_threads set archived_at = now() where id = (select record from second);
select isnt(pg_temp.a_call('01'), (select record from second), 'an archived record is not written into');
delete from public.assistant_threads where id = pg_temp.a_call('01');
select lives_ok($$ select pg_temp.a_line(pg_temp.a_call('01'), 'silindikten sonra') $$, 'a deleted record is followed by a new one');

-- 5. The limit of a thousand -----------------------------------------------------------
insert into public.assistant_threads (user_id, title, outside_client)
select 'bbbbbbbb-0000-4000-8000-000000003002', 'eski ' || n, 'Claude' from generate_series(1, 1000) n;
select lives_ok(
  $$ insert into public.assistant_threads (user_id, title) values ('bbbbbbbb-0000-4000-8000-000000003002', 'Kendi sohbetim') $$,
  'a thousand outside conversations leave the student''s own chats alone');
select throws_ok(
  $$ insert into public.assistant_threads (user_id, title, outside_client) values ('bbbbbbbb-0000-4000-8000-000000003002', 'x', 'Claude') $$,
  '23514', NULL, 'an outside AI still cannot open more than a thousand');

-- 6. Only the server -------------------------------------------------------------------
select ok(not has_function_privilege('authenticated', 'public.mcp_call_thread(uuid, uuid, uuid, text, jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.mcp_call_thread(uuid, uuid, uuid, text, jsonb)', 'execute'),
  'the student cannot ask for a call''s thread');
select ok(not has_function_privilege('authenticated', 'public.mcp_append_call(uuid, uuid, text, jsonb, jsonb, text)', 'execute')
      and not has_function_privilege('anon', 'public.mcp_append_call(uuid, uuid, text, jsonb, jsonb, text)', 'execute'),
  'nor write a call');
select ok(not has_column_privilege('authenticated', 'public.mcp_connections', 'record_thread_id', 'update'),
  'nor point a connection at another conversation');

select * from finish();
rollback;
