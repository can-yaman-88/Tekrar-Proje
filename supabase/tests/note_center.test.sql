-- Not merkezi: kinds, tags, daily notes and [[links]] between notes.
-- Run with: npx supabase test db
--
-- Proves that links are read from a note's text as the web app reads them
-- (code skipped, one row per target), that a link to no note waits and is
-- answered by the note that takes its title, that the oldest note of a title
-- is the one meant, that renaming a note rewrites the links written with its
-- old title elsewhere, that a deleted note's links wait again, that a link to
-- a row of the app is kept only for the student's own rows and goes with the
-- row; that tags are tidied, a daily note is one per day and stays one, and
-- that all of it is the student's alone.
begin;
select plan(35);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'center-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'center-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c1c00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Termodinamik'),
  ('c1c00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2', 'B dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d1c00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'c1c00000-0000-4000-8000-00000000000a', 'Carnot çevrimi', 1, 0),
  ('d1c00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2',
   'c1c00000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0);

-- ---------------------------------------------------------------------------
-- 1. The grammar, as the web app reads it (note-links.test.ts)
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(target_text order by link_position)
     from public.parse_note_links(E'[[Bir]] `[[İki]]` [[a `b` c]]\n```python\nx = [[Üç]]\n```\n~~~~\n[[Dört]]\n~~~\nstill [[Beş]]')),
  array['Bir', 'a c'],
  'links inside code are text; an open fence runs to the end unless a long enough one closes it'
);
select is(
  (select array_agg(concat_ws('/', target_kind, target_text, target_key, heading, alias, embed::text) order by link_position)
     from public.parse_note_links('Bkz. [[Carnot Çevrimi]], [[Entropi|düzensizlik]] ve ![[Formüller#Verim|verim]] [[#Özet]] [[TOPIC:D1C00000-0000-4000-8000-000000000001|Gauss]] [[ ]] [[|x]]')),
  array[
    'note/Carnot Çevrimi/carnot cevrimi/false',
    'note/Entropi/entropi/düzensizlik/false',
    'note/Formüller/formuller/Verim/verim/true',
    'topic/d1c00000-0000-4000-8000-000000000001/Gauss/false'
  ],
  'title, alias, heading and embed; a row by id; a heading of the same note and empty links say nothing'
);
select is(public.note_link_key('  Soru #3 [ZOR] | İç  '), 'soru 3 zor ic', 'a title is matched with its marks as spaces, folded');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000c1","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 2. Links are kept when a note is written
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body) values
  ('a1c00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Carnot özeti',
   E'Verim [[entropi]] ile [[Entropi|düzensizlik]] bağlı. [[topic:d1c00000-0000-4000-8000-000000000001|Carnot]]\n'
   || E'Kod: `[[Kod]]` · başkasının konusu [[topic:d1c00000-0000-4000-8000-0000000000bb|B]] · olmayan [[exam:d1c00000-0000-4000-8000-000000000009|X]] · [[Entropi#Tanım]]');

