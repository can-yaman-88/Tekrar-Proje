-- Faz 4 pgTAP tests:
--   5.1 class_sessions extensions (nullable course_id, title, kind, attend, valid_from/valid_until,
--       is_lab sync trigger, 'B' tombstone), class_session_exceptions RLS + composite FK,
--       profiles.day_window_start / day_window_end (including overnight 02:30)
--   5.2 google_calendar_links & google_calendar_events RLS, Vault RPCs service_role-only,
--       dirty triggers (exams, tasks, schedule, settings), clear_gcal_credentials preserves shared client,
--       pg_cron 'google-calendar-sync' every 5 minutes
--   7.1 study_session_edits audit log + edit_study_session RPC under OAuth JWT (client_id set),
--       preserved direct UPDATE/DELETE RLS refusal on focus_sessions & task_sessions
--   7.2 mas_undo_batches RLS, revert_mas_change_set atomic rollback + double-revert refusal +
--       glass wall verification (zero study table references)
--   7.4 profiles.quiz_settings validation + authenticated column-level update grant
-- Run with: npx supabase test db
begin;
select plan(41);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser)
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000004a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz4-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000004b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz4-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code)
values
  ('d4a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'Termodinamik', 'ME 202'),
  ('d4a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'Matematik', 'MATH 212'),
  ('d4b20000-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000004b2', 'Fizik', 'PHYS 101');

insert into public.topics (id, user_id, course_id, title, week_number, position)
values
  ('e4a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'd4a10000-0000-4000-8000-000000000001', 'Entropi', 5, 0),
  ('e4a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'd4a10000-0000-4000-8000-000000000002', 'Laplace', 6, 0),
  ('e4b20000-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000004b2', 'd4b20000-0000-4000-8000-000000000001', 'Mekanik', 1, 0);

insert into public.tasks (id, user_id, topic_id, title, type, due_date)
values
  ('f4a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'e4a10000-0000-4000-8000-000000000001', 'Entropi soruları', 'problem_set', current_date),
  ('f4a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'e4a10000-0000-4000-8000-000000000001', 'Grup ödevi', 'problem_set', current_date);

insert into public.tasks (id, user_id, topic_id, parent_task_id, title, type, due_date)
values
  ('f4a10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'e4a10000-0000-4000-8000-000000000001', 'f4a10000-0000-4000-8000-000000000002', 'Grup ödevi · 1. soru', 'problem_set', current_date);

-- ===========================================================================
-- 5.1 Fixed schedule (class_sessions, class_session_exceptions, day_window) (1..9)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

insert into public.class_sessions (id, user_id, course_id, title, kind, weekday, start_time, end_time, attend, valid_from, valid_until)
values
  ('b4a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', null, 'Yüzme antrenmanı', 'training', 1, '18:00', '19:30', true, current_date, current_date + 30),
  ('b4a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'd4a10000-0000-4000-8000-000000000001', null, 'lab', 2, '10:00', '12:00', false, null, null);

-- 1
select ok(
  (select course_id is null and title = 'Yüzme antrenmanı' and kind = 'training' and attend = true and is_lab = false
     from public.class_sessions where id = 'b4a10000-0000-4000-8000-000000000001')
  and (select kind = 'lab' and is_lab = true and attend = false
         from public.class_sessions where id = 'b4a10000-0000-4000-8000-000000000002'),
  'class_sessions supports course-less training blocks, attend=false and auto-syncs is_lab from kind'
);

-- 2
select throws_ok(
  $$ insert into public.class_sessions (user_id, course_id, title, kind, weekday, start_time, end_time)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', null, '   ', 'training', 3, '09:00', '10:00') $$,
  '23514', NULL, 'course-less class_sessions block without title is rejected'
);

-- 3
select throws_ok(
  $$ insert into public.class_sessions (user_id, course_id, title, kind, weekday, start_time, end_time, valid_from, valid_until)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', null, 'İş vardiyası', 'work', 4, '09:00', '12:00', '2026-12-20', '2026-12-10') $$,
  '23514', NULL, 'class_sessions rejects valid_until earlier than valid_from'
);

insert into public.class_session_exceptions (id, user_id, session_id, exception_date, cancelled, note)
values (
  'c4a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000004a1',
  'b4a10000-0000-4000-8000-000000000001',
  current_date + 7,
  true,
  'Resmi tatil'
);

-- 4
select ok(
  (select cancelled = true and note = 'Resmi tatil'
     from public.class_session_exceptions
    where id = 'c4a10000-0000-4000-8000-000000000001'),
  'authenticated user inserts and reads own class_session_exceptions row'
);

-- Switch to Student B
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000004b2","role":"authenticated"}';

-- 5
select is(
  (select count(*)::int from public.class_session_exceptions where id = 'c4a10000-0000-4000-8000-000000000001'),
  0,
  'class_session_exceptions RLS hides Student A rows from Student B'
);

-- 6
select throws_ok(
  $$ insert into public.class_session_exceptions (user_id, session_id, exception_date, cancelled)
     values ('bbbbbbbb-0000-4000-8000-0000000004b2', 'b4a10000-0000-4000-8000-000000000001', current_date + 2, true) $$,
  '23503', NULL, 'class_session_exceptions composite (session_id, user_id) FK blocks cross-user link'
);

-- Switch back to Student A: delete session -> 'B' tombstone + cascade exception
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';
delete from public.class_sessions where id = 'b4a10000-0000-4000-8000-000000000001';

reset role;
-- 7
select ok(
  exists (
    select 1 from public.deleted_code_tombstones
     where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1'
       and kind = 'B'
       and hex8 = 'b4a10000'
  )
  and not exists (
    select 1 from public.class_session_exceptions
     where id = 'c4a10000-0000-4000-8000-000000000001'
  ),
  'deleting class_sessions records B tombstone and cascades class_session_exceptions'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';
update public.profiles
   set day_window_start = '08:00', day_window_end = '02:30'
 where id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

-- 8
select is(
  (select day_window_start || '-' || day_window_end from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000004a1')::text,
  '08:00-02:30'::text,
  'authenticated user updates profiles day_window_start/end including overnight 02:30'
);

-- 9
select throws_ok(
  $$ update public.profiles set day_window_end = '25:00' where id = 'aaaaaaaa-0000-4000-8000-0000000004a1' $$,
  '23514', NULL, 'profiles rejects invalid day_window_end format'
);

-- ===========================================================================
-- 5.2 Google Calendar tables, Vault RPCs (service_role only), dirty triggers & cron (10..19)
-- ===========================================================================
reset role;

-- 10
select ok(
  not has_function_privilege('authenticated', 'public.set_gcal_credentials(uuid, text, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.set_gcal_credentials(uuid, text, text, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.read_gcal_credentials(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.read_gcal_credentials(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.clear_gcal_credentials(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.clear_gcal_credentials(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.kick_off_calendar_sync()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.configure_calendar_sync_cron(text, text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.set_gcal_credentials(uuid, text, text, text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.read_gcal_credentials(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.clear_gcal_credentials(uuid)', 'EXECUTE'),
  'Google Calendar Vault and cron RPCs are granted exclusively to service_role'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

-- 11
select throws_ok(
  $$ select public.set_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000004a1', 'refresh-token-1234567890', 'cal_1', 'Tekrar') $$,
  '42501', NULL, 'authenticated role cannot call set_gcal_credentials'
);

-- 12
select throws_ok(
  $$ select public.read_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000004a1') $$,
  '42501', NULL, 'authenticated role cannot call read_gcal_credentials'
);

-- Student A stores shared Google OAuth client via set_gmail_client (authenticated)
select public.set_gmail_client('9876543210.apps.googleusercontent.com', 'gcal-shared-secret-12345');

reset role;
-- Service stores separate calendar refresh token & reads combined credentials
select public.set_gcal_credentials(
  'aaaaaaaa-0000-4000-8000-0000000004a1',
  'gcal-refresh-token-valid-99999',
  'cal_tekrar_001',
  'Tekrar'
);

insert into public.google_calendar_events (user_id, tekrar_key, google_event_id, payload_hash)
values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'exam:seed', 'gevt_seed_1', 'abc123');

-- 13
select ok(
  (select (creds ->> 'client_id') = '9876543210.apps.googleusercontent.com'
      and (creds ->> 'client_secret') = 'gcal-shared-secret-12345'
      and (creds ->> 'refresh_token') = 'gcal-refresh-token-valid-99999'
     from (select public.read_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000004a1') as creds) s)
  and (select connected_at is not null and calendar_id = 'cal_tekrar_001'
         from public.google_calendar_links
        where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1'),
  'Vault RPCs store separate calendar refresh token and read shared OAuth client without touching MAS tables'
);

-- Student B cannot read Student A's calendar link or event mappings
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000004b2","role":"authenticated"}';

-- 14
select ok(
  (select count(*)::int from public.google_calendar_links) = 0
  and (select count(*)::int from public.google_calendar_events) = 0,
  'google_calendar_links and google_calendar_events RLS isolate rows per user'
);

-- Student A cannot tamper with calendar_id directly (only sync_schedule column is writable)
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

-- 15
select throws_ok(
  $$ update public.google_calendar_links set calendar_id = 'hijack' where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1' $$,
  '42501', NULL, 'authenticated cannot update google_calendar_links.calendar_id directly'
);

-- Dirty trigger on exams
reset role;
update public.google_calendar_links
   set dirty_at = null
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

insert into public.exams (id, user_id, course_id, title, kind, exam_date, start_time, duration_minutes, location)
values (
  '54a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000004a1',
  'd4a10000-0000-4000-8000-000000000001',
  'Vize 1',
  'midterm',
  current_date + 10,
  '10:00',
  90,
  'D-101'
);

-- 16
select ok(
  (select dirty_at is not null from public.google_calendar_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1'),
  'inserting an exam marks connected google_calendar_links.dirty_at'
);

-- Dirty trigger on schedule respects sync_schedule toggle
update public.google_calendar_links
   set dirty_at = null, sync_schedule = false
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

update public.class_sessions
   set location = 'B-102'
 where id = 'b4a10000-0000-4000-8000-000000000002';

select (dirty_at is null) as clean_when_off
  from public.google_calendar_links
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1' \gset

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';
update public.google_calendar_links
   set sync_schedule = true
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

reset role;
select (dirty_at is not null) as dirty_after_toggle
  from public.google_calendar_links
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1' \gset

update public.google_calendar_links
   set dirty_at = null
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

update public.class_sessions
   set location = 'B-105'
 where id = 'b4a10000-0000-4000-8000-000000000002';

-- 17
select ok(
  :'clean_when_off'::boolean
  and :'dirty_after_toggle'::boolean
  and (select dirty_at is not null from public.google_calendar_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1'),
  'schedule dirty trigger fires only when sync_schedule=true and toggling sync_schedule marks dirty'
);

-- clear_gcal_credentials removes calendar refresh token & mappings while keeping shared client_id
select public.clear_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000004a1');

-- 18
select ok(
  (select (creds ->> 'refresh_token') is null
      and (creds ->> 'client_id') = '9876543210.apps.googleusercontent.com'
     from (select public.read_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000004a1') as creds) s)
  and (select count(*)::int from public.google_calendar_events where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1') = 0
  -- the calendar's id stays: connecting again returns to the same calendar (20261230110000)
  and (select connected_at is null and calendar_id is not null
         from public.google_calendar_links where user_id = 'aaaaaaaa-0000-4000-8000-0000000004a1'),
  'clear_gcal_credentials clears calendar token and mappings while preserving the shared Google OAuth client and the calendar id'
);

-- 19
select ok(
  exists (
    select 1 from cron.job
     where jobname = 'google-calendar-sync'
       and schedule = '*/5 * * * *'
       and command = 'select public.kick_off_calendar_sync()'
  ),
  'pg_cron registers google-calendar-sync every 5 minutes'
);

-- ===========================================================================
-- 7.1 Audited edit_study_session + preserved outside-AI RLS lock (20..28)
-- ===========================================================================
insert into public.focus_sessions (id, user_id, client_id, course_id, kind, origin, started_at, ended_at, minutes)
values (
  '14a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000004a1',
  '14a10000-0000-4000-8000-000000000099',
  'd4a10000-0000-4000-8000-000000000001',
  'manual',
  'tekrar',
  now() - interval '3 hours',
  now() - interval '150 minutes',
  30
);

insert into public.task_sessions (id, user_id, task_id, started_at, ended_at, minutes)
values
  ('24a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'f4a10000-0000-4000-8000-000000000001',
   now() - interval '5 hours', now() - interval '260 minutes', 40),
  ('24a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'f4a10000-0000-4000-8000-000000000001',
   now() - interval '10 minutes', null, null);

-- Act as outside AI (OAuth token carrying client_id claim)
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated","client_id":"claude-mcp"}';

delete from public.focus_sessions where id = '14a10000-0000-4000-8000-000000000001';
delete from public.task_sessions where id = '24a10000-0000-4000-8000-000000000001';
update public.task_sessions set minutes = 1 where id = '24a10000-0000-4000-8000-000000000001';

reset role;
-- 20
select ok(
  (select minutes = 30 from public.focus_sessions where id = '14a10000-0000-4000-8000-000000000001')
  and (select minutes = 40 from public.task_sessions where id = '24a10000-0000-4000-8000-000000000001'),
  'outside AI direct UPDATE/DELETE on focus_sessions and task_sessions remains blocked by RLS'
);

-- Under the same outside-AI OAuth JWT, edit_study_session RPC succeeds and writes audit row
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated","client_id":"claude-mcp"}';

select (public.edit_study_session(
  p_source => 'focus_sessions',
  p_session_id => '14a10000-0000-4000-8000-000000000001',
  p_course_id => 'd4a10000-0000-4000-8000-000000000002',
  p_minutes => 45,
  p_actor => 'claude_chat',
  p_note => 'Yanlış ders ve süre düzeltildi'
) ->> 'edit_id') as fs_edit_id \gset

-- 21
select ok(
  (select minutes = 45
      and course_id = 'd4a10000-0000-4000-8000-000000000002'
      and ended_at = started_at + interval '45 minutes'
     from public.focus_sessions where id = '14a10000-0000-4000-8000-000000000001')
  and (select source = 'focus_sessions'
          and actor = 'claude_chat'
          and (before_data ->> 'minutes')::int = 30
          and (after_data ->> 'minutes')::int = 45
          and note = 'Yanlış ders ve süre düzeltildi'
         from public.study_session_edits where id = :'fs_edit_id'::uuid),
  'edit_study_session updates focus_sessions under OAuth JWT and records immutable audit diff'
);

select (public.edit_study_session(
  p_source => 'task_sessions',
  p_session_id => '24a10000-0000-4000-8000-000000000001',
  p_minutes => 50,
  p_actor => 'claude_chat',
  p_note => 'Kronometre süresi güncellendi'
) ->> 'edit_id') as ts_edit_id \gset

-- 22
select ok(
  (select minutes = 50 from public.task_sessions where id = '24a10000-0000-4000-8000-000000000001')
  and (select source = 'task_sessions'
          and (before_data ->> 'minutes')::int = 40
          and (after_data ->> 'minutes')::int = 50
         from public.study_session_edits where id = :'ts_edit_id'::uuid),
  'edit_study_session updates finished task_sessions row and logs before/after diff'
);

-- 23
select throws_ok(
  $$ select public.edit_study_session('task_sessions', '24a10000-0000-4000-8000-000000000002', p_minutes => 20) $$,
  '22023', NULL, 'edit_study_session refuses a running stopwatch session'
);

-- 24
select throws_ok(
  $$ select public.edit_study_session('focus_sessions', '14a10000-0000-4000-8000-000000000001', p_minutes => 0) $$,
  '22023', NULL, 'edit_study_session refuses minutes = 0'
);

-- 25
select throws_ok(
  $$ select public.edit_study_session('focus_sessions', '14a10000-0000-4000-8000-000000000001', p_task_id => 'f4a10000-0000-4000-8000-000000000002') $$,
  '22023', NULL, 'edit_study_session refuses linking a group parent task'
);

-- 26
select throws_ok(
  $$ insert into public.study_session_edits (user_id, source, session_id, actor, before_data, after_data)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'focus_sessions', '14a10000-0000-4000-8000-000000000001', 'student', '{}'::jsonb, '{}'::jsonb) $$,
  '42501', NULL, 'authenticated cannot insert directly into study_session_edits'
);

-- 26b: the student's own web session cannot pass its edit off as Claude's in the audit log
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';
select (public.edit_study_session(
  p_source => 'focus_sessions',
  p_session_id => '14a10000-0000-4000-8000-000000000001',
  p_minutes => 46,
  p_actor => 'claude_chat'
) ->> 'edit_id') as web_edit_id \gset
select is(
  (select actor from public.study_session_edits where id = :'web_edit_id'::uuid),
  'student'::text,
  'a web session edit is logged as student whatever actor it claims'
);

-- Switch to Student B
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000004b2","role":"authenticated"}';

-- 27
select is(
  (select count(*)::int from public.study_session_edits),
  0,
  'study_session_edits RLS hides Student A audit logs from Student B'
);

-- 28
select throws_ok(
  $$ select public.edit_study_session('focus_sessions', '14a10000-0000-4000-8000-000000000001', p_minutes => 15) $$,
  'P0002', NULL, 'Student B cannot edit Student A study session via edit_study_session'
);

-- ===========================================================================
-- 7.2 MAS undo batches & glass-wall-safe revert_mas_change_set (29..33)
-- ===========================================================================
reset role;

insert into public.mas_projects (id, user_id, title)
values ('74a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'Rover Yazılımı');

-- Seed an existing task (already mutated to 'Yeni başlık' / 60 dk), a newly created task,
-- a newly created routine + its spawned task, and a newly created monthly goal + milestone.
insert into public.mas_monthly_goals (id, user_id, project_id, month_date, title, target_total_minutes, status)
values ('84a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', '74a10000-0000-4000-8000-000000000001', '2026-12-01', 'Yeni Aylık Hedef', 300, 'active');

insert into public.mas_weekly_milestones (id, user_id, monthly_goal_id, week_number, week_start, week_end, title, weight_percent, allocated_minutes)
values ('84a10000-0000-4000-8000-000000000011', 'aaaaaaaa-0000-4000-8000-0000000004a1', '84a10000-0000-4000-8000-000000000001', 1, '2026-12-01', '2026-12-07', 'Hafta 1', 100, 300);

insert into public.mas_routines (id, user_id, title, weekdays, start_time, estimated_minutes, consumes_capacity, starts_on)
values ('94a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', 'Sabah koşusu', array[1,3,5]::smallint[], '07:30', 45, false, current_date);

insert into public.mas_tasks (id, user_id, project_id, routine_id, routine_date, title, scheduled_date, estimated_minutes, consumes_capacity, status)
values
  ('64a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1', '74a10000-0000-4000-8000-000000000001', null, null, 'Yeni başlık', current_date, 60, true, 'todo'),
  ('64a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000004a1', '74a10000-0000-4000-8000-000000000001', null, null, 'Yeni eklenen görev', current_date, 30, true, 'todo'),
  ('64a10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000004a1', null, '94a10000-0000-4000-8000-000000000001', current_date, 'Sabah koşusu', current_date, 45, false, 'todo');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

-- 28b: undo snapshots are written by the server only; a forged one would let revert bypass MAS guards
select throws_ok(
  $$ insert into public.mas_undo_batches (user_id, tool_name, label, snapshot)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'mas_change_tasks', 'sahte', '{}'::jsonb) $$,
  '42501', NULL, 'the student cannot write a MAS undo snapshot directly'
);

reset role;
insert into public.mas_undo_batches (id, user_id, actor, tool_name, label, snapshot)
values (
  '34a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000004a1',
  'claude_chat',
  'mas_change_tasks',
  'MAS toplu geri alma testi',
  jsonb_build_object(
    'tasks', jsonb_build_object(
      'createdIds', jsonb_build_array('64a10000-0000-4000-8000-000000000002'),
      'before', jsonb_build_array(
        jsonb_build_object(
          'id', '64a10000-0000-4000-8000-000000000001',
          'project_id', '74a10000-0000-4000-8000-000000000001',
          'page_id', null,
          'milestone_id', null,
          'routine_id', null,
          'routine_date', null,
          'title', 'Özgün başlık',
          'note', 'İlk not',
          'scheduled_date', current_date::text,
          'start_time', null,
          'due_date', null,
          'estimated_minutes', 25,
          'consumes_capacity', true,
          'priority', 1,
          'checklist', '[]'::jsonb,
          'status', 'todo',
          'completed_at', null,
          'source_kind', 'manual'
        )
      )
    ),
    'routines', jsonb_build_object(
      'createdIds', jsonb_build_array('94a10000-0000-4000-8000-000000000001'),
      'before', '[]'::jsonb
    ),
    'goals', jsonb_build_object(
      'createdIds', jsonb_build_array('84a10000-0000-4000-8000-000000000001'),
      'before', '[]'::jsonb
    ),
    'milestones', jsonb_build_object(
      'createdIds', jsonb_build_array('84a10000-0000-4000-8000-000000000011'),
      'before', '[]'::jsonb
    )
  )
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';
select public.revert_mas_change_set('34a10000-0000-4000-8000-000000000001') as revert_out \gset

-- 29
select ok(
  (select title = 'Özgün başlık' and estimated_minutes = 25 and note = 'İlk not'
     from public.mas_tasks where id = '64a10000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.mas_tasks where id = '64a10000-0000-4000-8000-000000000002')
  and not exists (select 1 from public.mas_tasks where id = '64a10000-0000-4000-8000-000000000003')
  and not exists (select 1 from public.mas_routines where id = '94a10000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.mas_monthly_goals where id = '84a10000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.mas_weekly_milestones where id = '84a10000-0000-4000-8000-000000000011')
  and (select reverted_at is not null from public.mas_undo_batches where id = '34a10000-0000-4000-8000-000000000001'),
  'revert_mas_change_set atomically deletes created tasks/routines/goals/milestones, restores previous task state and marks reverted_at'
);

-- 30
select throws_ok(
  $$ select public.revert_mas_change_set('34a10000-0000-4000-8000-000000000001') $$,
  '22023', NULL, 'revert_mas_change_set refuses reverting the same batch twice'
);

-- Switch to Student B
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000004b2","role":"authenticated"}';

-- 31
select is(
  (select count(*)::int from public.mas_undo_batches),
  0,
  'mas_undo_batches RLS hides Student A batches from Student B'
);

-- 32
select throws_ok(
  $$ select public.revert_mas_change_set('34a10000-0000-4000-8000-000000000001') $$,
  'P0002', NULL, 'Student B cannot revert Student A MAS undo batch'
);

reset role;
-- 33 (Glass wall DB proof: revert_mas_change_set names zero study tables)
select ok(
  pg_get_functiondef('public.revert_mas_change_set(uuid)'::regprocedure) !~*
    '\mpublic\.(courses|topics|tasks|exams|topic_mistakes|focus_sessions|task_sessions|daily_logs|class_sessions|class_session_exceptions|notes|attachments|cards|quizzes|study_attempts|study_session_edits)\M',
  'glass wall: revert_mas_change_set references zero study tables'
);

-- ===========================================================================
-- 7.4 profiles.quiz_settings validation & column-level update grant (34..36)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated"}';

update public.profiles
   set quiz_settings = '{"noSubParts":true,"defaultQuestionCount":8,"maxMinutes":45,"language":"tr"}'::jsonb
 where id = 'aaaaaaaa-0000-4000-8000-0000000004a1';

-- 34
select ok(
  (select (quiz_settings ->> 'noSubParts')::boolean = true
      and (quiz_settings ->> 'defaultQuestionCount')::int = 8
      and (quiz_settings ->> 'maxMinutes')::int = 45
      and (quiz_settings ->> 'language') = 'tr'
     from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000004a1'),
  'authenticated user saves valid quiz_settings on profiles'
);

-- 35
select throws_ok(
  $$ update public.profiles set quiz_settings = '{"unknownKey":true}'::jsonb where id = 'aaaaaaaa-0000-4000-8000-0000000004a1' $$,
  '23514', NULL, 'profiles.quiz_settings rejects unknown keys'
);

-- 36
select throws_ok(
  $$ update public.profiles set quiz_settings = '{"defaultQuestionCount":99}'::jsonb where id = 'aaaaaaaa-0000-4000-8000-0000000004a1' $$,
  '23514', NULL, 'profiles.quiz_settings rejects out-of-range defaultQuestionCount'
);

reset role;
-- 39-40: the timetable's slot guard survives, period-aware (a lesson twice in one period is refused,
-- the same lesson in a new period is fine; course-less blocks never collide)
insert into public.class_sessions (id, user_id, course_id, weekday, start_time, end_time, valid_from)
values ('b4a19999-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1',
        'd4a10000-0000-4000-8000-000000000001', 6, '07:00', '08:00', '2027-02-01');
select throws_ok(
  $$ insert into public.class_sessions (user_id, course_id, weekday, start_time, end_time, valid_from)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'd4a10000-0000-4000-8000-000000000001', 6, '07:00', '09:00', '2027-02-01') $$,
  '23505', NULL, 'the same lesson cannot sit twice in one slot of one validity period'
);
select lives_ok(
  $$ insert into public.class_sessions (user_id, course_id, weekday, start_time, end_time, valid_from)
     values ('aaaaaaaa-0000-4000-8000-0000000004a1', 'd4a10000-0000-4000-8000-000000000001', 6, '07:00', '08:00', '2027-06-01') $$,
  'the same lesson may return in another validity period'
);

-- 41: a stretch logged as "just now" corrected to longer keeps its end and starts earlier
insert into public.focus_sessions (id, user_id, client_id, course_id, kind, origin, started_at, ended_at, minutes)
values ('14a19999-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000004a1',
        '14a19999-0000-4000-8000-000000000099', 'd4a10000-0000-4000-8000-000000000001', 'manual', 'tekrar',
        now() - interval '30 minutes', now(), 30);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000004a1","role":"authenticated","client_id":"claude-mcp"}';
select public.edit_study_session('focus_sessions', '14a19999-0000-4000-8000-000000000001', p_minutes => 50);
reset role;
select ok(
  (select minutes = 50 and ended_at <= now() and started_at = ended_at - interval '50 minutes'
     from public.focus_sessions where id = '14a19999-0000-4000-8000-000000000001'),
  'a just-logged stretch made longer keeps its end and moves its start back'
);

select * from finish();
rollback;
