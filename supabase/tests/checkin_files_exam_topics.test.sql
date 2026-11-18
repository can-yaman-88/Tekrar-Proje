-- Check-in files kept on tasks and topics; exam topics set by hand.
-- Run with: npx supabase test db
--
-- Proves that a copy of a check-in file lands on the task (or the topic) it
-- belongs to with what storage measured, that a retry adds nothing, that a
-- removed task leaves its file to the topic, that the copy outlives an undo,
-- and that the read-only source row is not listed beside its own copy. And
-- that an exam's topics can be set by its owner, only from its own course.
begin;
select plan(25);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: student A with two courses, a task from a check-in file; student B.
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c0000000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fizik'),
  ('c0000000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-000000000001', 'Kimya');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000a', 'Gauss', 1, 0),
  ('d0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000a', 'Kapasitör', 2, 0),
  ('d0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000b', 'Mol', 1, 0);

insert into public.daily_logs (id, user_id, log_date, raw_text) values
  ('f0000000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', 'ödev ekte'),
  ('f0000000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-06', 'eski rapor');
update public.daily_logs set status = 'succeeded' where id = 'f0000000-0000-4000-8000-00000000000a';

insert into public.daily_log_attachments (id, user_id, daily_log_id, storage_path, original_filename, mime_type, size_bytes)
values
  ('a1000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a',
   'aaaaaaaa-0000-4000-8000-000000000001/odev.pdf', 'odev3.pdf', 'application/pdf', 1000),
  ('a1000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a',
   'aaaaaaaa-0000-4000-8000-000000000001/tahta.jpg', 'tahta.jpg', 'image/jpeg', 500),
  ('a1000000-0000-4000-8000-000000000009', 'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000b',
   'aaaaaaaa-0000-4000-8000-000000000001/baska.pdf', 'baska.pdf', 'application/pdf', 100);

insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, origin_daily_log_id) values
  ('e0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001', 'problem_set', 'Ödev 3', '2030-01-09', 'ai_attachment',
   'f0000000-0000-4000-8000-00000000000a'),
  ('e0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000002', 'problem_set', 'Kapasitör seti', '2030-01-08', 'ai_weekly_plan', null);

-- What the Edge Function uploaded: the copies, measured by storage.
insert into storage.objects (bucket_id, name, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000001.pdf',
   '{"size": 1234, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000002.jpg',
   '{"size": 555, "mimetype": "image/jpeg"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000004.jpg',
   '{"size": 555, "mimetype": "image/jpeg"}');

-- ---------------------------------------------------------------------------
-- 1. Keeping the copies.
-- ---------------------------------------------------------------------------
select is(
  public.file_checkin_attachments(
    'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a',
    '[
      {"id": "b1000000-0000-4000-8000-000000000001", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000001",
       "task_id": "e0000000-0000-4000-8000-000000000001", "topic_id": "d0000000-0000-4000-8000-000000000002",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000001.pdf", "title": "odev3"},
      {"id": "b1000000-0000-4000-8000-000000000002", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000002",
       "task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000002",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000002.jpg", "title": "tahta"},
      {"id": "b1000000-0000-4000-8000-000000000003", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000002",
       "task_id": "e0000000-0000-4000-8000-000000000002", "topic_id": "d0000000-0000-4000-8000-000000000002",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/yuklenmedi.jpg", "title": "tahta"},
      {"id": "b1000000-0000-4000-8000-000000000009", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000009",
       "task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000001",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000001.pdf", "title": "baska"}
    ]'
  ) -> 'filed_ids',
  '["b1000000-0000-4000-8000-000000000001", "b1000000-0000-4000-8000-000000000002"]'::jsonb,
  'the uploaded copies are kept; one that never uploaded and another report''s file are not'
);

select is(
  (select array[task_id::text, topic_id::text, size_bytes::text, mime_type, title, checkin_attachment_id::text]
     from public.attachments where id = 'b1000000-0000-4000-8000-000000000001'),
  array['e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', '1234',
        'application/pdf', 'odev3', 'a1000000-0000-4000-8000-000000000001'],
  'a copy on a task sits on that task''s topic, with what storage measured'
);

select is(
  (select array[coalesce(task_id::text, 'yok'), topic_id::text]
     from public.attachments where id = 'b1000000-0000-4000-8000-000000000002'),
  array['yok', 'd0000000-0000-4000-8000-000000000002'],
  'a copy for a topic is kept on the topic alone'
);

-- A retry of the same filing adds nothing.
select is(
  public.file_checkin_attachments(
    'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a',
    '[{"id": "b1000000-0000-4000-8000-000000000005", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000001",
       "task_id": "e0000000-0000-4000-8000-000000000001", "topic_id": "d0000000-0000-4000-8000-000000000001",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000001.pdf", "title": "odev3"}]'
  ),
  '{"filed_ids": [], "already_ids": ["b1000000-0000-4000-8000-000000000005"]}'::jsonb,
  'a retry finds the copy already there, and says so'
);

-- A task the report removed: the file falls back to the topic.
select is(
  public.file_checkin_attachments(
    'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a',
    '[{"id": "b1000000-0000-4000-8000-000000000004", "checkin_attachment_id": "a1000000-0000-4000-8000-000000000002",
       "task_id": "e0000000-0000-4000-8000-0000000000ff", "topic_id": "d0000000-0000-4000-8000-000000000001",
       "storage_path": "aaaaaaaa-0000-4000-8000-000000000001/b1000000-0000-4000-8000-000000000004.jpg", "title": "tahta"}]'
  ) -> 'filed_ids',
  '["b1000000-0000-4000-8000-000000000004"]'::jsonb,
  'a filing for a task that is gone is still kept'
);
select is(
  (select array[coalesce(task_id::text, 'yok'), topic_id::text]
     from public.attachments where id = 'b1000000-0000-4000-8000-000000000004'),
  array['yok', 'd0000000-0000-4000-8000-000000000001'],
  'on the topic it was meant for'
);

-- Only a processed check-in files anything, and only the server may ask.
select throws_ok(
  $$select public.file_checkin_attachments(
      'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000b', '[]')$$,
  '55000',
  null,
  'a check-in that was never processed files nothing'
);

-- ---------------------------------------------------------------------------
-- 2. What the screens list.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select public.file_checkin_attachments(
      'aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000a', '[]')$$,
  '42501',
  null,
  'a client cannot call the filing function'
);

