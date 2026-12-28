-- A check-in with files waits for the student's yes (R-09).
-- Run with: npx supabase test db
--
-- Proves that the waiting list is the server's to write and only its owner's
-- to read; that what the model read is not handed to the browser; that a list
-- belongs to its owner's report and goes with it.
begin;
select plan(10);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-000000003101', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'onay-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000003102', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'onay-b@tekrar.test', 'x', now(), now(), now());

insert into public.daily_logs (id, user_id, log_date, raw_text) values
  ('10310000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000003101', '2026-12-28', 'Ödevi bitirdim, dosyası ekte.'),
  ('10310000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000003102', '2026-12-28', 'B raporu');

select lives_ok(
  $$ insert into public.checkin_previews (daily_log_id, user_id, llm_model, extraction, preview) values
     ('10310000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000003101', 'model', '{"summary": "gizli"}', '{"summary": "liste"}'),
     ('10310000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000003102', 'model', '{}', '{}') $$,
  'the server keeps a list for a report');
select throws_ok(
  $$ update public.checkin_previews set user_id = 'bbbbbbbb-0000-4000-8000-000000003102' where daily_log_id = '10310000-0000-4000-8000-0000000000a1' $$,
  '23503', NULL, 'a list belongs to its report''s owner');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000003101","role":"authenticated"}';
select is((select array_agg(preview ->> 'summary') from public.checkin_previews), array['liste'], 'a student reads their own list only');
select throws_ok($$ select extraction from public.checkin_previews $$, '42501', NULL, 'what the model read stays on the server');
select throws_ok(
  $$ insert into public.checkin_previews (daily_log_id, user_id, llm_model, extraction, preview)
     values ('10310000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000003101', 'x', '{}', '{}') $$,
  '42501', NULL, 'a browser cannot write a list to approve');
select throws_ok($$ update public.checkin_previews set preview = '{}' $$, '42501', NULL, 'nor change one');
select throws_ok($$ delete from public.checkin_previews $$, '42501', NULL, 'nor delete one by itself');
select lives_ok($$ select public.delete_daily_checkin('10310000-0000-4000-8000-0000000000a1', false) $$, 'giving up deletes the report');
reset role;
select is((select count(*)::int from public.checkin_previews where user_id = 'aaaaaaaa-0000-4000-8000-000000003101'), 0, 'and its list goes with it');

set local role anon;
select throws_ok($$ select preview from public.checkin_previews $$, '42501', NULL, 'nobody signed out reads one');
reset role;

select * from finish();
rollback;
