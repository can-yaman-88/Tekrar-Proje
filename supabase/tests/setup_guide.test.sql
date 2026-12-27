-- Kurulum: the first-steps list.
-- Run with: npx supabase test db
--
-- Proves that a new account starts with an open list and nothing done, that
-- steps tick themselves from the student's own rows (and only theirs), that
-- the student can skip steps and close the list on their own row only, and
-- that a broken list is refused.
begin;
select plan(13);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000050a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kurulum-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000050b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kurulum-b@tekrar.test', 'x', now(), now(), now());

select is(
  (select setup_guide from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'),
  '{}'::jsonb,
  'a new account starts with an open list'
);

-- B already has a course; A has nothing yet.
insert into public.courses (id, user_id, name) values
  ('bbbbbbbb-0000-4000-8000-0000000050c1', 'bbbbbbbb-0000-4000-8000-0000000050b2', 'Termodinamik');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000050a1","role":"authenticated"}';

select is(
  (select count(*) from jsonb_each(public.setup_progress()) where value = 'true'::jsonb)::int,
  0,
  'nothing is done for a new account, and another student''s course does not count'
);

select is(
  (select count(*) from jsonb_object_keys(public.setup_progress()))::int,
  10,
  'every fact is answered'
);

insert into public.courses (id, user_id, name) values
  ('aaaaaaaa-0000-4000-8000-0000000050c1', 'aaaaaaaa-0000-4000-8000-0000000050a1', 'Akışkanlar');

select is((public.setup_progress() ->> 'courses')::boolean, true, 'a course of their own ticks the course fact');
select is((public.setup_progress() ->> 'topics')::boolean, false, 'a course alone has no topics yet');
select public.set_course_general_study('aaaaaaaa-0000-4000-8000-0000000050c1', true);
select is((public.setup_progress() ->> 'topics')::boolean, true, 'a course planned without topics answers the topics question');

update public.profiles
   set setup_guide = '{"skipped": ["exams", "capacity"]}'::jsonb
 where id = 'aaaaaaaa-0000-4000-8000-0000000050a1';
select is(
  (select setup_guide -> 'skipped' from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'),
  '["exams", "capacity"]'::jsonb,
  'the student skips steps on their own list'
);

update public.profiles
   set setup_guide = jsonb_build_object('closedAt', '2026-12-14T10:00:00Z')
 where id = 'aaaaaaaa-0000-4000-8000-0000000050a1';
select is(
  (select setup_guide ->> 'closedAt' from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'),
  '2026-12-14T10:00:00Z',
  'and closes it'
);

select throws_ok(
  $$update public.profiles set setup_guide = '{"skipped": "exams"}'::jsonb
     where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'$$,
  '23514',
  null,
  'a broken list is refused'
);

update public.profiles
   set setup_guide = setup_guide || jsonb_build_object('welcomedAt', '2026-12-14T09:00:00Z')
 where id = 'aaaaaaaa-0000-4000-8000-0000000050a1';
select is(
  (select setup_guide ->> 'welcomedAt' from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'),
  '2026-12-14T09:00:00Z',
  'the welcome is marked as seen'
);

select throws_ok(
  $$update public.profiles set setup_guide = '{"welcomedAt": 5}'::jsonb
     where id = 'aaaaaaaa-0000-4000-8000-0000000050a1'$$,
  '23514',
  null,
  'a broken welcome mark is refused'
);

update public.profiles set setup_guide = '{"skipped": ["exams"]}'::jsonb
 where id = 'bbbbbbbb-0000-4000-8000-0000000050b2';

reset role;

select is(
  (select setup_guide from public.profiles where id = 'bbbbbbbb-0000-4000-8000-0000000050b2'),
  '{}'::jsonb,
  'another student''s list is out of reach'
);

set local role anon;
select throws_ok(
  $$select public.setup_progress()$$,
  '42501',
  null,
  'signed-out visitors cannot ask'
);
reset role;

select * from finish();
rollback;
