-- Teslimleri izlenceden okuma: what was found is written once, by its owner.
-- Run with: npx supabase test db
begin;
select plan(14);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000041a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'izlence-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000041b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'izlence-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('cccccccc-0000-4000-8000-0000000041a1', 'aaaaaaaa-0000-4000-8000-0000000041a1', 'Statik'),
  ('cccccccc-0000-4000-8000-0000000041b2', 'bbbbbbbb-0000-4000-8000-0000000041b2', 'Başkasının dersi');
insert into public.topics (user_id, course_id, title, week_number, "position") values
  ('aaaaaaaa-0000-4000-8000-0000000041a1', 'cccccccc-0000-4000-8000-0000000041a1', 'Vektörler', 1, 0),
  ('aaaaaaaa-0000-4000-8000-0000000041a1', 'cccccccc-0000-4000-8000-0000000041a1', 'Denge', 2, 0),
  ('aaaaaaaa-0000-4000-8000-0000000041a1', 'cccccccc-0000-4000-8000-0000000041a1', 'Kafesler', 3, 0);
insert into public.syllabus_uploads (id, user_id, storage_path, original_filename, status, course_id, findings) values
  ('dddddddd-0000-4000-8000-0000000041a1', 'aaaaaaaa-0000-4000-8000-0000000041a1',
   'aaaaaaaa-0000-4000-8000-0000000041a1/a.pdf', 'a.pdf', 'succeeded', 'cccccccc-0000-4000-8000-0000000041a1', '{"exams":[],"deadlines":[]}'),
  ('dddddddd-0000-4000-8000-0000000041a2', 'aaaaaaaa-0000-4000-8000-0000000041a1',
   'aaaaaaaa-0000-4000-8000-0000000041a1/c.pdf', 'c.pdf', 'succeeded', 'cccccccc-0000-4000-8000-0000000041a1', '{"exams":[],"deadlines":[]}'),
  ('dddddddd-0000-4000-8000-0000000041b2', 'bbbbbbbb-0000-4000-8000-0000000041b2',
   'bbbbbbbb-0000-4000-8000-0000000041b2/b.pdf', 'b.pdf', 'succeeded', 'cccccccc-0000-4000-8000-0000000041b2', '{"exams":[],"deadlines":[]}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000041a1","role":"authenticated"}';

select is(
  public.settle_syllabus_findings(
    'dddddddd-0000-4000-8000-0000000041a1',
    '[{"kind":"midterm","title":"Vize","date":"2027-03-20","weight_percent":30,"topic_weeks":[1,2]}]',
    '[{"title":"Ödev 1","date":"2027-02-20","minutes":90},{"title":"Proje","date":"2027-04-01","minutes":5000}]'),
  '{"exams_added": 1, "deadlines_added": 2}'::jsonb,
  'the approved exam and hand-ins are written'
);
select results_eq(
  $$ select title, exam_date, weight_percent::int from public.exams where course_id = 'cccccccc-0000-4000-8000-0000000041a1' $$,
  $$ values ('Vize', '2027-03-20'::date, 30) $$,
  'the exam as it was corrected'
);
select results_eq(
  $$ select tp.title from public.exam_topics et join public.topics tp on tp.id = et.topic_id order by tp.week_number $$,
  $$ values ('Vektörler'), ('Denge') $$,
  'covering the topics of its weeks'
);
select results_eq(
  $$ select t.title, t.source::text, t.due_date, t.estimated_minutes::int, tp.is_general
       from public.tasks t join public.topics tp on tp.id = t.topic_id order by t.due_date $$,
  $$ values ('Ödev 1', 'homework', '2027-02-20'::date, 90, true), ('Proje', 'homework', '2027-04-01'::date, 600, true) $$,
  'hand-ins become homework of the course, within the longest a task may be'
);
select isnt(
  (select findings_settled_at from public.syllabus_uploads where id = 'dddddddd-0000-4000-8000-0000000041a1'), NULL,
  'and the list is closed'
);
select throws_ok(
  $$ select public.settle_syllabus_findings('dddddddd-0000-4000-8000-0000000041a1', '[]', '[{"title":"Ödev 1","date":"2027-02-20","minutes":90}]') $$,
  '55000', NULL, 'pressed twice, it writes once'
);
select is(
  public.settle_syllabus_findings('dddddddd-0000-4000-8000-0000000041a2',
    '[{"kind":"midterm","title":"VIZE ","date":"2027-03-20"}]', '[{"title":"Ödev 1","date":"2027-02-20","minutes":60}]'),
  '{"exams_added": 0, "deadlines_added": 0}'::jsonb,
  'the same syllabus uploaded again adds nothing twice'
);
select throws_ok(
  $$ select public.settle_syllabus_findings('dddddddd-0000-4000-8000-0000000041b2', '[]', '[]') $$,
  'P0002', NULL, 'someone else''s list cannot be closed'
);
select throws_ok(
  $$ select public.settle_syllabus_findings('dddddddd-0000-4000-8000-0000000041a2', '{}', '[]') $$,
  '22023', NULL, 'only lists are taken'
);
select throws_ok(
  $$ insert into public.syllabus_uploads (user_id, storage_path, original_filename, findings)
     values ('aaaaaaaa-0000-4000-8000-0000000041a1', 'aaaaaaaa-0000-4000-8000-0000000041a1/d.pdf', 'd.pdf', '{"exams":[],"deadlines":[]}') $$,
  '42501', NULL, 'a browser cannot bring its own findings'
);
select lives_ok(
  $$ insert into public.syllabus_uploads (user_id, storage_path, original_filename)
     values ('aaaaaaaa-0000-4000-8000-0000000041a1', 'aaaaaaaa-0000-4000-8000-0000000041a1/e.pdf', 'e.pdf') $$,
  'a plain upload still goes in'
);
select is(
  (select count(*)::int from public.syllabus_uploads where id = 'dddddddd-0000-4000-8000-0000000041b2'), 0,
  'and nobody sees another student''s list'
);

reset role;
select throws_ok(
  $$ update public.syllabus_uploads set findings = '[]' where id = 'dddddddd-0000-4000-8000-0000000041b2' $$,
  '23514', NULL, 'findings are one object'
);
select ok(
  not has_function_privilege('anon', 'public.settle_syllabus_findings(uuid, jsonb, jsonb)', 'execute'),
  'a visitor without an account cannot call it'
);

select * from finish();
rollback;
