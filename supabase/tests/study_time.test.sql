-- Çalışma süreleri (migration 20261204000000).
-- Run with: npx supabase test db
--
-- Proves that focus time may come with no course (and then with no topic or
-- task), that a row says who wrote it, and that log_study_time files a
-- stretch under the most specific subject, refuses contradictions, a group
-- task, other students' rows and impossible times, stores a repeat once, and
-- that nothing lets the signed-in student's client write the table directly,
-- and that a token issued to an outside AI (OAuth client_id claim) can add
-- study time but never delete or change either clock's rows.
begin;
select plan(25);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000005a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'stime-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000005b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'stime-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c5a00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'Termodinamik'),
  ('c5a00000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'Statik'),
  ('c5a00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000005b2', 'Başkasının');
insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d5a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'c5a00000-0000-4000-8000-00000000000a', 'Çevrimler', 2, 0),
  ('d5a00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000005b2', 'c5a00000-0000-4000-8000-0000000000bb', 'Gizli', 1, 0);
insert into public.tasks (id, user_id, topic_id, title, type, due_date) values
  ('f5a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'd5a00000-0000-4000-8000-000000000001',
   'Çevrim soruları', 'quiz', current_date),
  ('f5a00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'd5a00000-0000-4000-8000-000000000001',
   'Ödev', 'problem_set', current_date);
insert into public.tasks (id, user_id, topic_id, parent_task_id, title, type, due_date) values
  ('f5a00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'd5a00000-0000-4000-8000-000000000001',
   'f5a00000-0000-4000-8000-000000000002', 'Ödev · 1. soru', 'problem_set', current_date);

-- ---------------------------------------------------------------------------
-- 1. The table: no course allowed, but then nothing below it
-- ---------------------------------------------------------------------------
insert into public.focus_sessions (user_id, client_id, course_id, kind, started_at, ended_at, minutes) values
  ('aaaaaaaa-0000-4000-8000-0000000005a1', '05a00000-0000-4000-8000-000000000001', null, 'timer',
   now() - interval '2 hours', now() - interval '90 minutes', 30);
select is(
  (select origin from public.focus_sessions where client_id = '05a00000-0000-4000-8000-000000000001'),
  'timer',
  'a row with no course is kept, and a row says it came from the timer unless told otherwise'
);

select throws_ok(
  $$insert into public.focus_sessions (user_id, client_id, course_id, topic_id, kind, started_at, ended_at, minutes) values
    ('aaaaaaaa-0000-4000-8000-0000000005a1', '05a00000-0000-4000-8000-000000000002', null,
     'd5a00000-0000-4000-8000-000000000001', 'timer', now() - interval '1 hour', now(), 60)$$,
  '23514', null,
  'a topic with no course is refused'
);

select throws_ok(
  $$insert into public.focus_sessions (user_id, client_id, course_id, origin, kind, started_at, ended_at, minutes) values
    ('aaaaaaaa-0000-4000-8000-0000000005a1', '05a00000-0000-4000-8000-000000000003', null, 'phone', 'timer',
     now() - interval '1 hour', now(), 60)$$,
  '23514', null,
  'origin is timer or tekrar only'
);

-- ---------------------------------------------------------------------------
-- 2. log_study_time as the student
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000005a1","role":"authenticated"}';

select is(
  (select (public.log_study_time(now() - interval '3 hours', 45, null, null, 'f5a00000-0000-4000-8000-000000000001'))
     ->> 'course_id'),
  'c5a00000-0000-4000-8000-00000000000a',
  'a task brings its topic and course'
);

select is(
  (select row(f.topic_id, f.origin, f.kind, f.minutes, f.ended_at - f.started_at)::text
     from public.focus_sessions f where f.task_id = 'f5a00000-0000-4000-8000-000000000001'),
  '(d5a00000-0000-4000-8000-000000000001,tekrar,manual,45,00:45:00)',
  'the entry is a finished manual stretch written by Tekrar, ending minutes after it started'
);

select is(
  (select (public.log_study_time(now() - interval '3 hours', 45, null, null, 'f5a00000-0000-4000-8000-000000000001'))
     ->> 'duplicate'),
  'true',
  'the same stretch entered again is not stored twice'
);

select is(
  (select count(*)::int from public.focus_sessions where task_id = 'f5a00000-0000-4000-8000-000000000001'),
  1,
  'one row for the repeated entry'
);

select is(
  (select (public.log_study_time(now() - interval '5 hours', 20, null, 'd5a00000-0000-4000-8000-000000000001', null))
     ->> 'course_id'),
  'c5a00000-0000-4000-8000-00000000000a',
  'a topic brings its course'
);

