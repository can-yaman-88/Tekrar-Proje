-- Security report R-04: a student cannot write a storage path that climbs out
-- of their own folder (the Edge Functions download these with the service role).
-- Run with: npx supabase test db
begin;
select plan(11);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000004a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'yol-a@tekrar.test', 'x', now(), now(), now());

insert into public.daily_logs (id, user_id, log_date, raw_text) values
  ('f0000000-0000-4000-8000-0000000004a1', 'aaaaaaaa-0000-4000-8000-0000000004a1', '2030-02-01', 'ödev ekte');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

-- The paths the app writes are fine.
select lives_ok(
  $$insert into public.syllabus_uploads (user_id, storage_path, original_filename)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'aaaaaaaa-0000-4000-8000-0000000004a1/3f2b8c1e.pdf', 'izlence.pdf')$$,
  'an ordinary syllabus path is accepted'
);
select lives_ok(
  $$insert into public.daily_log_attachments (user_id, daily_log_id, storage_path, original_filename, mime_type, size_bytes)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'f0000000-0000-4000-8000-0000000004a1',
            'aaaaaaaa-0000-4000-8000-0000000004a1/9a8b7c6d.png', 'odev.png', 'image/png', 100)$$,
  'an ordinary check-in path is accepted'
);

-- What the report tried: another student's file, or another bucket.
select throws_ok(
  $$insert into public.syllabus_uploads (user_id, storage_path, original_filename)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'aaaaaaaa-0000-4000-8000-0000000004a1/../bbbbbbbb-0000-4000-8000-000000000002/t.pdf', 't.pdf')$$,
  '23514', null, 'a syllabus path with ".." is refused'
);
select throws_ok(
  $$insert into public.syllabus_uploads (user_id, storage_path, original_filename)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'aaaaaaaa-0000-4000-8000-0000000004a1/%2e%2e/bbbbbbbb/t.pdf', 't.pdf')$$,
  '23514', null, 'a percent-encoded ".." is refused'
);
select throws_ok(
  $$insert into public.daily_log_attachments (user_id, daily_log_id, storage_path, original_filename, mime_type, size_bytes)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'f0000000-0000-4000-8000-0000000004a1',
            'aaaaaaaa-0000-4000-8000-0000000004a1/../../attachments/bbbbbbbb/x.pdf', 'x.pdf', 'application/pdf', 100)$$,
  '23514', null, 'a check-in path into another bucket is refused'
);
select throws_ok(
  $$insert into public.daily_log_attachments (user_id, daily_log_id, storage_path, original_filename, mime_type, size_bytes)
    values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'f0000000-0000-4000-8000-0000000004a1',
            'aaaaaaaa-0000-4000-8000-0000000004a1/a\..\b.pdf', 'x.pdf', 'application/pdf', 100)$$,
  '23514', null, 'a backslash path is refused'
);

reset role;

select ok(public.storage_path_is_safe('u/inputs/x.jpg'), 'nested folders are fine');
select ok(not public.storage_path_is_safe('u/./x.pdf'), 'a "." part is refused');
select ok(not public.storage_path_is_safe('u//x.pdf'), 'an empty part is refused');
select ok(not public.storage_path_is_safe('u/..'), 'a trailing ".." is refused');
select ok(not public.storage_path_is_safe(null), 'no path is not a safe path');

select * from finish();
rollback;
