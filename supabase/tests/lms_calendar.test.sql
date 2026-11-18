-- Okul radarı through Moodle's calendar link: kept in the same Vault secret as
-- the key, server only, only the site's own export address, and a switch
-- between the two ways unmatches the courses (their numbers differ).
-- Run with: npx supabase test db
begin;
select plan(14);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000002a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'lms-cal-a@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code) values
  ('c2a00000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'Fizik II', 'PHYS 102');

-- First through the key, one course matched by Moodle's id.
select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr', '0123456789abcdef0123456789abcdef');
update public.lms_links set courses = '[{"id":7,"shortname":"PHYS 102","fullname":"Physics II"}]'
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1';
update public.courses set lms_course_id = 7 where id = 'c2a00000-0000-4000-8000-00000000000a';

select is(
  (select source from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1'),
  'app',
  'a key marks the connection as the app''s'
);

-- ---------------------------------------------------------------------------
-- 1. The calendar link in, from the server only.
-- ---------------------------------------------------------------------------
select public.set_lms_calendar(
  'aaaaaaaa-0000-4000-8000-0000000002a1',
  'https://lms.okul.edu.tr',
  'https://lms.okul.edu.tr/calendar/export_execute.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333&preset_what=all&preset_time=recentupcoming',
  42,
  'Okul LMS'
);

select is(
  (select row(source, token_hint, lms_user_id, site_name, courses)::text from public.lms_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1'),
  row('calendar', '3333', 42::bigint, 'Okul LMS', '[]'::jsonb)::text,
  'the row says calendar, shows only the end of the authtoken, and drops the key''s course list'
);
select is(
  (select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000002a1') ->> 'calendar_url'),
  'https://lms.okul.edu.tr/calendar/export_execute.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333&preset_what=all&preset_time=recentupcoming',
  'the server reads the calendar link back from Vault'
);
select is(
  (select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000002a1') ->> 'token'),
  null,
  'and the old key is gone from it'
);
select is(
  (select lms_course_id from public.courses where id = 'c2a00000-0000-4000-8000-00000000000a'),
  null,
  'a course matched by Moodle''s id is unmatched: the calendar numbers courses differently'
);

select throws_ok(
  $$select public.set_lms_calendar('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr',
      'https://evil.example.com/calendar/export_execute.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333')$$,
  '22023',
  null,
  'a link to another site is refused'
);
select throws_ok(
  $$select public.set_lms_calendar('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr',
      'https://lms.okul.edu.tr/login/index.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333')$$,
  '22023',
  null,
  'so is any page but the calendar export'
);
select throws_ok(
  $$select public.set_lms_calendar('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr',
      'https://lms.okul.edu.tr/calendar/export_execute.php?userid=42&preset_what=all')$$,
  '22023',
  null,
  'and a link without its authtoken'
);

-- Matched through the calendar, connected again with a fresh link: the match stays.
update public.lms_links set courses = '[{"id":1099511627999,"shortname":"PHYS 102","fullname":"PHYS 102"}]'
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1';
update public.courses set lms_course_id = 1099511627999 where id = 'c2a00000-0000-4000-8000-00000000000a';
select public.set_lms_calendar(
  'aaaaaaaa-0000-4000-8000-0000000002a1',
  'https://lms.okul.edu.tr',
  'https://lms.okul.edu.tr/calendar/export_execute.php?userid=42&authtoken=9999bbbbccccddddeeeeffff0000111122224444'
);
select is(
  (select row(l.token_hint, l.site_name, jsonb_array_length(l.courses), c.lms_course_id)::text
     from public.lms_links l, public.courses c
    where l.user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1' and c.id = 'c2a00000-0000-4000-8000-00000000000a'),
  row('4444', 'Okul LMS', 1, 1099511627999::bigint)::text,
  'a new calendar link of the same site keeps its course list, its matches and the site''s name'
);

-- ---------------------------------------------------------------------------
-- 2. Not from the app.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002a1","role":"authenticated"}';

select throws_ok(
  $$select public.set_lms_calendar('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr',
      'https://lms.okul.edu.tr/calendar/export_execute.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333')$$,
  '42501',
  null,
  'the app cannot store a calendar link without the server reading it first'
);
select is(
  (select source from public.lms_links),
  'calendar',
  'the student sees how the radar reads'
);

-- "Bağlantıyı kes" takes the calendar link out of Vault too.
select public.clear_lms_credentials(false);

reset role;
select is(
  (select public.read_lms_credentials('aaaaaaaa-0000-4000-8000-0000000002a1') ->> 'calendar_url'),
  null,
  'disconnecting removes the calendar link'
);

-- ---------------------------------------------------------------------------
-- 3. Back to the key.
-- ---------------------------------------------------------------------------
select public.set_lms_credentials('aaaaaaaa-0000-4000-8000-0000000002a1', 'https://lms.okul.edu.tr', '0123456789abcdef0123456789abcdef');
select is(
  (select row(l.source, jsonb_array_length(l.courses))::text from public.lms_links l where l.user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1'),
  row('app', 0)::text,
  'a key after a calendar link starts a fresh course list'
);
select is(
  (select lms_course_id from public.courses where id = 'c2a00000-0000-4000-8000-00000000000a'),
  null,
  'and unmatches the calendar''s courses'
);

select * from finish();
rollback;
