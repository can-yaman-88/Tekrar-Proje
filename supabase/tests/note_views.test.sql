-- Not merkezi, stage 3: properties, whiteboards, saved views, templates and search.
-- Run with: npx supabase test db
--
-- Proves that a note's properties are a small flat object, that a whiteboard
-- is a note whose JSON text keeps its [[links]], that views and templates are
-- the student's own and capped, and that search_everything finds the
-- student's notes, tasks and topics — Turkish letters and case aside — and
-- nobody else's.
begin;
select plan(15);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'views-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'views-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code) values
  ('c1e00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Termodinamik', 'ME211'),
  ('c1e00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2', 'Termodinamik B', null);
insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d1e00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'c1e00000-0000-4000-8000-00000000000a', 'Çevrimler', 2, 0);
insert into public.tasks (id, user_id, topic_id, title, type, due_date) values
  ('f1e00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd1e00000-0000-4000-8000-000000000001',
   'Çevrim soruları', 'quiz', current_date);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 1. Properties
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body, properties) values
  ('e1e00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Carnot Çevrimi', 'Verim ŞÖYLE hesaplanır.',
   '{"status": "devam", "confidence": 3, "tarih": "2026-11-01", "bitti": false, "boş": null}');
select is(
  (select properties ->> 'status' from public.notes where id = 'e1e00000-0000-4000-8000-000000000001'),
  'devam',
  'a note keeps its properties'
);
select throws_ok(
  $$ update public.notes set properties = '{"iç": {"derin": 1}}' where id = 'e1e00000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'properties are flat: no object inside'
);
select throws_ok(
  $$ update public.notes set properties = '[1, 2]' where id = 'e1e00000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'properties are an object'
);
select throws_ok(
  $$ update public.notes set properties = jsonb_build_object('uzun', repeat('x', 501)) where id = 'e1e00000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'a value is at most 500 characters'
);

-- ---------------------------------------------------------------------------
-- 2. A whiteboard is a note, and its cards' [[links]] are links
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body, kind) values
  ('e1e00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Termo tahtası',
   '{"nodes":[{"id":"a","type":"text","x":0,"y":0,"width":200,"height":80,"text":"![[Carnot Çevrimi]] ve [[topic:d1e00000-0000-4000-8000-000000000001|Çevrimler]]"}],"edges":[]}',
   'canvas');
select is(
  (select array_agg(target_kind || ':' || coalesce(target_note_id::text, target_topic_id::text) order by position)
     from public.note_links where source_note_id = 'e1e00000-0000-4000-8000-000000000002'),
  array['note:e1e00000-0000-4000-8000-000000000001', 'topic:d1e00000-0000-4000-8000-000000000001'],
  'a whiteboard''s cards link notes and topics'
);

-- ---------------------------------------------------------------------------
-- 3. Saved views and templates
-- ---------------------------------------------------------------------------
insert into public.note_views (user_id, name, layout, config) values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '  Sınav   panosu ', 'board', '{"groupBy": "status"}');
select is((select name from public.note_views), 'Sınav panosu', 'a view keeps its tidied name');
select throws_ok(
  $$ insert into public.note_views (user_id, name, layout) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'x', 'pie') $$,
  '23514', NULL, 'a view is one of the five layouts'
);
select throws_ok(
  $$ insert into public.note_views (user_id, name, layout) values ('bbbbbbbb-0000-4000-8000-0000000000e2', 'başkasının', 'list') $$,
  '42501', NULL, 'nobody saves a view for someone else'
);
do $$
begin
  for i in 1..29 loop
    insert into public.note_views (user_id, name) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'Görünüm ' || i);
  end loop;
end;
$$;
select throws_ok(
  $$ insert into public.note_views (user_id, name) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'Fazla') $$,
  '23514', NULL, 'at most 30 views'
);
insert into public.note_templates (user_id, name, kind, title, body, tags, properties) values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', 'Laboratuvar föyü', 'lecture', '{{konu}} — föy', '## Amaç', '{lab}', '{"status": "taslak"}');
select is((select kind || '/' || title from public.note_templates), 'lecture/{{konu}} — föy', 'a template keeps its kind and title');
select throws_ok(
  $$ insert into public.note_templates (user_id, name, kind) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'Günlük', 'daily') $$,
  '23514', NULL, 'a template never makes a daily note'
);

-- ---------------------------------------------------------------------------
-- 4. One search
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(kind || ':' || title order by kind, title) from public.search_everything('CEVRIM')),
  array['note:Carnot Çevrimi', 'note:Termo tahtası', 'task:Çevrim soruları', 'topic:Çevrimler'],
  'a search finds notes, tasks and topics with Turkish letters and case aside'
);
select is(
  (select snippet from public.search_everything('şöyle') where kind = 'note'),
  'Verim ŞÖYLE hesaplanır.',
  'a note found by its text shows the line'
);
select is(
  (select array_agg(title || ':' || in_title order by in_title desc) from public.search_everything('carnot') where kind = 'note'),
  array['Carnot Çevrimi:true', 'Termo tahtası:false'],
  'a title match comes first'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000e2","role":"authenticated"}';
select is(
  (select count(*)::integer from public.search_everything('çevrim')),
  0,
  'another student finds none of it'
);

select * from finish();
rollback;
