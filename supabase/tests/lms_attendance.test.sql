-- Okul radarı: attendance sessions are off until the student turns them on,
-- and that switch is the only thing on the connection row they may change.
-- Run with: npx supabase test db
begin;
select plan(6);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000003a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lms-att-a@tekrar.test', 'x', now(), now(), now()),
  ('aaaaaaaa-0000-4000-8000-0000000003b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lms-att-b@tekrar.test', 'x', now(), now(), now());

select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000003a1', 'https://lms.okul.edu.tr', '0123456789abcdef0123456789abcdef');
select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000003b1', 'https://lms.okul.edu.tr', 'fedcba9876543210fedcba9876543210');

select is(
  (select show_attendance from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000003a1'),
  false,
  'attendance sessions are left out by default'
);

set local role authenticated;
set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-4000-8000-0000000003a1", "role": "authenticated"}';

select lives_ok(
  $$update public.lms_links set show_attendance = true where user_id = 'aaaaaaaa-0000-4000-8000-0000000003a1'$$,
  'the student turns them on'
);
select is(
  (select show_attendance from public.lms_links),
  true,
  'and the switch stays'
);
select throws_ok(
  $$update public.lms_links set last_sync_error = null, show_attendance = false$$,
  '42501',
  null,
  'nothing else on the row is theirs to change'
);
-- Another student's row is out of sight, so the update finds nothing.
update public.lms_links set show_attendance = true where user_id = 'aaaaaaaa-0000-4000-8000-0000000003b1';

reset role;
select is(
  (select show_attendance from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000003b1'),
  false,
  'nor another student''s switch'
);
select is(
  (select site_url from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000003a1'),
  'https://lms.okul.edu.tr',
  'the connection itself is untouched'
);

select * from finish();
rollback;
