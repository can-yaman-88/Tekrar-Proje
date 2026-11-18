-- A conversation opened from a task ("Asistanla çalış").
-- Run with: npx supabase test db
--
-- Proves that a thread can carry one of its owner's tasks but not another
-- student's, that the student can let go of the link (and only touch their
-- own threads), and that deleting the task keeps the conversation.
begin;
select plan(7);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'thread-task-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'thread-task-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c9f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Termodinamik'),
  ('c9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2', 'B dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'c9f10000-0000-4000-8000-00000000000a', 'Carnot çevrimi', 1, 0),
  ('d9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2',
   'c9f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0);

insert into public.tasks (id, user_id, topic_id, type, title, due_date) values
  ('e9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'd9f10000-0000-4000-8000-000000000001', 'problem_set', 'Carnot problemleri', '2030-01-09'),
  ('e9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2',
   'd9f10000-0000-4000-8000-0000000000bb', 'problem_set', 'B görevi', '2030-01-09');

-- The server opens threads (service role); one from the task's page carries it.
insert into public.assistant_threads (id, user_id, title, task_id) values
  ('79f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Carnot', 'e9f10000-0000-4000-8000-000000000001'),
  ('79f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2', 'B sohbeti', 'e9f10000-0000-4000-8000-0000000000bb');

select is(
  (select task_id from public.assistant_threads where id = '79f10000-0000-4000-8000-000000000001'),
  'e9f10000-0000-4000-8000-000000000001'::uuid,
  'a thread keeps the task it was opened from'
);

select throws_ok(
  $$insert into public.assistant_threads (user_id, title, task_id) values
    ('aaaaaaaa-0000-4000-8000-0000000000c1', 'Başkasının', 'e9f10000-0000-4000-8000-0000000000bb')$$,
  '23503',
  null,
  'a thread cannot carry another student''s task'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000c1","role":"authenticated"}';

select is(
  (select count(*)::int from public.assistant_threads where task_id = 'e9f10000-0000-4000-8000-000000000001'),
  1,
  'the task''s page finds its conversation'
);

-- The student lets go of the link from the task's page.
update public.assistant_threads set task_id = null where id = '79f10000-0000-4000-8000-000000000001';
select is(
  (select task_id from public.assistant_threads where id = '79f10000-0000-4000-8000-000000000001'),
  null,
  'the student can take a conversation off the task'
);

select throws_ok(
  $$update public.assistant_threads set task_id = 'e9f10000-0000-4000-8000-0000000000bb'
     where id = '79f10000-0000-4000-8000-000000000001'$$,
  '23503',
  null,
  'the student cannot pin a conversation onto another student''s task'
);

update public.assistant_threads set task_id = null where id = '79f10000-0000-4000-8000-0000000000bb';

reset role;

select is(
  (select task_id from public.assistant_threads where id = '79f10000-0000-4000-8000-0000000000bb'),
  'e9f10000-0000-4000-8000-0000000000bb'::uuid,
  'another student''s conversation is not touched'
);

-- A deleted task lets go of its conversations; they stay.
update public.assistant_threads set task_id = 'e9f10000-0000-4000-8000-000000000001'
 where id = '79f10000-0000-4000-8000-000000000001';
delete from public.tasks where id = 'e9f10000-0000-4000-8000-000000000001';
select is(
  (select task_id from public.assistant_threads where id = '79f10000-0000-4000-8000-000000000001'),
  null,
  'deleting the task keeps the conversation, without the link'
);

select * from finish();
rollback;
