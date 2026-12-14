-- A skipped loop step is not a done one; a mixed set's part and homework are
-- not the topic's quiz (bug report H1 + H2).
-- Run with: npx supabase test db
begin;
select plan(14);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- task_loop_steps: the one rule (mirrors loopStepsOf in study-loop.ts)
-- ---------------------------------------------------------------------------
select is(public.task_loop_steps('problem_set', 'manual', null, false), array['quiz'],
  'a stand-alone problem set stands in for the quiz');
select is(public.task_loop_steps('problem_set', 'manual', 'f0000000-5e00-4000-8000-000000000001', false), '{}'::text[],
  'a problem set under a parent (a mixed set''s part) is no loop step');
select is(public.task_loop_steps('problem_set', 'homework', null, false), '{}'::text[],
  'homework is no loop step');
select is(public.task_loop_steps('quiz', 'manual', null, true), '{}'::text[],
  'extra work is no loop step');
select is(public.task_loop_steps('learning', 'manual', null, false), array['concept_note', 'feynman'],
  'the learning container stands in for both of its halves');

-- ---------------------------------------------------------------------------
-- Fixtures: one student, four topics
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-5e00-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'loop-skip-a@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code) values
  ('c5000000-5e00-4000-8000-000000000001', 'aaaaaaaa-5e00-4000-8000-000000000001', 'Heat Transfer', 'ME 310');

insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle, loop_skipped_steps, loop_preserved_steps) values
  ('a5000000-5e00-4000-8000-000000000001', 'aaaaaaaa-5e00-4000-8000-000000000001', 'c5000000-5e00-4000-8000-000000000001', 'Skipped quiz', 1, 0, true, array['quiz'], '{}'),
  ('a5000000-5e00-4000-8000-000000000002', 'aaaaaaaa-5e00-4000-8000-000000000001', 'c5000000-5e00-4000-8000-000000000001', 'Mixed set only', 1, 1, true, '{}', '{}'),
  ('a5000000-5e00-4000-8000-000000000003', 'aaaaaaaa-5e00-4000-8000-000000000001', 'c5000000-5e00-4000-8000-000000000001', 'Homework only', 1, 2, true, '{}', '{}'),
  ('a5000000-5e00-4000-8000-000000000004', 'aaaaaaaa-5e00-4000-8000-000000000001', 'c5000000-5e00-4000-8000-000000000001', 'Kept quiz', 1, 3, true, '{}', array['quiz']);

-- Every topic has its Feynman page done.
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at)
select ('71500000-5e00-4000-8000-00000000000' || n)::uuid, 'aaaaaaaa-5e00-4000-8000-000000000001',
       ('a5000000-5e00-4000-8000-00000000000' || n)::uuid, 'feynman', 'Feynman ' || n, '2026-12-01', 'manual', 'completed', now()
  from generate_series(1, 4) as n;

-- Topic 2: a completed mixed set whose part on this topic is a problem set.
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at) values
  ('71500000-5e00-4000-8000-000000000020', 'aaaaaaaa-5e00-4000-8000-000000000001',
   'a5000000-5e00-4000-8000-000000000002', 'mock_exam', 'Mixed set', '2026-12-02', 'manual', 'completed', now());
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at, parent_task_id) values
  ('71500000-5e00-4000-8000-000000000021', 'aaaaaaaa-5e00-4000-8000-000000000001',
   'a5000000-5e00-4000-8000-000000000002', 'problem_set', 'Mixed set part', '2026-12-02', 'manual', 'completed', now(),
   '71500000-5e00-4000-8000-000000000020');

-- Topic 3: a completed homework problem set.
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at) values
  ('71500000-5e00-4000-8000-000000000030', 'aaaaaaaa-5e00-4000-8000-000000000001',
   'a5000000-5e00-4000-8000-000000000003', 'problem_set', 'Homework 3', '2026-12-02', 'homework', 'completed', now());