select is(
  (select array_agg(concat_ws('/', position, target_kind, target_key, heading) order by position)
     from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000001'),
  array['1/note/entropi', '2/topic', '3/note/entropi/Tanım'],
  'one row per target (alias aside), code skipped, another student''s and a missing row left out'
);
select is(
  (select target_note_id from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000001' and position = 1),
  null,
  'a link to no note yet waits'
);
select is(
  (select target_topic_id from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000001' and position = 2),
  'd1c00000-0000-4000-8000-000000000001'::uuid,
  'a link to the student''s own topic points at it'
);
select is((select kind from public.notes where id = 'a1c00000-0000-4000-8000-000000000001'), 'general', 'a note is general unless told');

-- A note that takes the title answers the links that waited (written a day
-- earlier, so it stays the oldest of its title below).
reset role;
insert into public.notes (id, user_id, title, body, created_at) values
  ('a1c00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'ENTROPİ', 'Düzensizlik ölçüsü.', now() - interval '1 day');
set local role authenticated;
select is(
  (select count(*)::integer from public.note_links
    where source_note_id = 'a1c00000-0000-4000-8000-000000000001' and target_note_id = 'a1c00000-0000-4000-8000-000000000002'),
  2,
  'a new note answers the links written with its title (case and Turkish letters aside)'
);

-- A later note of the same title does not take them; an older one would.
insert into public.notes (id, user_id, title, body) values
  ('a1c00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Entropi', 'İkinci not.');
select is(
  (select count(*)::integer from public.note_links where target_note_id = 'a1c00000-0000-4000-8000-000000000003'),
  0,
  'two notes of one title: the older is the one meant'
);

-- Writing the note again reads its links again.
update public.notes
   set body = E'Sadece [[Carnot özeti]] ve kendisi [[Entropi]]'
 where id = 'a1c00000-0000-4000-8000-000000000002';
select is(
  (select array_agg(target_note_id::text order by position) from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000002'),
  array['a1c00000-0000-4000-8000-000000000001', 'a1c00000-0000-4000-8000-000000000002'],
  'a changed text is read again; a note may link to itself'
);

-- ---------------------------------------------------------------------------
-- 3. Renaming rewrites the links written with the old title
-- ---------------------------------------------------------------------------
update public.notes set title = 'Entropi ve düzensizlik' where id = 'a1c00000-0000-4000-8000-000000000002';
select is(
  (select body from public.notes where id = 'a1c00000-0000-4000-8000-000000000001'),
  E'Verim [[Entropi ve düzensizlik]] ile [[Entropi ve düzensizlik|düzensizlik]] bağlı. [[topic:d1c00000-0000-4000-8000-000000000001|Carnot]]\n'
  || E'Kod: `[[Kod]]` · başkasının konusu [[topic:d1c00000-0000-4000-8000-0000000000bb|B]] · olmayan [[exam:d1c00000-0000-4000-8000-000000000009|X]] · [[Entropi ve düzensizlik#Tanım]]',
  'every form of a link written with the old title follows the new one'
);
select is(
  (select array_agg(distinct target_note_id::text) from public.note_links
    where source_note_id = 'a1c00000-0000-4000-8000-000000000001' and target_kind = 'note'),
  array['a1c00000-0000-4000-8000-000000000002'],
  'the rewritten links still point at the renamed note'
);
select is(
  (select body from public.notes where id = 'a1c00000-0000-4000-8000-000000000002'),
  E'Sadece [[Carnot özeti]] ve kendisi [[Entropi]]',
  'the renamed note''s own text is left as the student wrote it'
);
select is(
  (select target_note_id from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000002' and position = 2),
  'a1c00000-0000-4000-8000-000000000003'::uuid,
  'its old title now means the other note of that title'
);

-- ---------------------------------------------------------------------------
-- 4. A deleted note's links wait again, or go to another note of that title
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body) values
  ('a1c00000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Bağlayan', '[[Entropi]] ve [[Hiç yok]]');
delete from public.notes where id = 'a1c00000-0000-4000-8000-000000000003';
select is(
  (select target_note_id from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000004' and target_key = 'entropi'),
  null,
  'a link to a deleted note waits again'
);
insert into public.notes (id, user_id, title, body) values
  ('a1c00000-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Entropi', 'Yeni.'),
  ('a1c00000-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'hiç YOK', '');
select is(
  (select array_agg(target_note_id::text order by position) from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000004'),
  array['a1c00000-0000-4000-8000-000000000005', 'a1c00000-0000-4000-8000-000000000006'],
  'and is answered by the next note of that title'
);
-- Two of a title: deleting the older hands the links to the one left.
insert into public.notes (id, user_id, title, body) values
  ('a1c00000-0000-4000-8000-000000000007', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Entropi', 'Daha yeni.');
delete from public.notes where id = 'a1c00000-0000-4000-8000-000000000005';
select is(
  (select target_note_id from public.note_links where source_note_id = 'a1c00000-0000-4000-8000-000000000004' and target_key = 'entropi'),
  'a1c00000-0000-4000-8000-000000000007'::uuid,
  'a deleted note''s links go to the oldest note left with its title'
);

-- A deleted topic takes its links along.
reset role;
delete from public.topics where id = 'd1c00000-0000-4000-8000-000000000001';
set local role authenticated;
select is(
  (select count(*)::integer from public.note_links where target_kind = 'topic' and source_note_id = 'a1c00000-0000-4000-8000-000000000001'),
  0,
  'a deleted row''s links go with it'
);

-- ---------------------------------------------------------------------------
-- 5. Tags, kind, archive
-- ---------------------------------------------------------------------------
insert into public.notes (id, user_id, title, body, kind, tags) values
  ('a1c00000-0000-4000-8000-000000000010', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Kavram', '', 'concept',
   array['#Formül', ' formül ', 'sınav   haftası', '', '##', 'FORMÜL']);
select is(
  (select tags from public.notes where id = 'a1c00000-0000-4000-8000-000000000010'),
  array['Formül', 'sınav-haftası'],
  'tags are tidied: no #, spaces as -, each once'
);
select throws_ok(
  $$ update public.notes set tags = array[repeat('x', 41)] where id = 'a1c00000-0000-4000-8000-000000000010' $$,
  '23514', null, 'a tag is at most 40 characters'
);
select throws_ok(
  $$ update public.notes set tags = (select array_agg('t' || g) from generate_series(1, 21) g) where id = 'a1c00000-0000-4000-8000-000000000010' $$,
  '23514', null, 'a note has at most 20 tags'
);
select throws_ok(
  $$ update public.notes set kind = 'nonsense' where id = 'a1c00000-0000-4000-8000-000000000010' $$,
  '23514', null, 'a kind is one the app knows'
);
update public.notes set kind = 'feynman', archived_at = now() where id = 'a1c00000-0000-4000-8000-000000000010';
select is(
  (select kind || '/' || (archived_at is not null)::text from public.notes where id = 'a1c00000-0000-4000-8000-000000000010'),
  'feynman/true',
  'the student changes a note''s kind and puts it away'
);

-- ---------------------------------------------------------------------------
-- 6. The day's note
-- ---------------------------------------------------------------------------
select isnt(public.ensure_daily_note('2026-11-01', E'## Bugün\n'), null, 'the day''s note is written');
select is(
  public.ensure_daily_note('2026-11-01', 'başka şablon'),
  (select id from public.notes where daily_date = '2026-11-01'),
  'and found again, not written twice'
);
select is(
  (select title || '|' || body || '|' || kind || '|' || coalesce(course_id::text, 'genel')
     from public.notes where daily_date = '2026-11-01'),
  E'2026-11-01|## Bugün\n|daily|genel',
  'named by its day, kept with the first template, in Genel'
);
update public.notes set title = 'Başka ad', course_id = 'c1c00000-0000-4000-8000-00000000000a' where daily_date = '2026-11-01';
select is(
  (select title || '|' || coalesce(course_id::text, 'genel') from public.notes where daily_date = '2026-11-01'),
  '2026-11-01|genel',
  'a daily note keeps its day''s name and sits nowhere'
);
select throws_ok(
  $$ update public.notes set kind = 'general' where daily_date = '2026-11-01' $$,
  '23514', null, 'a daily note stays one'
);
select throws_ok(
  $$ update public.notes set kind = 'daily' where id = 'a1c00000-0000-4000-8000-000000000010' $$,
  '23514', null, 'and another note never becomes one'
);
select throws_ok(
  $$ select public.ensure_daily_note('1999-12-31') $$,
  '22023', null, 'a day out of range is refused'
);

-- ---------------------------------------------------------------------------
-- 7. The student's alone
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.note_links (user_id, source_note_id, position, target_kind, target_text, target_key)
     values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'a1c00000-0000-4000-8000-000000000001', 9, 'note', 'x', 'x') $$,
  '42501', null, 'links are written only by the notes themselves'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000c2","role":"authenticated"}';
select is((select count(*)::integer from public.note_links), 0, 'another student sees none of the links');
select isnt(public.ensure_daily_note('2026-11-01'), null, 'another student opens the same day');
reset role;
select is(
  (select count(distinct user_id)::integer from public.notes where daily_date = '2026-11-01'),
  2,
  'and gets a note of their own'
);
set local role authenticated;
insert into public.notes (id, user_id, title, body) values
  ('b1c00000-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000c2', 'B notu', '[[Carnot özeti]] [[ENTROPİ ve düzensizlik]]');
select is(
  (select count(*)::integer from public.note_links where source_note_id = 'b1c00000-0000-4000-8000-000000000001' and target_note_id is not null),
  0,
  'a title is looked for among the student''s own notes only'
);

select * from finish();
rollback;
