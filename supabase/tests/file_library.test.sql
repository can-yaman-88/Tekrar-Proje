-- The file library: files on a topic, on a course or on nothing; what kind
-- each is; the text read out of them and the search over it.
-- Run with: npx supabase test db
--
-- Proves that a file always carries its topic's course, that a course-wide
-- and a general file can exist, that the kind is guessed from the name when
-- nobody says, that a file moved by hand lets go of its task while a task
-- that moves takes its file along, that what a file is stays fixed, that the
-- text of a file is written by the server only and found by search — with
-- Turkish letters and case folded — and goes when its last file goes.
begin;
select plan(31);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lib-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lib-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code) values
  ('c7f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Fizik II', 'PHYS 102'),
  ('c7f10000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Kimya', null),
  ('c7f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'B dersi', null);

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d7f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'c7f10000-0000-4000-8000-00000000000a', 'Gauss Yasası', 1, 0),
  ('d7f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'c7f10000-0000-4000-8000-00000000000a', 'Kapasitörler', 2, 0),
  ('d7f10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'c7f10000-0000-4000-8000-00000000000b', 'Mol kavramı', 1, 0),
  ('d7f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2',
   'c7f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0);

insert into public.tasks (id, user_id, topic_id, type, title, due_date) values
  ('e7f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'd7f10000-0000-4000-8000-000000000001', 'problem_set', 'Gauss problemleri', '2030-01-09');

-- ---------------------------------------------------------------------------
-- 1. What a name says about a file.
-- ---------------------------------------------------------------------------
select is(public.guess_attachment_category('Fizik Vize 2023 Çözümleri', 'application/pdf', null), 'exam',
  'a past exam is an exam, solutions and all');
select is(public.guess_attachment_category('Ödev 3 çözüm', 'application/pdf', null), 'solution', 'a homework''s solution is a solution');
select is(public.guess_attachment_category('HW2', 'application/pdf', null), 'homework', 'HW2 is a homework');
select is(public.guess_attachment_category('Formül Kağıdı', 'application/pdf', null), 'summary', 'a formula sheet is a summary');
select is(public.guess_attachment_category('Hafta 4 slaytları', 'application/pdf', null), 'lecture', 'slides are lecture notes');
select is(public.guess_attachment_category('Gauss', null, 'https://youtu.be/abc'), 'lecture', 'a lecture video is lecture material');
select is(public.guess_attachment_category('IMG 2041', 'image/jpeg', null), 'other', 'a camera name says nothing');
select is(public.fold_tr('İSTANBUL Işık ÇĞŞÖÜ'), 'istanbul isik cgsou', 'Turkish letters and case fold, length kept');

-- ---------------------------------------------------------------------------
-- 2. Where a file sits.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

insert into public.attachments (id, user_id, topic_id, kind, title, url) values
  ('a7f20000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'd7f10000-0000-4000-8000-000000000001', 'link', 'Gauss konu anlatımı', 'https://youtu.be/gauss');
select is(
  (select course_id from public.attachments where id = 'a7f20000-0000-4000-8000-000000000001'),
  'c7f10000-0000-4000-8000-00000000000a'::uuid,
  'a topic''s file carries the topic''s course'
);
select is(
  (select category from public.attachments where id = 'a7f20000-0000-4000-8000-000000000001'),
  'lecture',
  'its kind is guessed from its name when nobody says'
);

select lives_ok(
  $$insert into public.attachments (id, user_id, course_id, kind, title, url, category) values
    ('a7f20000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1',
     'c7f10000-0000-4000-8000-00000000000a', 'link', 'Geçen yılın soruları', 'https://drive.google.com/x', 'exam')$$,
  'a file can belong to a course without a topic'
);
select lives_ok(
  $$insert into public.attachments (id, user_id, kind, title, url) values
    ('a7f20000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'link', 'Ders programı', 'https://example.com/p')$$,
  'or to nothing at all'
);
select throws_ok(
  $$insert into public.attachments (id, user_id, course_id, kind, title, url) values
    ('a7f20000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000000f1',
     'c7f10000-0000-4000-8000-0000000000bb', 'link', 'Başkasının dersi', 'https://example.com/b')$$,
  '23503', null, 'never to another student''s course'
);
select throws_ok(
  $$insert into public.attachments (id, user_id, topic_id, kind, title, url, category) values
    ('a7f20000-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-0000000000f1',
     'd7f10000-0000-4000-8000-000000000001', 'link', 'X', 'https://example.com/x', 'kitap')$$,
  '23514', null, 'a kind is one of the known ones'
);

insert into public.attachments (id, user_id, task_id, kind, title, url) values
  ('a7f20000-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-0000000000f1',
   'e7f10000-0000-4000-8000-000000000001', 'link', 'Ödev çözüm videosu', 'https://youtu.be/cozum');
select is(
  (select topic_id from public.attachments where id = 'a7f20000-0000-4000-8000-000000000006'),
  'd7f10000-0000-4000-8000-000000000001'::uuid,
  'a task''s file sits on the task''s topic'
);

-- A task that moves takes its file along.
reset role;
update public.tasks set topic_id = 'd7f10000-0000-4000-8000-000000000002' where id = 'e7f10000-0000-4000-8000-000000000001';
set local role authenticated;
select results_eq(
  $$select task_id, topic_id from public.attachments where id = 'a7f20000-0000-4000-8000-000000000006'$$,
  $$values ('e7f10000-0000-4000-8000-000000000001'::uuid, 'd7f10000-0000-4000-8000-000000000002'::uuid)$$,
  'a task that moves takes its file along'
);

-- A file moved by hand lets go of its task.
update public.attachments set topic_id = 'd7f10000-0000-4000-8000-000000000003'
 where id = 'a7f20000-0000-4000-8000-000000000006';
select results_eq(
  $$select task_id, topic_id, course_id from public.attachments where id = 'a7f20000-0000-4000-8000-000000000006'$$,
  $$values (null::uuid, 'd7f10000-0000-4000-8000-000000000003'::uuid, 'c7f10000-0000-4000-8000-00000000000b'::uuid)$$,
  'a file moved to another topic lets go of its task and takes the new course'
);
update public.attachments set topic_id = null, course_id = 'c7f10000-0000-4000-8000-00000000000a'
 where id = 'a7f20000-0000-4000-8000-000000000006';
select results_eq(
  $$select topic_id, course_id from public.attachments where id = 'a7f20000-0000-4000-8000-000000000006'$$,
  $$values (null::uuid, 'c7f10000-0000-4000-8000-00000000000a'::uuid)$$,
  'and can be moved up to the course'
);
select lives_ok(
  $$update public.attachments set category = 'solution', no_handwriting = true, starred_at = now()
     where id = 'a7f20000-0000-4000-8000-000000000006'$$,
  'its kind and marks are the student''s'
);
select throws_ok(
  $$update public.attachments set origin = 'assistant_doc' where id = 'a7f20000-0000-4000-8000-000000000006'$$,
  '23514', null, 'where it came from is not'
);

-- ---------------------------------------------------------------------------
-- 3. The library and its texts.
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.file_library()),
  4,
  'the library lists every file of the student'
);
select is(
  (select text_status from public.file_library() where id = 'a7f20000-0000-4000-8000-000000000001'),
  'none',
  'a file not read yet says so'
);
select throws_ok(
  $$insert into public.file_texts (user_id, sha256, method, body) values
    ('aaaaaaaa-0000-4000-8000-0000000000f1', repeat('a', 64), 'ocr', 'uydurma')$$,
  '42501', null, 'the app cannot write a file''s text'
);

reset role;
insert into public.file_texts (user_id, sha256, method, body, pages) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', repeat('b', 64), 'text',
   'Birinci sayfa. Elektrik akısı kapalı yüzeyden geçen alan çizgileridir. İkinci sayfa: Gauss yasası.', 2),
  ('aaaaaaaa-0000-4000-8000-0000000000f1', repeat('b', 64), 'ocr',
   'Elektrik AKISI = kapalı yüzeydeki yük / epsilon sıfır. El yazısı not: sınavda çıkar!', 2),
  ('aaaaaaaa-0000-4000-8000-0000000000f1', repeat('c', 64), 'text', '', 3);
update public.attachments set content_sha256 = repeat('b', 64) where id = 'a7f20000-0000-4000-8000-000000000001';
update public.attachments set content_sha256 = repeat('c', 64) where id = 'a7f20000-0000-4000-8000-000000000003';
set local role authenticated;

select is(
  (select text_status from public.file_library() where id = 'a7f20000-0000-4000-8000-000000000001'),
  'ocr',
  'a scanned file says it was scanned'
);
select is(
  (select text_status from public.file_library() where id = 'a7f20000-0000-4000-8000-000000000003'),
  'empty',
  'a PDF without a text layer says so'
);
select results_eq(
  $$select attachment_id, in_title from public.search_files('elektrik akisi')$$,
  $$values ('a7f20000-0000-4000-8000-000000000001'::uuid, false)$$,
  'search finds the words inside a file, Turkish letters and case folded'
);
select matches(
  (select snippet from public.search_files('SINAVDA') limit 1),
  'sınavda çıkar',
  'and shows the line it was found on, in its own letters'
);
select results_eq(
  $$select attachment_id from public.search_files('phys geçen') order by 1$$,
  $$values ('a7f20000-0000-4000-8000-000000000002'::uuid)$$,
  'every word must be found: the course code and the name both count'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000f2","role":"authenticated"}';
select is_empty($$select * from public.search_files('elektrik')$$, 'another student finds nothing');
select is_empty($$select * from public.file_texts$$, 'nor reads the texts');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';
delete from public.attachments where id = 'a7f20000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*)::int from public.file_texts where sha256 = repeat('b', 64)),
  0,
  'a deleted file''s text goes with it'
);

select * from finish();
rollback;
