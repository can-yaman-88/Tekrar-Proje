-- Dış Asistan günlüğü: the readable log of what outside AIs did.
-- Run with: npx supabase test db
--
-- Proves that the new columns take only sane values; that a student marks
-- their own lines read, pins and deletes them but cannot rewrite what the AI
-- did or touch another student's lines; that a deleted assistant conversation
-- keeps its log lines; that pruning follows the student's chosen days and
-- never removes a pinned line; and that the two new settings are the
-- student's to change and checked.
begin;
select plan(18);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000014a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'log-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000014b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'log-b@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('d1400000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude sohbeti'),
  ('d1400000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000014b2', 'B sohbeti');

-- What the mcp-server function writes with the service role: one call, running then done.
insert into public.mcp_live_events
  (user_id, thread_id, client, label, status, call_id, tool, session_id, detail, card_count, duration_ms)
values
  ('aaaaaaaa-0000-4000-8000-0000000014a1', 'd1400000-0000-4000-8000-0000000000a1', 'Claude', 'Plan önizlemesi',
   'running', 'f1400000-0000-4000-8000-0000000000c1', 'preview_plan', 'e1400000-0000-4000-8000-0000000000a1', null, 0, null),
  ('aaaaaaaa-0000-4000-8000-0000000014a1', 'd1400000-0000-4000-8000-0000000000a1', 'Claude', 'Plan önizlemesi',
   'done', 'f1400000-0000-4000-8000-0000000000c1', 'preview_plan', 'e1400000-0000-4000-8000-0000000000a1',
   'Bu hafta için 6 görevlik plan önerildi.', 1, 1840),
  ('bbbbbbbb-0000-4000-8000-0000000014b2', 'd1400000-0000-4000-8000-0000000000b1', 'ChatGPT', 'Durum okundu',
   'done', 'f1400000-0000-4000-8000-0000000000d1', 'get_state', null, null, 0, 300);

select throws_ok(
  $$ insert into public.mcp_live_events (user_id, client, label, card_count)
     values ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'x', 51) $$,
  '23514', NULL, 'a line has at most 50 cards'
);
select throws_ok(
  $$ insert into public.mcp_live_events (user_id, client, label, detail)
     values ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'x', repeat('a', 2001)) $$,
  '23514', NULL, 'a summary is at most 2000 characters'
);
select throws_ok(
  $$ insert into public.mcp_live_events (user_id, client, label, duration_ms)
     values ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'x', -1) $$,
  '23514', NULL, 'a call never takes negative time'
);
select lives_ok(
  $$ insert into public.mcp_live_events (user_id, client, label)
     values ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'Sohbetsiz satır') $$,
  'a line needs no assistant conversation'
);
select is(
  (select outside_log_days::int || ':' || outside_dismiss_expired::text from public.profiles
    where id = 'aaaaaaaa-0000-4000-8000-0000000014a1'),
  '30:true',
  'a student keeps 30 days and dismisses expired approvals by default'
);

-- ---------------------------------------------------------------------------
-- As student A
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000014a1","role":"authenticated"}';

select is((select count(*)::int from public.mcp_live_events), 3, 'a student sees only their own lines');

update public.mcp_live_events set read_at = now(), pinned_at = now()
 where call_id = 'f1400000-0000-4000-8000-0000000000c1';
select is(
  (select count(*)::int from public.mcp_live_events
    where call_id = 'f1400000-0000-4000-8000-0000000000c1' and read_at is not null and pinned_at is not null),
  2,
  'the student marks a call read and pins it'
);
select throws_ok(
  $$ update public.mcp_live_events set label = 'başka bir şey' where call_id = 'f1400000-0000-4000-8000-0000000000c1' $$,
  '42501', NULL, 'but cannot rewrite what the AI did'
);

update public.mcp_live_events set read_at = now() where call_id = 'f1400000-0000-4000-8000-0000000000d1';
delete from public.mcp_live_events where call_id = 'f1400000-0000-4000-8000-0000000000d1';

update public.profiles set outside_log_days = 7, outside_dismiss_expired = false
 where id = 'aaaaaaaa-0000-4000-8000-0000000014a1';
select is(
  (select outside_log_days::int || ':' || outside_dismiss_expired::text from public.profiles
    where id = 'aaaaaaaa-0000-4000-8000-0000000014a1'),
  '7:false',
  'the student changes how long the log is kept and the expired switch'
);
select throws_ok(
  $$ update public.profiles set outside_log_days = 365 where id = 'aaaaaaaa-0000-4000-8000-0000000014a1' $$,
  '23514', NULL, 'only 1, 7, 30 or 90 days'
);

delete from public.mcp_live_events where label = 'Sohbetsiz satır';
select is((select count(*)::int from public.mcp_live_events), 2, 'the student deletes their own line');

-- ---------------------------------------------------------------------------
-- As student B
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000014b2","role":"authenticated"}';
select is((select count(*)::int from public.mcp_live_events), 1, 'B sees only B''s line');

-- ---------------------------------------------------------------------------
-- Back as the database owner: what A's update and delete did to B.
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select count(*)::int from public.mcp_live_events
    where call_id = 'f1400000-0000-4000-8000-0000000000d1' and read_at is null),
  1,
  'A could neither mark nor delete B''s line'
);

-- A deleted conversation keeps its lines.
delete from public.assistant_threads where id = 'd1400000-0000-4000-8000-0000000000a1';
select is(
  (select count(*)::int from public.mcp_live_events
    where call_id = 'f1400000-0000-4000-8000-0000000000c1' and thread_id is null),
  2,
  'deleting the conversation keeps the log lines'
);

-- Pruning: A keeps 7 days now. An old unpinned line goes, an old pinned line stays.
insert into public.mcp_live_events (user_id, client, label, created_at) values
  ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'Eski satır', now() - interval '8 days');
insert into public.mcp_live_events (user_id, client, label, created_at, pinned_at) values
  ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'Eski sabit satır', now() - interval '8 days', now());
update public.mcp_live_events set created_at = now() - interval '8 days'
 where call_id = 'f1400000-0000-4000-8000-0000000000c1';
insert into public.mcp_live_events (user_id, client, label) values
  ('aaaaaaaa-0000-4000-8000-0000000014a1', 'Claude', 'Yeni satır');

select is(
  (select count(*)::int from public.mcp_live_events where label = 'Eski satır'),
  0,
  'a line older than the chosen days is pruned'
);
select is(
  (select count(*)::int from public.mcp_live_events
    where label = 'Eski sabit satır' or call_id = 'f1400000-0000-4000-8000-0000000000c1'),
  3,
  'pinned lines are never pruned'
);
select is(
  (select count(*)::int from public.mcp_live_events where user_id = 'bbbbbbbb-0000-4000-8000-0000000014b2'),
  1,
  'pruning one student never touches another'
);
select ok(
  not has_function_privilege('authenticated', 'public.mcp_live_events_prune()', 'execute'),
  'the prune function is not the student''s to call'
);

select * from finish();
rollback;
