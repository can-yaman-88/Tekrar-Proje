-- Security report R-18: the browser can no longer write server-owned
-- columns of profiles, nor pre-fill server fields of a check-in or syllabus.
-- Run with: npx supabase test db
begin;
select plan(7);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('aaaaaaaa-0000-4000-8000-0000000018a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'sutun-a@tekrar.test', 'x', now(), now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000018a1","role":"authenticated"}';

select lives_ok(
  $$update public.profiles set display_name = 'Asil', timezone = 'Europe/Istanbul' where id = 'aaaaaaaa-0000-4000-8000-0000000018a1'$$,
  'the student still edits their own settings');
select throws_ok(
  $$update public.profiles set llm_key_set_at = now(), llm_key_hint = 'sk-x' where id = 'aaaaaaaa-0000-4000-8000-0000000018a1'$$,
  '42501', null, 'the "key saved" marker is the server''s');
select throws_ok(
  $$update public.profiles set review_push_sent_on = current_date where id = 'aaaaaaaa-0000-4000-8000-0000000018a1'$$,
  '42501', null, 'so is the push job''s last day');

select lives_ok(
  $$insert into public.daily_logs (user_id, log_date, raw_text) values ('aaaaaaaa-0000-4000-8000-0000000018a1', current_date, 'bugün iki saat çalıştım')$$,
  'a plain check-in is accepted');
select throws_ok(
  $$insert into public.daily_logs (user_id, log_date, raw_text, capacity_free_from, capacity_free_until)
    values ('aaaaaaaa-0000-4000-8000-0000000018a1', current_date, 'kapasite', current_date, current_date + 30)$$,
  '42501', null, 'a check-in cannot arrive with a capacity waiver already set');
select throws_ok(
  $$insert into public.daily_logs (user_id, log_date, raw_text, actor)
    values ('aaaaaaaa-0000-4000-8000-0000000018a1', current_date, 'ben claude', 'claude_chat')$$,
  '42501', null, 'nor claim another author');
select throws_ok(
  $$insert into public.syllabus_uploads (user_id, storage_path, original_filename, error_message)
    values ('aaaaaaaa-0000-4000-8000-0000000018a1', 'aaaaaaaa-0000-4000-8000-0000000018a1/x.pdf', 'x.pdf', 'sahte')$$,
  '42501', null, 'a syllabus upload cannot carry a server error message');

reset role;
select * from finish();
rollback;