select is(
  (select (public.log_study_time(now() - interval '6 hours', 15, 'c5a00000-0000-4000-8000-00000000000b', null, null))
     ->> 'topic_id'),
  null,
  'a course alone is "konu geneli"'
);

select is(
  (select (public.log_study_time(now() - interval '7 hours', 25)) ->> 'course_id'),
  null,
  'no subject at all is "konu dışı"'
);

select throws_ok(
  $$select public.log_study_time(now() - interval '1 hour', 30, 'c5a00000-0000-4000-8000-00000000000b',
                                 'd5a00000-0000-4000-8000-000000000001', null)$$,
  '22023', null,
  'a topic of another course is refused, not guessed'
);

select throws_ok(
  $$select public.log_study_time(now() - interval '1 hour', 30, null, null, 'f5a00000-0000-4000-8000-000000000002')$$,
  '22023', null,
  'a group task carries no time of its own'
);

select lives_ok(
  $$select public.log_study_time(now() - interval '1 hour', 30, null, null, 'f5a00000-0000-4000-8000-000000000003')$$,
  'a step of a group task takes time'
);

select throws_ok(
  $$select public.log_study_time(now() - interval '1 hour', 30, 'c5a00000-0000-4000-8000-0000000000bb', null, null)$$,
  'P0002', null,
  'another student''s course is not found'
);

select throws_ok(
  $$select public.log_study_time(now() - interval '1 hour', 30, null, 'd5a00000-0000-4000-8000-0000000000bb', null)$$,
  'P0002', null,
  'another student''s topic is not found'
);

select throws_ok(
  $$select public.log_study_time(now() + interval '1 hour', 30)$$,
  '22023', null,
  'a stretch that has not ended yet is refused'
);

select throws_ok(
  $$select public.log_study_time(now() - interval '2 hours', 0)$$,
  '22023', null,
  'zero minutes are refused'
);

-- ---------------------------------------------------------------------------
-- 3. The student's own client still cannot write the table directly
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.focus_sessions (user_id, client_id, kind, origin, started_at, ended_at, minutes) values
    ('aaaaaaaa-0000-4000-8000-0000000005a1', '05a00000-0000-4000-8000-000000000009', 'manual', 'tekrar',
     now() - interval '1 hour', now(), 60)$$,
  '42501', null,
  'a direct insert from the app is still refused'
);

-- ---------------------------------------------------------------------------
-- 4. An outside AI's token: add yes, delete or change no
-- ---------------------------------------------------------------------------
reset role;
insert into public.task_sessions (id, user_id, task_id, started_at, ended_at, minutes) values
  ('75a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000005a1', 'f5a00000-0000-4000-8000-000000000001',
   now() - interval '9 hours', now() - interval '8 hours', 60);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000005a1","role":"authenticated","client_id":"claude-ai"}';

select lives_ok(
  $$select public.log_study_time(now() - interval '10 hours', 35)$$,
  'an outside AI can enter study time'
);

delete from public.focus_sessions where user_id = 'aaaaaaaa-0000-4000-8000-0000000005a1';
delete from public.task_sessions where user_id = 'aaaaaaaa-0000-4000-8000-0000000005a1';
update public.task_sessions set minutes = 1 where id = '75a00000-0000-4000-8000-000000000001';

reset role;
select is(
  (select count(*)::int from public.focus_sessions where user_id = 'aaaaaaaa-0000-4000-8000-0000000005a1'),
  7,
  'an outside AI''s delete leaves every focus row in place'
);
select is(
  (select minutes::int from public.task_sessions where id = '75a00000-0000-4000-8000-000000000001'),
  60,
  'an outside AI can neither delete nor change a stopwatch row'
);

-- The web app's own session token (no client_id) keeps what it could do.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000005a1","role":"authenticated"}';
update public.task_sessions set minutes = 55 where id = '75a00000-0000-4000-8000-000000000001';
select is(
  (select minutes::int from public.task_sessions where id = '75a00000-0000-4000-8000-000000000001'),
  55,
  'the web app can still correct its stopwatch'
);
delete from public.focus_sessions where client_id = '05a00000-0000-4000-8000-000000000001';
select is(
  (select count(*)::int from public.focus_sessions where client_id = '05a00000-0000-4000-8000-000000000001'),
  0,
  'the web app can still delete a focus row'
);

-- Another student's rows stay out of reach whatever the token.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000005b2","role":"authenticated"}';
delete from public.task_sessions where id = '75a00000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*)::int from public.task_sessions where id = '75a00000-0000-4000-8000-000000000001'),
  1,
  'another student cannot delete it'
);

select is(
  (select has_function_privilege('anon', 'public.log_study_time(timestamptz, integer, uuid, uuid, uuid)', 'execute')),
  false,
  'anon cannot call log_study_time'
);

select * from finish();
rollback;
