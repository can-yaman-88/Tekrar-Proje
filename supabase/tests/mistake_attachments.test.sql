-- Files on a mistake-book entry.
-- Run with: npx supabase test db
--
-- Proves that an entry's file sits on the entry's topic (and its course)
-- whatever the client sent, that another student's entry cannot take a file,
-- that a file cannot be pinned onto an entry afterwards but can be let go,
-- that moving the file off the topic lets go of the entry while a topic that
-- changes course keeps it, and that deleting the entry leaves the file with
-- the topic.
begin;
select plan(10);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'mistake-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'mistake-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c8f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Diferansiyel Denklemler'),
  ('c8f10000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Termodinamik'),
  ('c8f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2', 'B dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d8f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'c8f10000-0000-4000-8000-00000000000a', 'Integrating factor', 1, 0),
  ('d8f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'c8f10000-0000-4000-8000-00000000000a', 'Exact equations', 2, 0),
  ('d8f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2',
   'c8f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0);

insert into public.topic_mistakes (id, user_id, topic_id, body) values
  ('f8f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'd8f10000-0000-4000-8000-000000000001', 'Integrating factor''ü yanlış seçiyorum'),
  ('f8f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2',
   'd8f10000-0000-4000-8000-0000000000bb', 'B''nin hatası');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

-- An entry's file sits on its topic, even when the client names another.
insert into public.attachments (id, user_id, topic_id, mistake_id, kind, title, url) values
  ('a8f20000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'd8f10000-0000-4000-8000-000000000002', 'f8f10000-0000-4000-8000-000000000001',
   'link', 'Çözümün videosu', 'https://youtu.be/if');
select is(
  (select topic_id from public.attachments where id = 'a8f20000-0000-4000-8000-000000000001'),
  'd8f10000-0000-4000-8000-000000000001'::uuid,
  'an entry''s file sits on the entry''s topic'
);
select is(
  (select course_id from public.attachments where id = 'a8f20000-0000-4000-8000-000000000001'),
  'c8f10000-0000-4000-8000-00000000000a'::uuid,
  'and carries that topic''s course'
);

select throws_ok(
  $$insert into public.attachments (id, user_id, mistake_id, kind, title, url) values
    ('a8f20000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000e1',
     'f8f10000-0000-4000-8000-0000000000bb', 'link', 'Başkasının', 'https://example.com')$$,
  '23503',
  null,
  'another student''s entry cannot take a file'
);

-- A file added on its own cannot be pinned onto an entry later; an entry's file can be let go.
insert into public.attachments (id, user_id, topic_id, kind, title, url) values
  ('a8f20000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'd8f10000-0000-4000-8000-000000000001', 'link', 'Ders notu', 'https://example.com/notes');
select throws_ok(
  $$update public.attachments set mistake_id = 'f8f10000-0000-4000-8000-000000000001'
     where id = 'a8f20000-0000-4000-8000-000000000003'$$,
  '23514',
  null,
  'a file cannot be pinned onto an entry afterwards'
);

-- Renaming keeps it on the entry; moving it to another topic lets go of the entry.
update public.attachments set title = 'Çözüm videosu' where id = 'a8f20000-0000-4000-8000-000000000001';
select is(
  (select mistake_id from public.attachments where id = 'a8f20000-0000-4000-8000-000000000001'),
  'f8f10000-0000-4000-8000-000000000001'::uuid,
  'a renamed file stays the entry''s'
);

-- A topic that changes course takes the entry's file along and keeps it the entry's.
reset role;
update public.topics set course_id = 'c8f10000-0000-4000-8000-00000000000b'
 where id = 'd8f10000-0000-4000-8000-000000000001';
select is(
  (select (course_id, mistake_id)::text from public.attachments where id = 'a8f20000-0000-4000-8000-000000000001'),
  '(c8f10000-0000-4000-8000-00000000000b,f8f10000-0000-4000-8000-000000000001)',
  'a topic that changes course keeps its entry''s file on the entry'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

insert into public.attachments (id, user_id, mistake_id, kind, title, url) values
  ('a8f20000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'f8f10000-0000-4000-8000-000000000001', 'link', 'Taşınacak', 'https://example.com/move');
update public.attachments set topic_id = 'd8f10000-0000-4000-8000-000000000002'
 where id = 'a8f20000-0000-4000-8000-000000000004';
select is(
  (select mistake_id from public.attachments where id = 'a8f20000-0000-4000-8000-000000000004'),
  null,
  'a file moved off the topic is no longer the entry''s'
);

select is(
  (select count(*)::int from public.attachments where mistake_id = 'f8f10000-0000-4000-8000-000000000001'),
  1,
  'the entry lists the file still on it'
);

-- Deleting the entry leaves its file with the topic.
delete from public.topic_mistakes where id = 'f8f10000-0000-4000-8000-000000000001';
select is(
  (select (mistake_id is null and topic_id = 'd8f10000-0000-4000-8000-000000000001')
     from public.attachments where id = 'a8f20000-0000-4000-8000-000000000001'),
  true,
  'a deleted entry lets go of its file, which stays on the topic'
);

-- Another student does not see the files.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000e2","role":"authenticated"}';
select is((select count(*)::int from public.attachments), 0, 'another student sees none of it');

select * from finish();
rollback;
