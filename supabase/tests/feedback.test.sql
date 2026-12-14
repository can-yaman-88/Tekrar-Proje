-- Geri bildirim: a student's notes from "Bir şey mi ters gitti?".
-- Run with: npx supabase test db
--
-- Proves that a student can send a note in their own name only, reads only
-- their own notes, cannot change or delete one once sent, and that empty
-- notes are refused.
begin;
select plan(7);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000040a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'geri-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000040b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'geri-b@tekrar.test', 'x', now(), now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000040a1","role":"authenticated"}';

select lives_ok(
  $$insert into public.feedback (message, page) values ('Kaydet düğmesi çalışmıyor', '/ayarlar')$$,
  'a student sends a note'
);

select is(
  (select user_id from public.feedback where message = 'Kaydet düğmesi çalışmıyor'),
  'aaaaaaaa-0000-4000-8000-0000000040a1'::uuid,
  'the note is in their own name'
);

select throws_ok(
  $$insert into public.feedback (user_id, message) values ('bbbbbbbb-0000-4000-8000-0000000040b2', 'başkası adına')$$,
  '42501',
  null,
  'a note cannot be sent in another student''s name'
);

select throws_ok(
  $$insert into public.feedback (message) values ('  ')$$,
  '23514',
  null,
  'an empty note is refused'
);

select throws_ok(
  $$update public.feedback set message = 'değişti'$$,
  '42501',
  null,
  'a sent note cannot be changed'
);

select throws_ok(
  $$delete from public.feedback$$,
  '42501',
  null,
  'a sent note cannot be deleted'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000040b2","role":"authenticated"}';

select is(
  (select count(*) from public.feedback)::int,
  0,
  'another student does not see the note'
);

select * from finish();
rollback;
