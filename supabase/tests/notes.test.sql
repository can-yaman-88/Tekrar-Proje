-- Notes (an answer kept, the student's own) and a quiz's notes per question.
-- Run with: npx supabase test db
--
-- Proves that a note sits where a file would (its task's topic, its topic's
-- course), that it says where it came from and cannot rewrite that, that it
-- outlives its topic and its source answer, that a topic changing course
-- takes it along, and that it is the student's alone. A quiz note belongs to
-- a question the quiz really has, edits in place (upsert), keeps its question,
-- goes with its answer and is the student's alone.
begin;
select plan(25);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'notes-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'notes-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c9f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Termodinamik'),
  ('c9f10000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Akışkanlar'),
  ('c9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'B dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'c9f10000-0000-4000-8000-00000000000a', 'Carnot çevrimi', 1, 0),
  ('d9f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'c9f10000-0000-4000-8000-00000000000a', 'Entropi', 2, 0);

insert into public.tasks (id, user_id, topic_id, type, title, due_date) values
  ('e9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'd9f10000-0000-4000-8000-000000000001', 'problem_set', 'Carnot problemleri', '2030-01-09');

insert into public.assistant_threads (id, user_id, title) values
  ('70f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Carnot'),
  ('70f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'B sohbeti');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('71f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   '70f10000-0000-4000-8000-000000000001', null, 'user', 'Carnot verimi nedir?'),
  ('71f10000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000000f2',
   '70f10000-0000-4000-8000-0000000000bb', null, 'user', 'B sorusu');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, canvas_artifact) values
  ('71f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   '70f10000-0000-4000-8000-000000000001', '71f10000-0000-4000-8000-000000000001', 'assistant',
   'Verim $1 - T_C/T_H$.',
   '{"kind": "quiz", "id": "72f10000-0000-4000-8000-000000000001", "mode": "quiz", "title": "Carnot", "taskId": null,
     "parts": [], "sequence": [], "result": null,
     "questions": [
       {"id": "q1", "topicId": "d9f10000-0000-4000-8000-000000000001", "letter": null, "prompt": "Verim?",
        "choices": ["1", "1 - Tc/Th"], "answerIndex": 1, "answer": "1 - Tc/Th", "explanation": "Kelvin."},
       {"id": "q2", "topicId": "d9f10000-0000-4000-8000-000000000001", "letter": null, "prompt": "Neden Kelvin?",
        "choices": [], "answerIndex": null, "answer": "Oran", "explanation": "Mutlak sıcaklık."}
     ]}'),
  ('71f10000-0000-4000-8000-0000000000b2', 'bbbbbbbb-0000-4000-8000-0000000000f2',
   '70f10000-0000-4000-8000-0000000000bb', '71f10000-0000-4000-8000-0000000000b1', 'assistant', 'B cevabı', null);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 1. Where a note sits
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body, task_id, topic_id, origin, source_message_id) values
  ('a9f20000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', '  Carnot   verimi ',
   'Verim $1 - T_C/T_H$', 'e9f10000-0000-4000-8000-000000000001', 'd9f10000-0000-4000-8000-000000000002',
   'assistant', '71f10000-0000-4000-8000-000000000002');
select is(
  (select (topic_id, course_id)::text from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  '(d9f10000-0000-4000-8000-000000000001,c9f10000-0000-4000-8000-00000000000a)',
  'a task''s note sits on the task''s topic and carries its course'
);
select is(
  (select title from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  'Carnot verimi',
  'the title is tidied'
);

insert into public.notes (id, user_id, title, origin, source_message_id) values
  ('a9f20000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Kendi notum',
   'own', '71f10000-0000-4000-8000-000000000002');
select is(
  (select (source_message_id is null and course_id is null and body = '')::text from public.notes
    where id = 'a9f20000-0000-4000-8000-000000000002'),
  'true',
  'the student''s own note has no source and, placed nowhere, is a general one'
);

select throws_ok(
  $$insert into public.notes (user_id, title, origin) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', 'Kaynaksız', 'assistant')$$,
  '23514', null,
  'a kept answer names the answer it came from'
);
select throws_ok(
  $$insert into public.notes (user_id, title, origin, source_message_id) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', 'Başkasının', 'assistant', '71f10000-0000-4000-8000-0000000000b2')$$,
  '23503', null,
  'another student''s answer cannot be kept'
);
select throws_ok(
  $$update public.notes set origin = 'own' where id = 'a9f20000-0000-4000-8000-000000000001'$$,
  '42501', null,
  'where a note came from is not the student''s to rewrite'
);
select throws_ok(
  $$update public.notes set title = '   ' where id = 'a9f20000-0000-4000-8000-000000000002'$$,
  '23514', null,
  'a note keeps a title'
);

-- Edited text keeps the task; moved by hand to another topic, the note lets go of it.
update public.notes set body = 'Verim $\eta = 1 - T_C/T_H$' where id = 'a9f20000-0000-4000-8000-000000000001';
select is(
  (select task_id from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  'e9f10000-0000-4000-8000-000000000001'::uuid,
  'an edited note stays on its task'
);
update public.notes set topic_id = 'd9f10000-0000-4000-8000-000000000002' where id = 'a9f20000-0000-4000-8000-000000000001';
select is(
  (select (topic_id, task_id)::text from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  '(d9f10000-0000-4000-8000-000000000002,)',
  'a note moved off its task''s topic lets go of the task'
);

-- ---------------------------------------------------------------------------
-- 2. Notes outlive their place and their source
-- ---------------------------------------------------------------------------
reset role;
update public.topics set course_id = 'c9f10000-0000-4000-8000-00000000000b' where id = 'd9f10000-0000-4000-8000-000000000002';
select is(
  (select course_id from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  'c9f10000-0000-4000-8000-00000000000b'::uuid,
  'a topic that changes course takes its notes along'
);
delete from public.topics where id = 'd9f10000-0000-4000-8000-000000000002';
select is(
  (select (topic_id is null and course_id = 'c9f10000-0000-4000-8000-00000000000b')::text from public.notes
    where id = 'a9f20000-0000-4000-8000-000000000001'),
  'true',
  'a deleted topic leaves its note in the course'
);
delete from public.courses where id = 'c9f10000-0000-4000-8000-00000000000b';
select is(
  (select course_id from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  null,
  'a deleted course leaves its note in "Genel"'
);

-- ---------------------------------------------------------------------------
-- 3. A quiz's notes
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000002',
   '72f10000-0000-4000-8000-000000000001', 'q1', '  Kelvin mi Celsius mu karıştırdım  ');
select is(
  (select body from public.quiz_notes where question_id = 'q1'),
  'Kelvin mi Celsius mu karıştırdım',
  'a note on a question of the quiz is kept, tidied'
);
select throws_ok(
  $$insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000002',
     '72f10000-0000-4000-8000-000000000001', 'q9', 'Olmayan soru')$$,
  '23503', null,
  'a question the quiz does not have takes no note'
);
select throws_ok(
  $$insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000002',
     '72f10000-0000-4000-8000-0000000000ff', 'q1', 'Başka sınav')$$,
  '23503', null,
  'the answer must hold that very quiz'
);
select throws_ok(
  $$insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000001',
     '72f10000-0000-4000-8000-000000000001', 'q1', 'Soru mesajı')$$,
  '23503', null,
  'a message without the quiz takes no note'
);
select throws_ok(
  $$insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000002',
     '72f10000-0000-4000-8000-000000000001', 'q2', '   ')$$,
  '23514', null,
  'a blank note is not kept'
);

-- An upsert of the same question edits the note in place, as the web app writes it.
insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '71f10000-0000-4000-8000-000000000002',
   '72f10000-0000-4000-8000-000000000001', 'q1', 'Mutlak sıcaklık gerektiğini bilmiyordum')
on conflict (user_id, quiz_id, question_id) do update
  set user_id = excluded.user_id, message_id = excluded.message_id, quiz_id = excluded.quiz_id,
      question_id = excluded.question_id, body = excluded.body;
select is(
  (select string_agg(body, ' | ') from public.quiz_notes where quiz_id = '72f10000-0000-4000-8000-000000000001'),
  'Mutlak sıcaklık gerektiğini bilmiyordum',
  'writing the same question''s note again edits it'
);
select throws_ok(
  $$update public.quiz_notes set question_id = 'q2' where question_id = 'q1'$$,
  '23514', null,
  'a note keeps its question'
);

-- ---------------------------------------------------------------------------
-- 4. Another student sees none of it
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000f2","role":"authenticated"}';
select is((select count(*)::int from public.notes), 0, 'another student sees no notes');
select is((select count(*)::int from public.quiz_notes), 0, 'nor quiz notes');
update public.notes set title = 'Benim' where id = 'a9f20000-0000-4000-8000-000000000002';
select throws_ok(
  $$insert into public.quiz_notes (user_id, message_id, quiz_id, question_id, body) values
    ('bbbbbbbb-0000-4000-8000-0000000000f2', '71f10000-0000-4000-8000-000000000002',
     '72f10000-0000-4000-8000-000000000001', 'q2', 'Başkasının sınavı')$$,
  '23503', null,
  'nor writes on another student''s quiz'
);

-- ---------------------------------------------------------------------------
-- 5. The answer goes: its quiz notes go with it, a kept note stays
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select title from public.notes where id = 'a9f20000-0000-4000-8000-000000000002'),
  'Kendi notum',
  'and cannot rename one'
);
delete from public.assistant_messages where id = '71f10000-0000-4000-8000-000000000002';
select is(
  (select count(*)::int from public.quiz_notes where message_id = '71f10000-0000-4000-8000-000000000002'),
  0,
  'deleting the answer deletes its quiz notes'
);
select is(
  (select (source_message_id is null)::text from public.notes where id = 'a9f20000-0000-4000-8000-000000000001'),
  'true',
  'a note kept from the answer stays, without its source'
);

select * from finish();
rollback;
