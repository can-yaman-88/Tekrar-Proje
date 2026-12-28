-- Faz 1b schema, RPCs, undo_batches, general topic, review suppression, and RLS tests.
-- Run with: npx supabase test db
begin;
select plan(37);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Schema: new columns, enum values, undo_batches table
-- ---------------------------------------------------------------------------
-- [1]..[12]
select has_column('public', 'exams', 'duration_minutes', 'exams.duration_minutes exists');
select has_column('public', 'exams', 'location', 'exams.location exists');
select has_column('public', 'exams', 'format', 'exams.format exists');
select has_column('public', 'exams', 'point_table', 'exams.point_table exists');
select has_column('public', 'courses', 'archived_at', 'courses.archived_at exists');
select has_column('public', 'topics', 'loop_preserved_steps', 'topics.loop_preserved_steps exists');
select has_column('public', 'topics', 'loop_skipped_steps', 'topics.loop_skipped_steps exists');
select has_column('public', 'topics', 'review_suppressed_until', 'topics.review_suppressed_until exists');
select has_column('public', 'topics', 'is_general', 'topics.is_general exists');
select has_column('public', 'topics', 'chapter', 'topics.chapter exists');
select has_column('public', 'topics', 'not_covered', 'topics.not_covered exists');
select has_table('public', 'undo_batches', 'undo_batches table exists');

-- Seed two isolated students A and B
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-1b00-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz1b-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-1b00-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz1b-b@tekrar.test', 'x', now(), now(), now());

-- Accounts from before the choice of study style: the loop with a Feynman page.
update public.profiles set study_style = 'feynman'
 where id in ('aaaaaaaa-1b00-4000-8000-000000000001', 'bbbbbbbb-1b00-4000-8000-000000000002');

insert into public.courses (id, user_id, name, code) values
  ('c1000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001', 'Thermodynamics', 'ME 202'),
  ('c1000000-1b00-4000-8000-000000000002', 'aaaaaaaa-1b00-4000-8000-000000000001', 'English II', 'ENG 102');

insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle) values
  ('a1000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001', 'c1000000-1b00-4000-8000-000000000001', 'Carnot Cycle', 4, 0, true),
  ('a1000000-1b00-4000-8000-000000000002', 'aaaaaaaa-1b00-4000-8000-000000000001', 'c1000000-1b00-4000-8000-000000000001', 'Carnot Cycle Duplicate', 4, 1, true),
  ('a1000000-1b00-4000-8000-000000000003', 'aaaaaaaa-1b00-4000-8000-000000000001', 'c1000000-1b00-4000-8000-000000000001', 'Midterm Exam Placeholder', 8, 0, true),
  ('a1000000-1b00-4000-8000-000000000004', 'aaaaaaaa-1b00-4000-8000-000000000001', 'c1000000-1b00-4000-8000-000000000002', 'Essay Writing', 1, 0, true);

-- ---------------------------------------------------------------------------
-- 2. Exams: lab_exam enum, metadata columns, CHECKs, checkin edits & undo (1.2)
-- ---------------------------------------------------------------------------
-- [13]
select lives_ok(
  $$ insert into public.exams
       (id, user_id, course_id, kind, title, exam_date, duration_minutes, location, format, point_table)
     values
       ('e1000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
        'c1000000-1b00-4000-8000-000000000001', 'lab_exam', 'Thermo Lab Exam', '2026-11-29',
        90, 'AB.3', '{"openBook":true,"calculator":true}'::jsonb,
        '[{"label":"Q1","points":40},{"label":"Q2","points":60}]'::jsonb) $$,
  'lab_exam enum value and new exam metadata columns insert cleanly'
);

-- [14]
select throws_ok(
  $$ insert into public.exams (user_id, course_id, kind, title, exam_date, duration_minutes)
     values ('aaaaaaaa-1b00-4000-8000-000000000001', 'c1000000-1b00-4000-8000-000000000001',
             'quiz', 'Bad Duration', '2026-12-01', 0) $$,
  '23514', NULL, 'duration_minutes = 0 violates CHECK constraint'
);

insert into public.exam_topics (exam_id, topic_id, user_id) values
  ('e1000000-1b00-4000-8000-000000000001', 'a1000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001');

insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, origin_exam_id) values
  ('71000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000001', 'mock_exam', 'Lab Prep Set', '2026-11-27',
   'exam_cram', 'e1000000-1b00-4000-8000-000000000001');

-- Update exam via apply_checkin_edits and verify revert_daily_checkin restores all new columns
insert into public.daily_logs (id, user_id, log_date, raw_text, status) values
  ('d1000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001', '2026-11-20', '/asistan: sınav güncelle', 'succeeded');

