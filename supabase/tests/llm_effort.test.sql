-- The thinking level: Settings' (profiles.llm_effort) and a conversation's
-- own (assistant_threads.llm_effort).
-- Run with: npx supabase test db
--
-- Proves that both take the scale's levels and null and refuse anything
-- else, that the student sets their own thread's level, and that another
-- student's thread is out of reach.
begin;
select plan(8);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'effort-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'effort-b@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('7ef00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'A sohbeti'),
  ('7ef00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2', 'B sohbeti');

select is(
  (select llm_effort from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000000e1'),
  null,
  'a new student lets each model think as it does by default'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

update public.profiles set llm_effort = 'xhigh' where id = 'aaaaaaaa-0000-4000-8000-0000000000e1';
select is(
  (select llm_effort from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000000e1'),
  'xhigh',
  'the student picks a level in Settings'
);

select throws_ok(
  $$update public.profiles set llm_effort = 'turbo' where id = 'aaaaaaaa-0000-4000-8000-0000000000e1'$$,
  '23514',
  null,
  'a level off the scale is refused'
);

update public.assistant_threads set llm_effort = 'none' where id = '7ef00000-0000-4000-8000-000000000001';
select is(
  (select llm_effort from public.assistant_threads where id = '7ef00000-0000-4000-8000-000000000001'),
  'none',
  'the student sets a conversation''s own level'
);

update public.assistant_threads set llm_effort = null where id = '7ef00000-0000-4000-8000-000000000001';
select is(
  (select llm_effort from public.assistant_threads where id = '7ef00000-0000-4000-8000-000000000001'),
  null,
  'and hands it back to Settings'
);

select throws_ok(
  $$update public.assistant_threads set llm_effort = 'ultra' where id = '7ef00000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'a thread refuses a level off the scale too'
);

update public.assistant_threads set llm_effort = 'max' where id = '7ef00000-0000-4000-8000-0000000000bb';

reset role;

select is(
  (select llm_effort from public.assistant_threads where id = '7ef00000-0000-4000-8000-0000000000bb'),
  null,
  'another student''s conversation is not touched'
);

select col_has_check('public', 'profiles', 'llm_effort', 'Settings'' level has its check');

select * from finish();
rollback;
