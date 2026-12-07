-- Faz 2b pgTAP tests (6.1 change_events triggers/actor/suppression/RLS,
-- 6.2 apply_weekly_plan_run expiry removal + plan_stale retention,
-- 6.3 student_questions RLS/RPC/tombstone, 6.4 mcp_handoffs persistent queue,
-- 6.5 claude_boards + claude_board_versions).
-- Run with: npx supabase test db
begin;
select plan(36);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000002b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz2b-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000002b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz2b-b@tekrar.test', 'x', now(), now(), now());

-- Seed course, topic and MAS project for Student A
insert into public.courses (id, user_id, name, code)
values ('d2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'Termodinamik', 'ME 202');

insert into public.topics (id, user_id, course_id, title, week_number, position)
values ('e2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'd2b10000-0000-4000-8000-000000000001', 'Carnot', 1, 0);

insert into public.mas_projects (id, user_id, title)
values ('a2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'Kişisel Proje');

-- ---------------------------------------------------------------------------
-- 6.1 change_events triggers, actor derivation, suppression, glass wall, RLS (1..15)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

insert into public.tasks (id, user_id, topic_id, title, type, due_date, source)
values ('f2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'e2b10000-0000-4000-8000-000000000001', 'Carnot alıştırma', 'quiz', current_date, 'manual');

-- 1
select is(
  (select count(*)::int from public.change_events where kind = 'task_added' and actor = 'student'),
  1,
  'student JWT task insert logs task_added with actor student'
);

-- OAuth JWT (with client_id) moving a task -> claude_chat
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated","client_id":"claude-ai"}';

update public.tasks
   set due_date = current_date + 2
 where id = 'f2b10000-0000-4000-8000-000000000001';

-- 2
select is(
  (select count(*)::int from public.change_events where kind = 'task_moved' and actor = 'claude_chat'),
  1,
  'OAuth JWT (client_id) task due_date change logs task_moved with actor claude_chat'
);

-- Explicit GUC tekrar.actor overrides JWT actor (status changes go through set_task_status)
select set_config('tekrar.actor', 'claude_scheduled', true);

select public.set_task_status('f2b10000-0000-4000-8000-000000000001', 'completed') as _status_res \gset

-- 3
select is(
  (select count(*)::int from public.change_events where kind = 'task_completed' and actor = 'claude_scheduled'),
  1,
  'tekrar.actor GUC overrides JWT and logs task_completed as claude_scheduled'
);

select set_config('tekrar.actor', '', true);
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- Non-meaningful update (instructions only) must emit zero extra events
select count(*)::int as ev_before_noop from public.change_events \gset

update public.tasks
   set instructions = 'Detay eklendi'
 where id = 'f2b10000-0000-4000-8000-000000000001';

-- 4
select is(
  (select count(*)::int from public.change_events),
  :ev_before_noop,
  'non-meaningful task field update emits zero change_events'
);

-- Suppression GUC silences per-row triggers
select set_config('tekrar.suppress_event_trigger', '1', true);

insert into public.tasks (id, user_id, topic_id, title, type, due_date, source)
values ('f2b10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'e2b10000-0000-4000-8000-000000000001', 'Bastırılmış görev', 'quiz', current_date, 'manual');

select set_config('tekrar.suppress_event_trigger', '', true);

-- 5
select is(
  (select count(*)::int from public.change_events),
  :ev_before_noop,
  'tekrar.suppress_event_trigger = 1 suppresses task change_events trigger'
);

-- Delete task emits task_removed
delete from public.tasks where id = 'f2b10000-0000-4000-8000-000000000002';

-- 6
select is(
  (select count(*)::int from public.change_events where kind = 'task_removed' and actor = 'student'),
  1,
  'deleting a task logs task_removed with actor student'
);

-- Exam insert + meaningful update emit exam_changed
insert into public.exams (id, user_id, course_id, kind, title, exam_date)
values ('c2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'd2b10000-0000-4000-8000-000000000001', 'midterm', 'Vize 1', current_date + 14);

update public.exams
   set exam_date = current_date + 16
 where id = 'c2b10000-0000-4000-8000-000000000001';

-- 7
select is(
  (select count(*)::int from public.change_events where kind = 'exam_changed' and actor = 'student'),
  2,
  'exam insert and exam_date update each log exam_changed'
);

-- Study note logs note_edited; MAS project note does NOT (glass wall)
insert into public.notes (id, user_id, topic_id, title, body)
values ('b2b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'e2b10000-0000-4000-8000-000000000001', 'Carnot Notu', 'Verim formülü');

-- 8
select is(
  (select count(*)::int from public.change_events where kind = 'note_edited'),
  1,
  'study note insert logs note_edited'
);

insert into public.notes (id, user_id, mas_project_id, title, body)
values ('b2b10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'a2b10000-0000-4000-8000-000000000001', 'MAS Proje Notu', 'Gizli');

-- 9
select is(
  (select count(*)::int from public.change_events where kind = 'note_edited'),
  1,
  'MAS project note insert emits zero note_edited events (glass wall)'
);

-- Mistake insert + resolve
insert into public.topic_mistakes (id, user_id, topic_id, body)
values ('12b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002b1', 'e2b10000-0000-4000-8000-000000000001', 'Kelvin yerine Celsius yazıldı');

update public.topic_mistakes
   set resolved_at = now()
 where id = '12b10000-0000-4000-8000-000000000001';

-- 10
select is(
  (select count(*)::int from public.change_events where kind = 'mistake_changed'),
  2,
  'topic_mistakes insert and resolution each log mistake_changed'
);

-- Study time: task_sessions (as student) and focus_sessions (as service/system)
insert into public.task_sessions (user_id, task_id, started_at, ended_at, minutes)
values ('aaaaaaaa-0000-4000-8000-0000000002b1', 'f2b10000-0000-4000-8000-000000000001', now() - interval '30 minutes', now(), 25);

reset role;
set local request.jwt.claims = '';

insert into public.focus_sessions (user_id, client_id, course_id, kind, started_at, ended_at, minutes)
values ('aaaaaaaa-0000-4000-8000-0000000002b1', '02b10000-0000-4000-8000-000000000001', 'd2b10000-0000-4000-8000-000000000001', 'timer', now() - interval '40 minutes', now() - interval '10 minutes', 30);

-- 11
select is(
  (select count(*)::int from public.change_events
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1' and kind = 'study_time_logged'),
  2,
  'task_sessions and focus_sessions inserts both log study_time_logged'
);

-- Fail-safe: invalid kind in tekrar_log_change_event never throws or aborts surrounding work
-- 12
select lives_ok(
  $$ select public.tekrar_log_change_event(
       'aaaaaaaa-0000-4000-8000-0000000002b1',
       'invalid_kind_must_not_throw',
       'Bu hata yutulmalı'
     ) $$,
  'tekrar_log_change_event swallows check violations and never breaks writes'
);

-- RLS on change_events
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- 13
select ok(
  (select count(*) >= 10 from public.change_events),
  'student A can read own change_events through RLS'
);

-- 14
select throws_ok(
  $$ insert into public.change_events (user_id, actor, kind, summary)
     values ('aaaaaaaa-0000-4000-8000-0000000002b1', 'student', 'task_added', 'Sahte olay') $$,
  '42501', NULL, 'authenticated cannot insert directly into change_events'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated"}';

-- 15
select is(
  (select count(*)::int from public.change_events),
  0,
  'student B sees zero of student A''s change_events'
);

-- ---------------------------------------------------------------------------
-- 6.3 student_questions RLS, answer_student_question RPC, tombstone (16..23)
-- ---------------------------------------------------------------------------
reset role;
set local request.jwt.claims = '';

insert into public.student_questions (id, user_id, text, options, row_refs, urgent, actor)
values (
  '72b1a2c3-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000002b1',
  'Yarınki laboratuvar saat 14:00''te mi?',
  '["Evet", "Hayır"]'::jsonb,
  '["Tf2b10000"]'::jsonb,
  true,
  'claude_scheduled'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- 16
select is(
  (select count(*)::int from public.student_questions),
  1,
  'student A sees own student_questions row through RLS'
);

-- 17
select throws_ok(
  $$ insert into public.student_questions (user_id, text)
     values ('aaaaaaaa-0000-4000-8000-0000000002b1', 'Doğrudan ekleme') $$,
  '42501', NULL, 'authenticated cannot insert directly into student_questions'
);

-- Invalid option is rejected
-- 18
select throws_ok(
  $$ select public.answer_student_question('72b1a2c3-0000-4000-8000-000000000001', null, 'Geçersiz seçenek') $$,
  '22023', NULL, 'answer_student_question rejects option not listed in question.options'
);

-- Valid student answer succeeds (use \gset then verify row)
select (public.answer_student_question('72b1a2c3-0000-4000-8000-000000000001', '14:30''a alındı', 'Hayır') ->> 'answered_option') as ans_opt \gset

-- 19
select is(
  :'ans_opt'::text,
  'Hayır'::text,
  'answer_student_question returns the saved option'
);

-- 20
select ok(
  (select answered_option = 'Hayır' and answer_text = '14:30''a alındı' and answered_at is not null
     from public.student_questions where id = '72b1a2c3-0000-4000-8000-000000000001'),
  'answer_student_question persists answer_text, answered_option and answered_at'
);

-- OAuth JWT (outside AI) cannot answer student questions
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated","client_id":"claude-ai"}';

-- 21
select throws_ok(
  $$ select public.answer_student_question('72b1a2c3-0000-4000-8000-000000000001', 'Dış YZ cevabı', 'Evet') $$,
  '42501', NULL, 'OAuth JWT with client_id cannot call answer_student_question'
);

-- Student B isolation
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated"}';

-- 22
select is(
  (select count(*)::int from public.student_questions),
  0,
  'student B sees zero of student A''s student_questions'
);

-- Deleting student_question records Y tombstone
reset role;
set local request.jwt.claims = '';

delete from public.student_questions where id = '72b1a2c3-0000-4000-8000-000000000001';

-- 23
select is(
  (select count(*)::int from public.deleted_code_tombstones
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1' and kind = 'Y' and hex8 = '72b1a2c3'),
  1,
  'deleting a student_question records a Y tombstone with its 8-hex prefix'
);

-- ---------------------------------------------------------------------------
-- 6.4 mcp_handoffs persistent queue & R16 non-expiry (24..28)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

select handoff_id as h1_id, code as h1_code from public.create_mcp_handoff('İlk devir sorusu') \gset

-- 24
select ok(
  (select status = 'open' and expires_at is null
     from public.mcp_handoffs where id = :'h1_id'::uuid),
  'create_mcp_handoff creates an open handoff with null expires_at (R16)'
);

-- Even if an older row has a past expires_at, creating a new handoff does NOT delete it
reset role;
set local request.jwt.claims = '';

update public.mcp_handoffs
   set expires_at = now() - interval '7 days'
 where id = :'h1_id'::uuid;

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

select handoff_id as h2_id from public.create_mcp_handoff('İkinci devir sorusu') \gset

-- 25
select is(
  (select count(*)::int from public.mcp_handoffs where id in (:'h1_id'::uuid, :'h2_id'::uuid)),
  2,
  'create_mcp_handoff never deletes older handoffs with past expires_at (R16)'
);

reset role;
set local request.jwt.claims = '';

-- 26
select throws_ok(
  format($$ update public.mcp_handoffs set status = 'expired' where id = %L::uuid $$, :'h1_id'),
  '23514', NULL, 'mcp_handoffs status enforces open/claimed/done only'
);

update public.mcp_handoffs
   set status = 'done', done_summary = 'Vize planı önizlendi.', done_at = now()
 where id = :'h1_id'::uuid;

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- 27
select ok(
  (select status = 'done' and done_summary = 'Vize planı önizlendi.' and done_at is not null
     from public.mcp_handoffs where id = :'h1_id'::uuid),
  'student A reads done handoff status and done_summary through RLS'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated"}';

-- 28
select is(
  (select count(*)::int from public.mcp_handoffs),
  0,
  'student B sees zero of student A''s mcp_handoffs'
);

-- ---------------------------------------------------------------------------
-- 6.5 claude_boards & claude_board_versions (29..34)
-- ---------------------------------------------------------------------------
reset role;
set local request.jwt.claims = '';

insert into public.claude_boards (user_id, markdown, sections, actor)
values (
  'aaaaaaaa-0000-4000-8000-0000000002b1',
  '## Bugün\n- Carnot çalış',
  '[{"id":"today","title":"Bugün","markdown":"- Carnot çalış"}]'::jsonb,
  'claude_scheduled'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- 29
select is(
  (select version from public.claude_boards),
  1,
  'student A reads own pinned claude_board v1 via RLS'
);

reset role;
set local request.jwt.claims = '';

update public.claude_boards
   set markdown = '## Bugün\n- Carnot tamamlandı',
       sections = '[{"id":"today","title":"Bugün","markdown":"- Carnot tamamlandı"}]'::jsonb,
       actor = 'claude_chat'
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1';

-- 30
select is(
  (select version from public.claude_boards where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1'),
  2,
  'updating claude_boards automatically increments version to 2'
);

-- 31
select is(
  (select version::text || ':' || actor from public.claude_board_versions
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1'),
  '1:claude_scheduled',
  'updating claude_boards archives previous v1 into claude_board_versions'
);

-- No-op update keeps version at 2
update public.claude_boards
   set markdown = '## Bugün\n- Carnot tamamlandı',
       sections = '[{"id":"today","title":"Bugün","markdown":"- Carnot tamamlandı"}]'::jsonb
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1';

-- 32
select is(
  (select version from public.claude_boards where user_id = 'aaaaaaaa-0000-4000-8000-0000000002b1'),
  2,
  'no-op update to claude_boards leaves version unchanged'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002b1","role":"authenticated"}';

-- 33
select throws_ok(
  $$ update public.claude_boards set markdown = 'Elle değiştir' $$,
  '42501', NULL, 'authenticated cannot update claude_boards directly (select only)'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated"}';

-- 34
select is(
  (select (select count(*)::int from public.claude_boards) + (select count(*)::int from public.claude_board_versions)),
  0,
  'student B sees zero of student A''s claude_boards and claude_board_versions'
);

-- ---------------------------------------------------------------------------
-- 6.2 apply_weekly_plan_run: 1-hour expiry lock removed, plan_stale kept (35..36)
-- ---------------------------------------------------------------------------
reset role;
set local request.jwt.claims = '';

insert into public.weekly_plan_runs (
  id, user_id, week_start, week_end, mode, source, status, created_at, expected_removals, plan
)
values (
  '92b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000002b1',
  current_date,
  current_date + 6,
  'add',
  'manual',
  'preview',
  now() - interval '3 hours',
  '{}'::uuid[],
  jsonb_build_array(
    jsonb_build_object(
      'id', '92b10000-0000-4000-8000-000000000101',
      'parent_task_id', null,
      'topic_id', 'e2b10000-0000-4000-8000-000000000001',
      'type', 'quiz',
      'title', '3 saatlik önizleme görevi',
      'instructions', null,
      'target_count', 5,
      'estimated_minutes', 25,
      'due_date', current_date,
      'plan_reason', 'Süre kilidi kalktı'
    )
  )
);

select (public.apply_weekly_plan_run(
  'aaaaaaaa-0000-4000-8000-0000000002b1',
  '92b10000-0000-4000-8000-000000000001'
) ->> 'inserted')::int as applied_inserted \gset

-- 35
select ok(
  :applied_inserted = 1
  and (select status from public.weekly_plan_runs where id = '92b10000-0000-4000-8000-000000000001') = 'applied',
  'apply_weekly_plan_run applies a 3-hour-old preview cleanly without plan_expired'
);

-- Stale preview (expected_removals mismatch) still raises plan_stale (55000)
insert into public.weekly_plan_runs (
  id, user_id, week_start, week_end, mode, source, status, expected_removals, plan
)
values (
  '92b10000-0000-4000-8000-000000000002',
  'aaaaaaaa-0000-4000-8000-0000000002b1',
  current_date,
  current_date + 6,
  'replace',
  'manual',
  'preview',
  array['92b10000-0000-4000-8000-000000000999']::uuid[],
  '[]'::jsonb
);

-- 36
select throws_ok(
  $$ select public.apply_weekly_plan_run(
       'aaaaaaaa-0000-4000-8000-0000000002b1',
       '92b10000-0000-4000-8000-000000000002'
     ) $$,
  '55000',
  'plan_stale: the week changed after run 92b10000-0000-4000-8000-000000000002 was previewed',
  'apply_weekly_plan_run still raises plan_stale when removable task set diverged'
);

select * from finish();
rollback;
