-- Security report R-11: registering a file at another student's path gets
-- the same answer whether their file exists or not.
-- Run with: npx supabase test db
begin;
select plan(4);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000011a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kahin-a@tekrar.test', 'x', now(), now(), now()),
  ('aaaaaaaa-0000-4000-8000-0000000011b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kahin-b@tekrar.test', 'x', now(), now(), now());

insert into storage.objects (bucket_id, name, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000011b2/var.pdf', '{"size": 100, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000011a1/benim.pdf', '{"size": 100, "mimetype": "application/pdf"}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000011a1","role":"authenticated"}';

select throws_ok(
  $$insert into public.attachments (user_id, kind, title, storage_path, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-0000000011a1', 'file', 'x', 'aaaaaaaa-0000-4000-8000-0000000011b2/var.pdf', 'application/pdf', 1)$$,
  '23514', 'Dosya yolu bu hesabın klasöründe değil.', 'B''s existing file: refused as not yours');
select throws_ok(
  $$insert into public.attachments (user_id, kind, title, storage_path, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-0000000011a1', 'file', 'x', 'aaaaaaaa-0000-4000-8000-0000000011b2/yok.pdf', 'application/pdf', 1)$$,
  '23514', 'Dosya yolu bu hesabın klasöründe değil.', 'a missing file in B''s folder: the very same answer');
select throws_ok(
  $$insert into public.attachments (user_id, kind, title, storage_path, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-0000000011a1', 'file', 'x', 'aaaaaaaa-0000-4000-8000-0000000011a1/yok.pdf', 'application/pdf', 1)$$,
  '23503', null, 'in one''s own folder, a missing file is still "not uploaded yet"');
select lives_ok(
  $$insert into public.attachments (user_id, kind, title, storage_path, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-0000000011a1', 'file', 'Benim', 'aaaaaaaa-0000-4000-8000-0000000011a1/benim.pdf', 'application/pdf', 1)$$,
  'one''s own uploaded file registers');

reset role;
select * from finish();
rollback;
