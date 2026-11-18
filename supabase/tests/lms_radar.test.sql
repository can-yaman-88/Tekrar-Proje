-- Okul radarı: the Moodle key in Vault, course matching, the updates the
-- radar keeps, and a teacher's file given to its homework once.
-- Run with: npx supabase test db
begin;
select plan(23);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000001a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lms-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000001b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lms-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code) values
  ('c1a00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'Fizik II', 'PHYS 102'),
  ('c1a00000-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'Statik', null),
  ('c1a00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000001b2', 'B dersi', null);

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d1a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000001a1',
   'c1a00000-0000-4000-8000-00000000000a', 'Gauss Yasası', 4, 0);

insert into public.tasks (id, user_id, topic_id, type, title, due_date, source) values
  ('e1a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000001a1',
   'd1a00000-0000-4000-8000-000000000001', 'problem_set', 'Ödev 3', '2030-01-09', 'homework');

-- ---------------------------------------------------------------------------
-- 1. The key: in from the server only, out to the server only.
-- ---------------------------------------------------------------------------
select public.set_lms_credentials(
  'aaaaaaaa-0000-4000-8000-0000000001a1', 'https://lms.okul.edu.tr', '0123456789abcdef0123456789abcdef',
  'Priv4teToken', 'Okul LMS', 'browser', 42, 'Öğrenci A'
);

select is(
  (select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1') ->> 'token'),
  '0123456789abcdef0123456789abcdef',
  'the server reads the key back from Vault'
);
select is(
  (select row(site_url, token_hint, login_type, lms_user_id)::text from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000001a1'),
  row('https://lms.okul.edu.tr', 'cdef', 'browser', 42::bigint)::text,
  'the connection row keeps only what is safe to show'
);
select throws_ok(
  $$select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1', 'javascript:alert(1)', '0123456789abcdef0123456789abcdef')$$,
  '22023',
  null,
  'a site that is not a web address is refused'
);
select throws_ok(
  $$select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1', 'https://lms.okul.edu.tr', 'not a key!')$$,
  '22023',
  null,
  'a key that is not a key is refused'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000001a1","role":"authenticated"}';

select throws_ok(
  $$select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1')$$,
  '42501',
  null,
  'the app cannot read the key'
);
select throws_ok(
  $$select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1', 'https://evil.example.com', '0123456789abcdef0123456789abcdef')$$,
  '42501',
  null,
  'nor write one without the server checking it against the site'
);
select is(
  (select count(*)::int from public.lms_links),
  1,
  'the student sees their own connection'
);
select throws_ok(
  $$update public.lms_links set site_url = 'https://evil.example.com'$$,
  '42501',
  null,
  'and cannot point it at another site'
);

-- ---------------------------------------------------------------------------
-- 2. Matching courses.
-- ---------------------------------------------------------------------------
select public.set_course_lms_link('c1a00000-0000-4000-8000-00000000000a', 7);
select is(
  (select lms_course_id from public.courses where id = 'c1a00000-0000-4000-8000-00000000000a'),
  7::bigint,
  'a course is matched to a Moodle course'
);
select public.set_course_lms_link('c1a00000-0000-4000-8000-00000000000b', 7);
select is(
  (select array_agg(id order by id)::text from public.courses where lms_course_id = 7),
  '{c1a00000-0000-4000-8000-00000000000b}',
  'matching the same Moodle course again moves it'
);
select public.set_course_lms_link('c1a00000-0000-4000-8000-00000000000b');
select is(
  (select lms_course_id from public.courses where id = 'c1a00000-0000-4000-8000-00000000000b'),
  null,
  'and no Moodle course unmatches it'
);
select throws_ok(
  $$select public.set_course_lms_link('c1a00000-0000-4000-8000-0000000000bb', 9)$$,
  'P0002',
  null,
  'another student''s course is out of reach'
);
select public.set_course_lms_link('c1a00000-0000-4000-8000-00000000000a', 7);

reset role;

-- ---------------------------------------------------------------------------
-- 3. The updates.
-- ---------------------------------------------------------------------------
insert into public.lms_events (id, user_id, course_id, lms_course_id, kind, external_id, title, updated_at_lms, proposal) values
  ('f1a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'c1a00000-0000-4000-8000-00000000000a',
   7, 'assignment', 'assign:11', 'Homework 3', now(), '{"summary": "Ödev 3", "lines": ["Ödev olarak ekle"], "changes": {}}'),
  ('f1a00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'c1a00000-0000-4000-8000-00000000000a',
   7, 'announcement', 'post:50', 'Duyuru', now(), '{}'),
  ('f1a00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000001b2', 'c1a00000-0000-4000-8000-0000000000bb',
   9, 'announcement', 'post:50', 'B duyurusu', now(), '{}');

select throws_ok(
  $$insert into public.lms_events (user_id, lms_course_id, kind, external_id, title, updated_at_lms)
    values ('aaaaaaaa-0000-4000-8000-0000000001a1', 7, 'announcement', 'post:50', 'İkiz', now())$$,
  '23505',
  null,
  'the same Moodle item is kept once per student'
);
select throws_ok(
  $$insert into public.lms_events (user_id, lms_course_id, kind, external_id, title, updated_at_lms)
    values ('aaaaaaaa-0000-4000-8000-0000000001a1', 7, 'announcement', 'drop table', 'Kötü', now())$$,
  '23514',
  null,
  'an id that is not Moodle''s is refused'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000001a1","role":"authenticated"}';

select is((select count(*)::int from public.lms_events), 2, 'the student sees only their own updates');
select throws_ok(
  $$update public.lms_events set status = 'applied'$$,
  '42501',
  null,
  'an update is never marked applied from the app'
);
select is(
  public.dismiss_lms_events(array['f1a00000-0000-4000-8000-000000000001', 'f1a00000-0000-4000-8000-0000000000bb']::uuid[]),
  1,
  'Yoksay dismisses the student''s own update, not another''s'
);
select is(
  (select status from public.lms_events where id = 'f1a00000-0000-4000-8000-000000000001'),
  'dismissed',
  'and it leaves the inbox'
);
select is(
  public.dismiss_lms_events(array['f1a00000-0000-4000-8000-000000000001']::uuid[], true),
  1,
  'Geri al brings it back'
);

reset role;

-- ---------------------------------------------------------------------------
-- 4. A teacher's file: in the library, then given to its homework once.
-- ---------------------------------------------------------------------------
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000001a1/hw3.pdf', 'aaaaaaaa-0000-4000-8000-0000000001a1',
   '{"size": 5000, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000001a1/own.pdf', 'aaaaaaaa-0000-4000-8000-0000000001a1',
   '{"size": 5000, "mimetype": "application/pdf"}');

insert into public.attachments (id, user_id, course_id, kind, title, storage_path, mime_type, size_bytes, origin) values
  ('a1a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'c1a00000-0000-4000-8000-00000000000a',
   'file', 'hw3', 'aaaaaaaa-0000-4000-8000-0000000001a1/hw3.pdf', 'application/pdf', 5000, 'lms'),
  ('a1a00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000001a1', 'c1a00000-0000-4000-8000-00000000000a',
   'file', 'own', 'aaaaaaaa-0000-4000-8000-0000000001a1/own.pdf', 'application/pdf', 5000, 'upload');

update public.attachments set task_id = 'e1a00000-0000-4000-8000-000000000001' where id = 'a1a00000-0000-4000-8000-000000000001';
select is(
  (select row(task_id, topic_id)::text from public.attachments where id = 'a1a00000-0000-4000-8000-000000000001'),
  row('e1a00000-0000-4000-8000-000000000001'::uuid, 'd1a00000-0000-4000-8000-000000000001'::uuid)::text,
  'a school file joins its homework task, and the task''s topic'
);
select throws_ok(
  $$update public.attachments set task_id = 'e1a00000-0000-4000-8000-000000000001' where id = 'a1a00000-0000-4000-8000-000000000002'$$,
  '23514',
  null,
  'a file the student uploaded still cannot be moved onto a task afterwards'
);

-- ---------------------------------------------------------------------------
-- 5. Disconnecting.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000001a1","role":"authenticated"}';
select public.clear_lms_credentials();
reset role;

select is(
  (select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000001a1') ->> 'token'),
  null,
  'Bağlantıyı kes takes the key out of Vault'
);
select is(
  (select connected_at from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000001a1'),
  null,
  'and the connection shows as cut'
);

select * from finish();
rollback;
