-- Notes in MAS projects (migration 20261102000000).
-- Run with: npx supabase test db
--
-- Proves that a note can sit in a project or on one of its pages, the way it
-- sits in a course or on a topic: a page brings its project, a project's note
-- lets go of any course, topic or task, a move to another project leaves the
-- page, a daily note sits in none, another student's page is refused, a
-- deleted page or project leaves the note behind, and Ctrl+K names the place.
begin;
select plan(13);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'nproj-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'nproj-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c1f00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Termodinamik');
insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d1f00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'c1f00000-0000-4000-8000-00000000000a', 'Çevrimler', 2, 0);
insert into public.tasks (id, user_id, topic_id, title, type, due_date) values
  ('f1f00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'd1f00000-0000-4000-8000-000000000001',
   'Çevrim soruları', 'quiz', current_date);
insert into public.mas_projects (id, user_id, title) values
  ('a1f00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Uygulama'),
  ('a1f00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Okuma'),
  ('a1f00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'Başkasının');
insert into public.mas_project_pages (id, user_id, project_id, title) values
  ('b1f00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'a1f00000-0000-4000-8000-000000000001', 'Kimlik akışı'),
  ('b1f00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000f2', 'a1f00000-0000-4000-8000-0000000000bb', 'Gizli');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 1. A page brings its project; a project's note sits on the study side nowhere
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body, mas_page_id) values
  ('e1f00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Giriş tasarımı', 'Oturum açma adımları.',
   'b1f00000-0000-4000-8000-000000000001');
select is(
  (select mas_project_id from public.notes where id = 'e1f00000-0000-4000-8000-000000000001'),
  'a1f00000-0000-4000-8000-000000000001'::uuid,
  'a note put on a page takes the page''s project'
);

insert into public.notes (id, user_id, title, topic_id, task_id, mas_project_id) values
  ('e1f00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Karışık',
   'd1f00000-0000-4000-8000-000000000001', 'f1f00000-0000-4000-8000-000000000001', 'a1f00000-0000-4000-8000-000000000001');
select is(
  (select row(course_id, topic_id, task_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000002'),
  '(,,)',
  'a project''s note lets go of its course, topic and task'
);

insert into public.notes (id, user_id, title, course_id, mas_project_id) values
  ('e1f00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'İkisi birden',
   'c1f00000-0000-4000-8000-00000000000a', 'a1f00000-0000-4000-8000-000000000001');
select is(
  (select row(course_id, mas_project_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000003'),
  '(,a1f00000-0000-4000-8000-000000000001)',
  'a note never sits in a course and a project at once: the project wins'
);

update public.notes set mas_project_id = null, mas_page_id = null, topic_id = 'd1f00000-0000-4000-8000-000000000001'
 where id = 'e1f00000-0000-4000-8000-000000000002';
select is(
  (select row(course_id, topic_id, mas_project_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000002'),
  '(c1f00000-0000-4000-8000-00000000000a,d1f00000-0000-4000-8000-000000000001,)',
  'moved out of the project, a note sits on a topic again and carries its course'
);

-- ---------------------------------------------------------------------------
-- 2. Moves, other students, daily notes
-- ---------------------------------------------------------------------------
update public.notes set mas_project_id = 'a1f00000-0000-4000-8000-000000000002' where id = 'e1f00000-0000-4000-8000-000000000001';
select is(
  (select row(mas_project_id, mas_page_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000001'),
  '(a1f00000-0000-4000-8000-000000000002,)',
  'a note moved to another project leaves its page'
);
update public.notes set mas_page_id = 'b1f00000-0000-4000-8000-000000000001' where id = 'e1f00000-0000-4000-8000-000000000001';
select is(
  (select mas_project_id from public.notes where id = 'e1f00000-0000-4000-8000-000000000001'),
  'a1f00000-0000-4000-8000-000000000001'::uuid,
  'a note put on another project''s page follows the page'
);

select throws_ok(
  $$ update public.notes set mas_page_id = 'b1f00000-0000-4000-8000-0000000000bb' where id = 'e1f00000-0000-4000-8000-000000000001' $$,
  '23503', NULL, 'another student''s page is refused'
);
select throws_ok(
  $$ update public.notes set mas_project_id = 'a1f00000-0000-4000-8000-0000000000bb', mas_page_id = null where id = 'e1f00000-0000-4000-8000-000000000001' $$,
  '23503', NULL, 'another student''s project is refused'
);

select lives_ok(
  $$ select public.ensure_daily_note(current_date, 'Bugün') $$,
  'the day''s note is written'
);
update public.notes set mas_project_id = 'a1f00000-0000-4000-8000-000000000001' where kind = 'daily';
select is(
  (select mas_project_id from public.notes where kind = 'daily'),
  null,
  'a daily note sits in no project'
);

-- ---------------------------------------------------------------------------
-- 3. Ctrl+K names the place; a deleted page or project leaves the note behind
-- ---------------------------------------------------------------------------
select is(
  (select detail from public.search_everything('oturum') where kind = 'note'),
  'Uygulama › Kimlik akışı',
  'a search names a project''s note by its project and page'
);

delete from public.mas_project_pages where id = 'b1f00000-0000-4000-8000-000000000001';
select is(
  (select row(mas_project_id, mas_page_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000001'),
  '(a1f00000-0000-4000-8000-000000000001,)',
  'a deleted page leaves its note in the project as a whole'
);
delete from public.mas_projects where id = 'a1f00000-0000-4000-8000-000000000001';
select is(
  (select row(mas_project_id, mas_page_id, course_id)::text from public.notes where id = 'e1f00000-0000-4000-8000-000000000001'),
  '(,,)',
  'a deleted project leaves its note in Genel'
);

select * from finish();
rollback;