select is(
  (select array_agg(relation || ':' || title order by relation, title)
     from public.task_materials('e0000000-0000-4000-8000-000000000001')),
  array['task:odev3', 'topic:tahta'],
  'the task lists the copies, not the check-in files they came from'
);

select is(
  (select array_agg(relation || ':' || title order by relation, title)
     from public.topic_materials('d0000000-0000-4000-8000-000000000001')),
  array['task:odev3', 'topic:tahta'],
  'so does the topic'
);

-- A check-in file with no copy on this topic is still listed as the source.
reset role;
delete from public.attachments where id = 'b1000000-0000-4000-8000-000000000004';
set local role authenticated;
select is(
  (select array_agg(relation || ':' || title order by relation, title)
     from public.task_materials('e0000000-0000-4000-8000-000000000001')),
  array['source:tahta.jpg', 'task:odev3'],
  'a file kept only on another topic is still this task''s source'
);

select is(
  (select array_agg(relation || ':' || title order by relation, title)
     from public.task_materials('e0000000-0000-4000-8000-000000000002')),
  array['topic:tahta'],
  'a task on the other topic sees the copy kept for its topic'
);

-- The origin of a copy can be let go of, never changed.
select throws_ok(
  $$update public.attachments set checkin_attachment_id = 'a1000000-0000-4000-8000-000000000002'
     where id = 'b1000000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'a copy cannot be pointed at another check-in file'
);
select lives_ok(
  $$update public.attachments set title = 'Ödev 3 kâğıdı' where id = 'b1000000-0000-4000-8000-000000000001'$$,
  'a copy is renamed like any attachment'
);

-- B sees none of it.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.task_materials('e0000000-0000-4000-8000-000000000001')),
  0,
  'B sees none of A''s kept files'
);

-- ---------------------------------------------------------------------------
-- 3. Undo and deletion leave the student's files where they are.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select public.revert_daily_checkin('f0000000-0000-4000-8000-00000000000a');
select is(
  (select count(*)::int from public.attachments where checkin_attachment_id is not null),
  2,
  'undoing the report keeps the copies'
);

select public.delete_daily_checkin('f0000000-0000-4000-8000-00000000000a', false);
select is(
  (select array_agg(coalesce(checkin_attachment_id::text, 'yok') order by id) from public.attachments),
  array['yok', 'yok'],
  'deleting the check-in keeps the copies, now on their own'
);

-- ---------------------------------------------------------------------------
-- 4. Exam topics, by hand.
-- ---------------------------------------------------------------------------
reset role;
insert into public.exams (id, user_id, course_id, kind, title, exam_date) values
  ('ea000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000a', 'midterm', 'Fizik vize', '2030-02-01');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  public.set_exam_topics('ea000000-0000-4000-8000-000000000001',
    array['d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002']::uuid[]),
  2,
  'A links two topics of the exam''s course'
);
select is(
  (select array_agg(topic_id::text order by topic_id) from public.exam_topics
    where exam_id = 'ea000000-0000-4000-8000-000000000001'),
  array['d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002'],
  'both are on the exam'
);

select is(
  public.set_exam_topics('ea000000-0000-4000-8000-000000000001',
    array['d0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002']::uuid[]),
  1,
  'the list is replaced, repeats counted once'
);
select is(
  (select array_agg(topic_id::text) from public.exam_topics where exam_id = 'ea000000-0000-4000-8000-000000000001'),
  array['d0000000-0000-4000-8000-000000000002'],
  'only the new list is left'
);

select throws_ok(
  $$select public.set_exam_topics('ea000000-0000-4000-8000-000000000001',
      array['d0000000-0000-4000-8000-000000000003']::uuid[])$$,
  '23503',
  null,
  'a topic of another course is refused'
);

select is(
  public.set_exam_topics('ea000000-0000-4000-8000-000000000001', '{}'::uuid[]),
  0,
  'an empty list clears the exam'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.set_exam_topics('ea000000-0000-4000-8000-000000000001',
      array['d0000000-0000-4000-8000-000000000001']::uuid[])$$,
  'P0002',
  null,
  'B cannot set A''s exam'
);

set local role anon;
select throws_ok(
  $$select public.set_exam_topics('ea000000-0000-4000-8000-000000000001', '{}'::uuid[])$$,
  '42501',
  null,
  'an anonymous caller cannot either'
);
reset role;

select * from finish();
rollback;