select public.apply_checkin_edits(
  'aaaaaaaa-1b00-4000-8000-000000000001',
  'd1000000-1b00-4000-8000-000000000001',
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  '[{"action":"update","exam_id":"e1000000-1b00-4000-8000-000000000001","exam_date":"2026-11-28","location":"M.101","duration_minutes":120,"format":{"openBook":false}}]'::jsonb,
  '[]'::jsonb
);

-- [15]
select is(
  (select exam_date::text || '|' || location || '|' || duration_minutes::text || '|' || (format ->> 'openBook')
     from public.exams where id = 'e1000000-1b00-4000-8000-000000000001'),
  '2026-11-28|M.101|120|false',
  'apply_checkin_edits updates exam date, location, duration and format'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';
select public.revert_daily_checkin('d1000000-1b00-4000-8000-000000000001');

-- [16]
select is(
  (select exam_date::text || '|' || location || '|' || duration_minutes::text || '|' || (format ->> 'openBook')
     from public.exams where id = 'e1000000-1b00-4000-8000-000000000001'),
  '2026-11-29|AB.3|90|true',
  'revert_daily_checkin restores original exam date, location, duration and format'
);

-- Delete exam via apply_checkin_edits: task survives with origin_exam_id = NULL, undo restores exam + exam_topics + origin_exam_id
reset role;
insert into public.daily_logs (id, user_id, log_date, raw_text, status) values
  ('d1000000-1b00-4000-8000-000000000002', 'aaaaaaaa-1b00-4000-8000-000000000001', '2026-11-20', '/asistan: sınav sil', 'succeeded');

select public.apply_checkin_edits(
  'aaaaaaaa-1b00-4000-8000-000000000001',
  'd1000000-1b00-4000-8000-000000000002',
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  '[{"action":"delete","exam_id":"e1000000-1b00-4000-8000-000000000001"}]'::jsonb,
  '[]'::jsonb
);

-- [17]
select is(
  (select count(*)::int from public.exams where id = 'e1000000-1b00-4000-8000-000000000001') * 10
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000001' and origin_exam_id is null),
  1,
  'deleting an exam removes exam row and unlinks tasks.origin_exam_id without deleting the task'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';
select public.revert_daily_checkin('d1000000-1b00-4000-8000-000000000002');

-- [18]
select is(
  (select count(*)::int from public.exams where id = 'e1000000-1b00-4000-8000-000000000001' and location = 'AB.3')
    + (select count(*)::int from public.exam_topics where exam_id = 'e1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000001' and origin_exam_id = 'e1000000-1b00-4000-8000-000000000001'),
  3,
  'revert_daily_checkin restores deleted exam, its exam_topics and tasks.origin_exam_id'
);

-- ---------------------------------------------------------------------------
-- 3. course_general_topic (KARARLAR #1)
-- ---------------------------------------------------------------------------
-- Still authenticated as student A
-- [19] The call and the read are separate statements: a row a function
-- inserts is not visible to the statement that called it.
select public.course_general_topic('c1000000-1b00-4000-8000-000000000001') as general_topic_id \gset
select is(
  (select is_general from public.topics where id = :'general_topic_id'),
  true,
  'course_general_topic lazily creates a hidden is_general=true topic'
);

-- [20]
select is(
  public.course_general_topic('c1000000-1b00-4000-8000-000000000001'),
  public.course_general_topic('c1000000-1b00-4000-8000-000000000001'),
  'course_general_topic is idempotent and returns the same uuid'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-1b00-4000-8000-000000000002","role":"authenticated"}';
-- [21]
select throws_ok(
  $$ select public.course_general_topic('c1000000-1b00-4000-8000-000000000001') $$,
  'P0002', NULL, 'student B cannot create or read general topic for student A''s course'
);

-- ---------------------------------------------------------------------------
-- 4. merge_topics + revert_undo_batch (2.10)
-- ---------------------------------------------------------------------------
reset role;
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source) values
  ('71000000-1b00-4000-8000-000000000002', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000002', 'quiz', 'Dup Topic Task', '2026-11-25', 'manual');
insert into public.notes (id, user_id, topic_id, title, body) values
  ('81000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000002', 'Carnot Note', 'Body text');
insert into public.cards (id, user_id, course_id, topic_id, front, back) values
  ('82000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'c1000000-1b00-4000-8000-000000000001', 'a1000000-1b00-4000-8000-000000000002', 'Carnot efficiency?', '1 - Tc/Th');
insert into public.topic_mistakes (id, user_id, topic_id, body) values
  ('83000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000002', 'Used Celsius instead of Kelvin');
insert into public.attachments (id, user_id, course_id, topic_id, kind, title, url) values
  ('84000000-1b00-4000-8000-000000000001', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'c1000000-1b00-4000-8000-000000000001', 'a1000000-1b00-4000-8000-000000000002', 'link', 'Thermo Ref', 'https://example.com/carnot');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';

select set_config(
  'app.merge_batch_id',
  public.merge_topics(
    array['a1000000-1b00-4000-8000-000000000002'::uuid],
    'a1000000-1b00-4000-8000-000000000001'::uuid,
    'claude_chat',
    'Merge Carnot duplicates'
  ) ->> 'batch_id',
  true
);

-- [22]
select is(
  (select count(*)::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000002') * 100
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000002' and topic_id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.notes where id = '81000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.cards where id = '82000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.topic_mistakes where id = '83000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.attachments where id = '84000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000001'),
  5,
  'merge_topics moves tasks, notes, cards, mistakes and attachments to target and deletes source topic'
);

select public.revert_undo_batch(current_setting('app.merge_batch_id')::uuid);

-- [23]
select is(
  (select count(*)::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000002')
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000002' and topic_id = 'a1000000-1b00-4000-8000-000000000002')
    + (select count(*)::int from public.notes where id = '81000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000002')
    + (select count(*)::int from public.cards where id = '82000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000002')
    + (select count(*)::int from public.topic_mistakes where id = '83000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000002')
    + (select count(*)::int from public.attachments where id = '84000000-1b00-4000-8000-000000000001' and topic_id = 'a1000000-1b00-4000-8000-000000000002'),
  6,
  'revert_undo_batch restores source topic and returns every merged row to it'
);

-- [24]
select throws_ok(
  $$ select public.revert_undo_batch(current_setting('app.merge_batch_id')::uuid) $$,
  NULL, NULL, 'reverting the same undo_batch twice is refused'
);

-- ---------------------------------------------------------------------------
-- 5. apply_topic_course_batch (delete topic + mark_not_covered + archive course)
-- ---------------------------------------------------------------------------
reset role;
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source) values
  ('71000000-1b00-4000-8000-000000000003', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000003', 'quiz', 'Placeholder Task', '2026-11-26', 'manual');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';

select set_config(
  'app.topic_batch_id',
  public.apply_topic_course_batch(
    'manage_topics',
    'Mark not covered and delete placeholder',
    'claude_chat',
    jsonb_build_object(
      'mark_not_covered', jsonb_build_array(jsonb_build_object('topic_id', 'a1000000-1b00-4000-8000-000000000001', 'not_covered', true)),
      'delete', jsonb_build_array('a1000000-1b00-4000-8000-000000000003')
    )
  ) ->> 'batch_id',
  true
);

-- [25]
select is(
  (select not_covered::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000003') * 10
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000003') * 100,
  1,
  'apply_topic_course_batch marks not_covered and deletes placeholder topic with its task'
);

select public.revert_undo_batch(current_setting('app.topic_batch_id')::uuid);

-- [26]
select is(
  (select (not not_covered)::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000001')
    + (select count(*)::int from public.topics where id = 'a1000000-1b00-4000-8000-000000000003')
    + (select count(*)::int from public.tasks where id = '71000000-1b00-4000-8000-000000000003'),
  3,
  'revert_undo_batch restores deleted placeholder topic, its task, and resets not_covered'
);

-- Prepare Essay Writing topic (ENG 102) as loop-finished & due for review
reset role;
update public.topics
   set loop_preserved_steps = array['concept_note','feynman','quiz'],
       next_review_on = '2026-12-01'
 where id = 'a1000000-1b00-4000-8000-000000000004';

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';

select set_config(
  'app.course_batch_id',
  public.apply_topic_course_batch(
    'manage_courses',
    'Archive ENG 102',
    'claude_chat',
    jsonb_build_object('archive', jsonb_build_array('c1000000-1b00-4000-8000-000000000002'))
  ) ->> 'batch_id',
  true
);

-- [27]
select is(
  (select archived_at is not null from public.courses where id = 'c1000000-1b00-4000-8000-000000000002'),
  true,
  'apply_topic_course_batch archives course'
);

-- [28]
reset role;
select is(
  (public.create_due_review_tasks('aaaaaaaa-1b00-4000-8000-000000000001', '2026-12-04', 5, 180) ->> 'tasks')::int,
  0,
  'create_due_review_tasks skips topics of archived courses'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';
select public.revert_undo_batch(current_setting('app.course_batch_id')::uuid);

-- [29]
select is(
  (select archived_at is null from public.courses where id = 'c1000000-1b00-4000-8000-000000000002'),
  true,
  'revert_undo_batch restores archived course'
);

-- ---------------------------------------------------------------------------
-- 6. not_covered, review_suppressed_until, and keep_loop + undo (2.6, 2.10)
-- ---------------------------------------------------------------------------
reset role;
update public.topics set not_covered = true where id = 'a1000000-1b00-4000-8000-000000000004';

-- [30]
select is(
  (public.create_due_review_tasks('aaaaaaaa-1b00-4000-8000-000000000001', '2026-12-04', 5, 180) ->> 'tasks')::int,
  0,
  'create_due_review_tasks skips not_covered topics'
);

update public.topics
   set not_covered = false,
       review_suppressed_until = '2026-12-10'
 where id = 'a1000000-1b00-4000-8000-000000000004';

-- [31]
select is(
  (public.create_due_review_tasks('aaaaaaaa-1b00-4000-8000-000000000001', '2026-12-04', 5, 180) ->> 'tasks')::int * 10
    + (public.create_due_review_tasks('aaaaaaaa-1b00-4000-8000-000000000001', '2026-12-10', 5, 180) ->> 'tasks')::int,
  1,
  'review_suppressed_until blocks due review before date and allows it on/after date'
);

-- Test keep_loop = true + suppress_until via apply_daily_checkin and undo via revert_daily_checkin
-- Give Carnot Cycle a completed concept_note and quiz, and a pending feynman task to remove with keep_loop=true
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at) values
  ('71000000-1b00-4000-8000-000000000010', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000001', 'concept_note', 'Carnot Concept', '2026-11-20', 'manual', 'completed', now()),
  ('71000000-1b00-4000-8000-000000000011', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000001', 'quiz', 'Carnot Quiz', '2026-11-21', 'manual', 'completed', now());
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status) values
  ('71000000-1b00-4000-8000-000000000012', 'aaaaaaaa-1b00-4000-8000-000000000001',
   'a1000000-1b00-4000-8000-000000000001', 'feynman', 'Carnot Feynman', '2026-12-04', 'manual', 'pending');
insert into public.daily_logs (id, user_id, log_date, raw_text, status) values
  ('d1000000-1b00-4000-8000-000000000003', 'aaaaaaaa-1b00-4000-8000-000000000001', '2026-12-04', '/asistan: feynman atla', 'processing');

select public.apply_daily_checkin(
  'aaaaaaaa-1b00-4000-8000-000000000001',
  'd1000000-1b00-4000-8000-000000000003',
  'test-model',
  'Feynman skipped with keep_loop',
  '[]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  '[{"task_id":"71000000-1b00-4000-8000-000000000012","reason":"skip","keep_loop":true,"suppress_until":"2026-12-15"}]'::jsonb
);

-- [32]
select is(
  (select public.topic_loop_finished('aaaaaaaa-1b00-4000-8000-000000000001', 'a1000000-1b00-4000-8000-000000000001')::text
          || '|' || coalesce(review_suppressed_until::text, '')
          || '|' || ('feynman' = any(loop_skipped_steps))::text
     from public.topics where id = 'a1000000-1b00-4000-8000-000000000001'),
  'false|2026-12-15|true',
  'keep_loop=true marks the undone feynman skipped (not done: loop not finished) and sets review_suppressed_until'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-1b00-4000-8000-000000000001","role":"authenticated"}';
select public.revert_daily_checkin('d1000000-1b00-4000-8000-000000000003');

-- [33]
select is(
  (select coalesce(review_suppressed_until::text, 'none')
          || '|' || cardinality(loop_skipped_steps)::text
          || '|' || cardinality(loop_preserved_steps)::text
     from public.topics where id = 'a1000000-1b00-4000-8000-000000000001'),
  'none|0|0',
  'revert_daily_checkin restores loop_preserved_steps, loop_skipped_steps and review_suppressed_until'
);

-- ---------------------------------------------------------------------------
-- 7. RLS on undo_batches
-- ---------------------------------------------------------------------------
-- Still authenticated as student A
-- [34]
select ok(
  (select count(*)::int from public.undo_batches) >= 3,
  'student A can read their own undo_batches'
);

-- [35]
select throws_ok(
  $$ insert into public.undo_batches (user_id, actor, kind, label, before_state, after_summary)
     values ('aaaaaaaa-1b00-4000-8000-000000000001', 'student', 'manage_topics', 'forge', '{}'::jsonb, '{}'::jsonb) $$,
  '42501', NULL, 'authenticated student cannot insert directly into undo_batches'
);

-- Switch to student B
set local request.jwt.claims = '{"sub":"bbbbbbbb-1b00-4000-8000-000000000002","role":"authenticated"}';

-- [36]
select is(
  (select count(*)::int from public.undo_batches),
  0,
  'student B sees zero of student A''s undo_batches'
);

-- [37]
select throws_ok(
  $$ select public.revert_undo_batch(current_setting('app.course_batch_id')::uuid) $$,
  'P0002', NULL, 'student B cannot revert student A''s undo_batch'
);

select * from finish();
rollback;
