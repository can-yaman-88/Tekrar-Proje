-- Conversation groups and the relay rows a long answer is handed on with.
-- Run with: npx supabase test db
--
-- Proves that a student files only their own conversations into groups, with
-- a name that is trimmed and short; and that the relay table — the state of
-- an answer between two Edge Function workers — is out of the app's reach
-- entirely, keeps one row per answer, and goes with its answer.
begin;
select plan(14);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'fa@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'fb@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('72000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Termo vize'),
  ('72000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Araştırma'),
  ('72000000-0000-4000-8000-00000000000b', 'bbbbbbbb-0000-4000-8000-0000000000b2', 'B sohbeti');

insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('73000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '72000000-0000-4000-8000-000000000001', null, 'user', 'Carnot verimi?');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, status, content) values
  ('73000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '72000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 'assistant', 'running', '');

-- ---------------------------------------------------------------------------
-- 1. Groups.
-- ---------------------------------------------------------------------------
select is(
  (select folder from public.assistant_threads where id = '72000000-0000-4000-8000-000000000001'),
  null,
  'a conversation starts in no group'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';

select lives_ok(
  $$update public.assistant_threads set folder = 'Termodinamik' where id in
    ('72000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002')$$,
  'the student puts their conversations into a group'
);
select is(
  (select count(*)::int from public.assistant_threads where folder = 'Termodinamik'),
  2,
  'both are in it'
);
select lives_ok(
  $$update public.assistant_threads set folder = 'Termo' where folder = 'Termodinamik'$$,
  'a group is renamed by renaming it on its conversations'
);
select throws_ok(
  $$update public.assistant_threads set folder = '   ' where id = '72000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a group has a name'
);
select throws_ok(
  $$update public.assistant_threads set folder = ' Termo ' where id = '72000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'the name is stored trimmed'
);
select throws_ok(
  $$update public.assistant_threads set folder = repeat('a', 61) where id = '72000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'and short'
);
select is_empty(
  $$update public.assistant_threads set folder = 'Benim' where id = '72000000-0000-4000-8000-00000000000b' returning id$$,
  'another student''s conversation cannot be filed'
);
select lives_ok(
  $$update public.assistant_threads set folder = null where id = '72000000-0000-4000-8000-000000000002'$$,
  'a conversation leaves its group'
);

-- ---------------------------------------------------------------------------
-- 2. Relays: the Edge Function's alone.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select * from public.assistant_turn_relays$$,
  '42501', null, 'the app cannot read a relay'
);
select throws_ok(
  $$insert into public.assistant_turn_relays (answer_id, user_id, state) values
    ('73000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', '{}')$$,
  '42501', null, 'nor write one'
);
reset role;

insert into public.assistant_turn_relays (answer_id, user_id, state)
values ('73000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', '{"v": 1}');

select throws_ok(
  $$insert into public.assistant_turn_relays (answer_id, user_id, state) values
    ('73000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', '{"v": 1}')$$,
  '23505', null, 'one relay per answer'
);
select throws_ok(
  $$insert into public.assistant_turn_relays (answer_id, user_id, state) values
    ('73000000-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b2', '{"v": 1}')$$,
  '23503', null, 'a relay belongs to its answer''s student'
);

delete from public.assistant_messages where id = '73000000-0000-4000-8000-000000000002';
select is(
  (select count(*)::int from public.assistant_turn_relays where answer_id = '73000000-0000-4000-8000-000000000002'),
  0,
  'the relay goes with its answer'
);

select * from finish();
rollback;
