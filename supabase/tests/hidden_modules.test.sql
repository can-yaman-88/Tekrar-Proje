-- Modül kapatma: the student's list of hidden parts of the app.
-- Run with: npx supabase test db
--
-- Proves that every account starts with nothing hidden, that a student
-- changes their own list but not another student's, and that the list takes
-- only known module names.
begin;
select plan(5);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000030a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'modul-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000030b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'modul-b@tekrar.test', 'x', now(), now(), now());

select is(
  (select hidden_modules from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000030a1'),
  '{}'::text[],
  'a new account hides nothing'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000030a1","role":"authenticated"}';

update public.profiles set hidden_modules = array['mas', 'note_automation']
 where id = 'aaaaaaaa-0000-4000-8000-0000000030a1';
select is(
  (select hidden_modules from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000030a1'),
  array['mas', 'note_automation']::text[],
  'the student hides two modules'
);

select throws_ok(
  $$ update public.profiles set hidden_modules = array['settings']
      where id = 'aaaaaaaa-0000-4000-8000-0000000030a1' $$,
  '23514', NULL, 'only known module names'
);

update public.profiles set hidden_modules = array['cards']
 where id = 'bbbbbbbb-0000-4000-8000-0000000030b2';

reset role;
select is(
  (select hidden_modules from public.profiles where id = 'bbbbbbbb-0000-4000-8000-0000000030b2'),
  '{}'::text[],
  'a student cannot change another student''s list'
);
select is(
  (select hidden_modules from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000030a1'),
  array['mas', 'note_automation']::text[],
  'the student''s own list stays as they set it'
);

select * from finish();
rollback;