-- ---------------------------------------------------------------------------
-- topic_loop_finished
-- ---------------------------------------------------------------------------
select is(public.topic_loop_finished('aaaaaaaa-5e00-4000-8000-000000000001', 'a5000000-5e00-4000-8000-000000000001'), false,
  'a skipped quiz does not finish the loop');
select is(public.topic_loop_finished('aaaaaaaa-5e00-4000-8000-000000000001', 'a5000000-5e00-4000-8000-000000000002'), false,
  'a mixed set''s part does not finish the loop');
select is(public.topic_loop_finished('aaaaaaaa-5e00-4000-8000-000000000001', 'a5000000-5e00-4000-8000-000000000003'), false,
  'homework does not finish the loop');
select is(public.topic_loop_finished('aaaaaaaa-5e00-4000-8000-000000000001', 'a5000000-5e00-4000-8000-000000000004'), true,
  'a kept (done, then removed) quiz still counts');

-- ---------------------------------------------------------------------------
-- topic_loop_steps, as the student
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-5e00-4000-8000-000000000001","role":"authenticated"}';

select is(
  (select string_agg(right(topic_id::text, 1) || ':' || feynman_done::text || '/' || quiz_done::text, ',' order by topic_id)
     from public.topic_loop_steps()),
  '1:true/false,2:true/false,3:true/false,4:true/true',
  'topic_loop_steps counts only real work and kept steps'
);

-- ---------------------------------------------------------------------------
-- A new task for a skipped step takes it off the skipped list
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status) values
  ('71500000-5e00-4000-8000-000000000010', 'aaaaaaaa-5e00-4000-8000-000000000001',
   'a5000000-5e00-4000-8000-000000000001', 'quiz', 'Quiz again', '2026-12-20', 'manual', 'pending');

select is(
  (select loop_skipped_steps from public.topics where id = 'a5000000-5e00-4000-8000-000000000001'),
  '{}'::text[],
  'adding the quiz again takes it off the skipped list'
);

-- ---------------------------------------------------------------------------
-- reset_topic_loop_steps + undo
-- ---------------------------------------------------------------------------
select set_config(
  'app.loop_reset_batch',
  public.reset_topic_loop_steps(
    '[{"topic_id":"a5000000-5e00-4000-8000-000000000004","steps":["quiz"]}]'::jsonb,
    'Kept quiz sıfırla',
    'claude_chat'
  ) ->> 'batch_id',
  true
);

select is(
  (select loop_preserved_steps from public.topics where id = 'a5000000-5e00-4000-8000-000000000004'),
  '{}'::text[],
  'reset_topic_loop_steps clears the kept quiz'
);

select public.revert_undo_batch(current_setting('app.loop_reset_batch')::uuid);

select is(
  (select loop_preserved_steps from public.topics where id = 'a5000000-5e00-4000-8000-000000000004'),
  array['quiz'],
  'undoing the reset brings the kept quiz back'
);

-- ---------------------------------------------------------------------------
-- apply_daily_checkin: removing a mixed set keeps no quiz for its parts
-- ---------------------------------------------------------------------------
reset role;
insert into public.daily_logs (id, user_id, log_date, raw_text, status) values
  ('d5000000-5e00-4000-8000-000000000001', 'aaaaaaaa-5e00-4000-8000-000000000001', '2026-12-05', '/asistan: karışık seti sil', 'processing');

select public.apply_daily_checkin(
  'aaaaaaaa-5e00-4000-8000-000000000001',
  'd5000000-5e00-4000-8000-000000000001',
  'test-model',
  'Mixed set removed',
  '[]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  '[{"task_id":"71500000-5e00-4000-8000-000000000020","reason":"remove","keep_loop":true}]'::jsonb
);

select is(
  (select cardinality(loop_preserved_steps) + cardinality(loop_skipped_steps)
     from public.topics where id = 'a5000000-5e00-4000-8000-000000000002'),
  0,
  'removing a mixed set keeps or skips no loop step for its parts'
);

select * from finish();
rollback;
