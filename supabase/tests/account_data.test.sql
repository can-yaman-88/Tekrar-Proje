-- A student's own data: export_my_data, account_storage_objects and the
-- Vault clean-up when the account is closed.
-- Run with: npx supabase test db
--
-- Proves that the export lists and returns only the student's own rows, that
-- strangers cannot call it, that only the server can list a student's files,
-- and that deleting the user takes their rows and their Vault secrets with
-- it while another student's stay.
begin;
select plan(13);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('d5100000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'veri-a@tekrar.test', 'x', now(), now(), now()),
  ('d5100000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'veri-b@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('d5110000-0000-4000-8000-000000000001', 'd5100000-0000-4000-8000-0000000000a1', 'A sohbeti'),
  ('d5110000-0000-4000-8000-000000000002', 'd5100000-0000-4000-8000-0000000000b2', 'B sohbeti');

insert into storage.objects (bucket_id, name, metadata) values
  ('attachments', 'd5100000-0000-4000-8000-0000000000a1/notlar/a.pdf', '{"size": 1}'),
  ('assistant-files', 'd5100000-0000-4000-8000-0000000000a1/b.png', '{"size": 1}'),
  ('attachments', 'd5100000-0000-4000-8000-0000000000b2/c.pdf', '{"size": 1}');

select vault.create_secret('sk-a', public.llm_key_secret_name('d5100000-0000-4000-8000-0000000000a1'), 'test');
select vault.create_secret('lms-a', public.lms_secret_name('d5100000-0000-4000-8000-0000000000a1'), 'test');
select vault.create_secret('sk-b', public.llm_key_secret_name('d5100000-0000-4000-8000-0000000000b2'), 'test');

-- ---------------------------------------------------------------------------
-- Export, as student A
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"d5100000-0000-4000-8000-0000000000a1","role":"authenticated"}';

select ok(
  public.export_my_data() ? 'assistant_threads' and public.export_my_data() ? 'profiles',
  'the table list names the student''s tables'
);

select is(
  jsonb_array_length(public.export_my_data('assistant_threads')),
  1,
  'a table holds only the student''s own rows'
);

select is(
  public.export_my_data('assistant_threads') -> 0 ->> 'title',
  'A sohbeti',
  'and the row comes whole'
);

select is(
  public.export_my_data('profiles') -> 0 ->> 'id',
  'd5100000-0000-4000-8000-0000000000a1',
  'the profile is the student''s own'
);

select throws_ok(
  $$select public.export_my_data('pg_authid')$$,
  '22023',
  null,
  'nothing outside the student''s tables can be asked for'
);

select throws_ok(
  $$select public.account_storage_objects('d5100000-0000-4000-8000-0000000000b2')$$,
  '42501',
  null,
  'a student cannot list anyone''s files'
);

reset role;
set local role anon;
select throws_ok(
  $$select public.export_my_data()$$,
  '42501',
  null,
  'a stranger cannot export anything'
);

-- ---------------------------------------------------------------------------
-- The server's view of the files, and closing the account
-- ---------------------------------------------------------------------------
reset role;

select results_eq(
  $$select bucket, path from public.account_storage_objects('d5100000-0000-4000-8000-0000000000a1')$$,
  $$values ('assistant-files'::text, 'd5100000-0000-4000-8000-0000000000a1/b.png'::text),
           ('attachments'::text, 'd5100000-0000-4000-8000-0000000000a1/notlar/a.pdf'::text)$$,
  'the server lists every file in the student''s folders and no one else''s'
);

delete from auth.users where id = 'd5100000-0000-4000-8000-0000000000a1';

select is(
  (select count(*)::int from public.profiles where id = 'd5100000-0000-4000-8000-0000000000a1'),
  0,
  'deleting the user takes the profile'
);

select is(
  (select count(*)::int from public.assistant_threads where user_id = 'd5100000-0000-4000-8000-0000000000a1'),
  0,
  'and the student''s rows'
);

select is(
  (select count(*)::int from vault.secrets
   where name in (public.llm_key_secret_name('d5100000-0000-4000-8000-0000000000a1'),
                  public.lms_secret_name('d5100000-0000-4000-8000-0000000000a1'))),
  0,
  'and the secrets named after the student'
);

select is(
  (select count(*)::int from vault.secrets where name = public.llm_key_secret_name('d5100000-0000-4000-8000-0000000000b2')),
  1,
  'another student''s secret stays'
);

select is(
  (select count(*)::int from public.assistant_threads where user_id = 'd5100000-0000-4000-8000-0000000000b2'),
  1,
  'and so do their rows'
);

select * from finish();
rollback;
