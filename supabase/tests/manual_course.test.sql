-- Elle ders kurma: a course from start to finish without a syllabus.
-- Run with: npx supabase test db
--
-- The rows the site writes from "Ders ekle", "Konu ekle", "Sınav ekle" and
-- "Görev ekle", as the student: allowed for their own course, refused for
-- someone else's, and the topics taken back in one step.
begin;
select plan(17);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000040a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'elle-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000040b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'elle-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('cccccccc-0000-4000-8000-0000000040b2', 'bbbbbbbb-0000-4000-8000-0000000040b2', 'Başkasının dersi');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000040a1","role":"authenticated"}';

select lives_ok(
  $$ insert into public.courses (id, user_id, name, code, color_hex)
     values ('cccccccc-0000-4000-8000-0000000040a1', 'aaaaaaaa-0000-4000-8000-0000000040a1', 'Statik', 'ME 201', '#0F8B8D') $$,
  'a course needs only a name'
);
select throws_ok(
  $$ insert into public.courses (user_id, name) values ('aaaaaaaa-0000-4000-8000-0000000040a1', 'STATIK') $$,
  '23505', NULL, 'the same course is not added twice'
);
select throws_ok(
  $$ insert into public.courses (user_id, name) values ('bbbbbbbb-0000-4000-8000-0000000040b2', 'Sahte') $$,
  '42501', NULL, 'nor to someone else''s account'
);

create temp table batch as
select public.apply_topic_course_batch('manage_topics', '3 konu eklendi', 'student', jsonb_build_object('create', jsonb_build_array(
  jsonb_build_object('course_id', 'cccccccc-0000-4000-8000-0000000040a1', 'title', 'Vektörler', 'week_number', 1),
  jsonb_build_object('course_id', 'cccccccc-0000-4000-8000-0000000040a1', 'title', 'Birimler', 'week_number', 1),
  jsonb_build_object('course_id', 'cccccccc-0000-4000-8000-0000000040a1', 'title', 'Denge', 'week_number', null)
))) as result;

select is((select jsonb_array_length(result -> 'created_ids') from batch), 3, 'a pasted list becomes topics');
select results_eq(
  $$ select title, week_number::int, "position"::int from public.topics
      where course_id = 'cccccccc-0000-4000-8000-0000000040a1' order by week_number nulls last, "position" $$,
  $$ values ('Vektörler', 1, 0), ('Birimler', 1, 1), ('Denge', null::int, 0) $$,
  'in the order they were written, one after another in their week'
);
select ok(
  (select bool_and(in_study_cycle and not not_covered) from public.topics where course_id = 'cccccccc-0000-4000-8000-0000000040a1'),
  'and the planner works with them'
);
select throws_ok(
  $$ select public.apply_topic_course_batch('manage_topics', 'x', 'student',
       '{"create":[{"course_id":"cccccccc-0000-4000-8000-0000000040b2","title":"Sızma"}]}'::jsonb) $$,
  'P0002', NULL, 'no topic goes into someone else''s course'
);

select lives_ok(
  $$ insert into public.exams (user_id, course_id, title, exam_date, kind)
     values ('aaaaaaaa-0000-4000-8000-0000000040a1', 'cccccccc-0000-4000-8000-0000000040a1', 'Vize 1', current_date + 14, 'midterm') $$,
  'an exam is added'
);
select lives_ok(
  $$ insert into public.tasks (user_id, topic_id, title, type, source, due_date, estimated_minutes, status)
     values ('aaaaaaaa-0000-4000-8000-0000000040a1', public.course_general_topic('cccccccc-0000-4000-8000-0000000040a1'),
             'Statik ödev 1', 'problem_set', 'homework', current_date + 7, 60, 'pending') $$,
  'and homework that belongs to no topic'
);
select throws_ok(
  $$ select public.course_general_topic('cccccccc-0000-4000-8000-0000000040b2') $$,
  'P0002', NULL, 'not on someone else''s course'
);

-- "Konusuz planla"
select is(
  (select general_study from public.courses where id = 'cccccccc-0000-4000-8000-0000000040a1'),
  false, 'a course is planned by its topics until the student says otherwise'
);
select lives_ok(
  $$ select public.set_course_general_study('cccccccc-0000-4000-8000-0000000040a1', true) $$,
  'the student has it planned without topics'
);
select is(
  (select general_study from public.courses where id = 'cccccccc-0000-4000-8000-0000000040a1'),
  true, 'and it is kept'
);
select throws_ok(
  $$ select public.set_course_general_study('cccccccc-0000-4000-8000-0000000040b2', true) $$,
  'P0002', NULL, 'not for someone else''s course'
);

select public.revert_undo_batch(((select result ->> 'batch_id' from batch))::uuid);
select is(
  (select count(*)::int from public.topics where course_id = 'cccccccc-0000-4000-8000-0000000040a1' and not is_general),
  0, 'the list is taken back in one step'
);
select is(
  (select count(*)::int from public.tasks where user_id = 'aaaaaaaa-0000-4000-8000-0000000040a1'),
  1, 'the homework stays'
);

reset role;
select is(
  (select count(*)::int from public.topics where course_id = 'cccccccc-0000-4000-8000-0000000040b2'),
  0, 'nothing reached the other student'
);

select * from finish();
rollback;
