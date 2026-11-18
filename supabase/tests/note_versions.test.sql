-- Not merkezi, stage 2: a note's earlier versions.
-- Run with: npx supabase test db
--
-- Proves that the first save after a pause keeps how the note stood, that
-- saves within ten minutes keep nothing more, that an empty note leaves
-- nothing, that a rename rewriting another note always leaves a version
-- there, that a version comes back (and the note as it stood is kept first),
-- that a change made on the student's word always leaves one, that a note
-- keeps its newest 50, and that versions are the student's alone.
begin;
select plan(20);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'versions-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'versions-b@tekrar.test', 'x', now(), now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';

insert into public.notes (id, user_id, title, body) values
  ('e1d00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Carnot', 'İlk hali'),
  ('e1d00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Bağlayan', 'Bkz. [[Carnot]] ve [[Carnot|verim]]'),
  ('e1d00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Boş', '');

-- ---------------------------------------------------------------------------
-- 1. The student's own writing
-- ---------------------------------------------------------------------------
update public.notes set body = 'İkinci hali' where id = 'e1d00000-0000-4000-8000-000000000001';
select is(
  (select array_agg(concat_ws('/', title, body, reason)) from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001'),
  array['Carnot/İlk hali/edit'],
  'the first save keeps how the note stood before it'
);

update public.notes set body = 'Üçüncü hali' where id = 'e1d00000-0000-4000-8000-000000000001';
update public.notes set title = 'Carnot Çevrimi' where id = 'e1d00000-0000-4000-8000-000000000003';
select is(
  (select count(*)::integer from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001'),
  1,
  'saves within ten minutes of a version keep nothing more'
);
select is(
  (select count(*)::integer from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000003'),
  0,
  'an empty note leaves no version'
);

reset role;
update public.note_snapshots set created_at = now() - interval '11 minutes'
 where note_id = 'e1d00000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';

update public.notes set body = 'Dördüncü hali' where id = 'e1d00000-0000-4000-8000-000000000001';
select is(
  (select body from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001' order by created_at desc limit 1),
  'Üçüncü hali',
  'ten minutes on, the next save keeps a version again'
);

update public.notes set starred_at = now() where id = 'e1d00000-0000-4000-8000-000000000001';
select is(
  (select count(*)::integer from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001'),
  2,
  'a star (no change of title or text) keeps nothing'
);

-- ---------------------------------------------------------------------------
-- 2. A rename rewrites the notes that link to it, each with a version
-- ---------------------------------------------------------------------------
update public.notes set body = 'Bkz. [[Carnot]] ve [[Carnot|verim]] (yeni)' where id = 'e1d00000-0000-4000-8000-000000000002';
update public.notes set title = 'Carnot Döngüsü' where id = 'e1d00000-0000-4000-8000-000000000001';
select is(
  (select body from public.notes where id = 'e1d00000-0000-4000-8000-000000000002'),
  'Bkz. [[Carnot Döngüsü]] ve [[Carnot Döngüsü|verim]] (yeni)',
  'renaming a note rewrites the links to it'
);
select is(
  (select array_agg(reason order by created_at, reason) from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000002'),
  array['edit', 'rename'],
  'the rewrite leaves a version, even minutes after the last one'
);
select is(
  (select body from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000002' and reason = 'rename'),
  'Bkz. [[Carnot]] ve [[Carnot|verim]] (yeni)',
  'the version is the text as the student left it'
);
select is(current_setting('tekrar.note_change', true), '', 'the reason does not outlive the rewrite');

-- ---------------------------------------------------------------------------
-- 3. Bringing a version back
-- ---------------------------------------------------------------------------
select is(
  public.restore_note_snapshot((
    select id from public.note_snapshots
     where note_id = 'e1d00000-0000-4000-8000-000000000001' and body = 'İlk hali'
  )),
  'e1d00000-0000-4000-8000-000000000001'::uuid,
  'restore answers with the note'
);
select is(
  (select concat_ws('/', title, body) from public.notes where id = 'e1d00000-0000-4000-8000-000000000001'),
  'Carnot/İlk hali',
  'the version''s title and text come back'
);
select is(
  (select concat_ws('/', title, body, reason) from public.note_snapshots
    where note_id = 'e1d00000-0000-4000-8000-000000000001' and reason = 'restore'),
  'Carnot Döngüsü/Dördüncü hali/restore',
  'the note as it stood is kept first, so the restore can be undone'
);
select is(
  (select body from public.notes where id = 'e1d00000-0000-4000-8000-000000000002'),
  'Bkz. [[Carnot]] ve [[Carnot|verim]] (yeni)',
  'its old title comes back in the notes that link to it too'
);

-- ---------------------------------------------------------------------------
-- 4. Changes made on the student's word
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select public.write_note_body('e1d00000-0000-4000-8000-000000000001', 'Düzeltilmiş hali', 'assistant') $$,
  'write_note_body writes the text'
);
select is(
  (select reason from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001' and body = 'İlk hali' and reason = 'assistant'),
  'assistant',
  'an accepted correction always leaves a version'
);
select throws_ok(
  $$ select public.write_note_body('e1d00000-0000-4000-8000-000000000001', 'x', 'edit') $$,
  '22023',
  NULL,
  'only the reasons made for the student are taken'
);

-- ---------------------------------------------------------------------------
-- 5. The newest 50
-- ---------------------------------------------------------------------------
do $$
begin
  for i in 1..55 loop
    perform public.write_note_body('e1d00000-0000-4000-8000-000000000001', 'Sürüm ' || i, 'tasks');
  end loop;
end;
$$;
select is(
  (select count(*)::integer from public.note_snapshots where note_id = 'e1d00000-0000-4000-8000-000000000001'),
  50,
  'a note keeps its newest 50 versions'
);

-- ---------------------------------------------------------------------------
-- 6. The student's alone
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.note_snapshots (user_id, note_id, title, body)
     values ('aaaaaaaa-0000-4000-8000-0000000000d1', 'e1d00000-0000-4000-8000-000000000001', 'x', 'y') $$,
  '42501',
  NULL,
  'versions are written only by the notes'' trigger'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000d2","role":"authenticated"}';
select is((select count(*)::integer from public.note_snapshots), 0, 'another student sees no version');
select throws_ok(
  $$ select public.restore_note_snapshot((select id from public.note_snapshots limit 1)) $$,
  'P0002',
  NULL,
  'nor brings one back'
);

select * from finish();
rollback;
