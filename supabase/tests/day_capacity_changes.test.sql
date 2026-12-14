-- Güne özel bütçe ve geri alınan kapasite muafiyeti (hata raporu H6).
-- Run with: npx supabase test db
--
-- Proves that a student writes a day's budget in their own name only, sees
-- only their own rows, cannot pin a row on a report (only check-ins do that,
-- through the service role), cannot change or delete a row once written, and
-- that out-of-range minutes and minutes on an 'unwaive' row are refused.
begin;
select plan(9);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000060a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'butce-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000060b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'butce-b@tekrar.test', 'x', now(), now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000060a1","role":"authenticated"}';

select lives_ok(
  $$insert into public.day_capacity_changes (day, kind, minutes) values ('2026-12-17', 'budget', 60)$$,
  'a student sets a day''s own budget'
);

select is(
  (select user_id from public.day_capacity_changes where day = '2026-12-17'),
  'aaaaaaaa-0000-4000-8000-0000000060a1'::uuid,
  'the budget is in their own name'
);

select lives_ok(
  $$insert into public.day_capacity_changes (day, kind, minutes) values ('2026-12-17', 'budget', null)$$,
  'a budget can be set back to the weekday''s usual number'
);

select throws_ok(
  $$insert into public.day_capacity_changes (user_id, day, kind, minutes)
    values ('bbbbbbbb-0000-4000-8000-0000000060b2', '2026-12-18', 'budget', 60)$$,
  '42501',
  null,
  'a budget cannot be written in another student''s name'
);

select throws_ok(
  $$insert into public.day_capacity_changes (day, kind, minutes, daily_log_id)
    values ('2026-12-18', 'budget', 60, gen_random_uuid())$$,
  '42501',
  null,
  'the web cannot pin a row on a report'
);

select throws_ok(
  $$insert into public.day_capacity_changes (day, kind, minutes) values ('2026-12-18', 'budget', 601)$$,
  '23514',
  null,
  'more than 600 minutes a day is refused'
);

select throws_ok(
  $$insert into public.day_capacity_changes (day, kind, minutes) values ('2026-12-18', 'unwaive', 30)$$,
  '23514',
  null,
  'taking a waiver back carries no minutes'
);

select throws_ok(
  $$delete from public.day_capacity_changes$$,
  '42501',
  null,
  'a written row is not deleted; a newer row overrides it'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000060b2","role":"authenticated"}';

select is(
  (select count(*) from public.day_capacity_changes)::int,
  0,
  'another student does not see the budget'
);

select * from finish();
rollback;
