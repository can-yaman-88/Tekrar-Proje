-- Faz 1a: MCP infra, pinning (2.3), extra tasks (2.7), score_passed (1.1/R14),
-- R8 partially-completed group removals + undo, focus_sessions undo, idempotency RLS.
-- Run with: npx supabase test db
begin;
select plan(30);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: two isolated users, courses, topics, an exam, an MCP connection
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated',
   'mcp-infra-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000007b2', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated',
   'mcp-infra-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c7a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'Termodinamik');

insert into public.topics (id, user_id, course_id, title, week_number, position, in_study_cycle) values
  ('d7a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'c7a00000-0000-4000-8000-000000000001', 'Carnot Çevrimi', 3, 0, true),
  ('d7a00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'c7a00000-0000-4000-8000-000000000001', 'Entropi', 4, 1, true);

insert into public.exams (id, user_id, course_id, kind, title, exam_date) values
  ('e7a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'c7a00000-0000-4000-8000-000000000001', 'midterm', 'Vize 1', current_date + 3);

insert into public.exam_topics (user_id, exam_id, topic_id) values
  ('aaaaaaaa-0000-4000-8000-0000000007a1', 'e7a00000-0000-4000-8000-000000000001', 'd7a00000-0000-4000-8000-000000000001');

insert into public.mcp_connections (id, user_id, client_id, client_name, kind, can_write) values
  ('a7a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'claude-test', 'Claude', 'claude', true);

-- ---------------------------------------------------------------------------
-- 1. New columns: tasks(pinned, is_extra, score_passed), daily_logs.actor,
--    mcp_sessions(actor_kind, actor_label, begun_at)
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source) values
  ('f7a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Carnot quiz', 'quiz', current_date, 'manual');

-- Test 1
select is(
  (select row(pinned, is_extra, score_passed)::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000001'),
  '(f,f,)',
  'tasks.pinned defaults false, is_extra defaults false, score_passed defaults null'
);

-- Test 2: student can directly toggle tasks.pinned
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
update public.tasks set pinned = true where id = 'f7a00000-0000-4000-8000-000000000001';
select is(
  (select pinned from public.tasks where id = 'f7a00000-0000-4000-8000-000000000001'),
  true,
  'authenticated student can update tasks.pinned directly'
);
update public.tasks set pinned = false where id = 'f7a00000-0000-4000-8000-000000000001';
reset role;

-- Test 3 & 4: daily_logs.actor default + check constraint
insert into public.daily_logs (id, user_id, log_date, raw_text, status) values
  ('17a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', current_date, 'test log', 'pending');
select is(
  (select actor from public.daily_logs where id = '17a00000-0000-4000-8000-000000000001'),
  'student',
  'daily_logs.actor defaults to student'
);
select throws_ok(
  $$insert into public.daily_logs (user_id, log_date, raw_text, status, actor)
    values ('aaaaaaaa-0000-4000-8000-0000000007a1', current_date, 'bad actor', 'pending', 'hacker')$$,
  '23514', null,
  'daily_logs.actor rejects unknown actor values'
);

-- Test 5 & 6: mcp_sessions actor columns + check constraint
insert into public.mcp_sessions (id, user_id, connection_id, protocol_version, actor_kind, actor_label, begun_at) values
  ('27a00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'a7a00000-0000-4000-8000-000000000001',
   '2025-11-25', 'claude_scheduled', 'Sabah kontrol', now());
select is(
  (select actor_kind || ':' || coalesce(actor_label, '') from public.mcp_sessions where id = '27a00000-0000-4000-8000-000000000001'),
  'claude_scheduled:Sabah kontrol',
  'mcp_sessions stores actor_kind, actor_label and begun_at'
);
select throws_ok(
  $$insert into public.mcp_sessions (user_id, connection_id, protocol_version, actor_kind)
    values ('aaaaaaaa-0000-4000-8000-0000000007a1', 'a7a00000-0000-4000-8000-000000000001', '2025-11-25', 'student')$$,
  '23514', null,
  'mcp_sessions.actor_kind accepts only claude_chat or claude_scheduled'
);

-- ---------------------------------------------------------------------------
-- 2. mcp_idempotency_keys: RLS (service_role only) + 7-day prune trigger (K8)
-- ---------------------------------------------------------------------------
insert into public.mcp_idempotency_keys (user_id, tool_name, request_id, is_error, result_text, structured_content, created_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000007a1', 'change_tasks', 'old-key', false, 'old', '{"ok":true}'::jsonb, now() - interval '9 days'),
  ('aaaaaaaa-0000-4000-8000-0000000007a1', 'change_tasks', 'fresh-key', false, 'fresh', '{"ok":true}'::jsonb, now());

-- Test 7: 7-day prune trigger removed old-key on second insert
select is(
  (select count(*)::int from public.mcp_idempotency_keys where user_id = 'aaaaaaaa-0000-4000-8000-0000000007a1' and request_id = 'old-key'),
  0,
  'mcp_idempotency_keys_prune removes rows older than 7 days for the same user'
);
-- Test 8: fresh key retained
select is(
  (select count(*)::int from public.mcp_idempotency_keys where user_id = 'aaaaaaaa-0000-4000-8000-0000000007a1' and request_id = 'fresh-key'),
  1,
  'mcp_idempotency_keys keeps rows within 7 days'
);

-- Test 9 & 10: authenticated role cannot read or write mcp_idempotency_keys
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select throws_ok(
  $$select * from public.mcp_idempotency_keys$$,
  '42501', null,
  'authenticated role cannot select mcp_idempotency_keys'
);
select throws_ok(
  $$insert into public.mcp_idempotency_keys (user_id, tool_name, request_id, result_text)
    values ('aaaaaaaa-0000-4000-8000-0000000007a1', 'change_tasks', 'rls-try', 'x')$$,
  '42501', null,
  'authenticated role cannot insert mcp_idempotency_keys'
);
reset role;

-- ---------------------------------------------------------------------------
-- 3. Pinning guards in SQL automated processes (TASARIM B.7 #8, #9, #11, #12)
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source, pinned) values
  ('f7a00000-0000-4000-8000-000000000011', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Planlı sabit görev', 'quiz', current_date + 1, 'ai_weekly_plan', true),
  ('f7a00000-0000-4000-8000-000000000012', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Planlı serbest görev', 'quiz', current_date + 1, 'ai_weekly_plan', false);

-- Test 11: weekly_plan_removable_task_ids excludes pinned task
select is(
  public.weekly_plan_removable_task_ids('aaaaaaaa-0000-4000-8000-0000000007a1', current_date, current_date + 6),
  array['f7a00000-0000-4000-8000-000000000012'::uuid],
  'weekly_plan_removable_task_ids excludes pinned tasks'
);

-- Test 12: apply_weekly_plan leaves pinned task untouched while removing unpinned task
select public.apply_weekly_plan('aaaaaaaa-0000-4000-8000-0000000007a1', current_date, current_date + 6, '[]'::jsonb);
select is(
  (select array_agg(id order by id) from public.tasks
    where id in ('f7a00000-0000-4000-8000-000000000011', 'f7a00000-0000-4000-8000-000000000012')),
  array['f7a00000-0000-4000-8000-000000000011'::uuid],
  'apply_weekly_plan keeps pinned ai_weekly_plan task and deletes unpinned sibling'
);

-- Test 13 & 14: task_untouched returns false for pinned, true for unpinned
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source, pinned) values
  ('f7a00000-0000-4000-8000-000000000013', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Dokunulmamış serbest', 'concept_note', current_date + 2, 'ai_weekly_plan', false);
select is(
  public.task_untouched('f7a00000-0000-4000-8000-000000000011'),
  false,
  'task_untouched returns false for pinned task'
);
select is(
  public.task_untouched('f7a00000-0000-4000-8000-000000000013'),
  true,
  'task_untouched returns true for unpinned pending task'
);

-- Test 15: tidy_generated_tasks does not group or rename pinned concept_note + feynman pair
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source, pinned) values
  ('f7a00000-0000-4000-8000-000000000014', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000002',
   'Özel sabit konsept', 'concept_note', current_date + 2, 'ai_weekly_plan', true),
  ('f7a00000-0000-4000-8000-000000000015', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000002',
   'Özel serbest feynman', 'feynman', current_date + 2, 'ai_weekly_plan', false);
select public.tidy_generated_tasks('aaaaaaaa-0000-4000-8000-0000000007a1');
select is(
  (select title || ':' || coalesce(parent_task_id::text, 'none')
     from public.tasks where id = 'f7a00000-0000-4000-8000-000000000014'),
  'Özel sabit konsept:none',
  'tidy_generated_tasks neither renames nor regroups a pinned task'
);

-- Test 16: set_topics_in_study_cycle(..., false) keeps pinned task and removes unpinned one
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select public.set_topics_in_study_cycle(array['d7a00000-0000-4000-8000-000000000002'::uuid], false);
reset role;
select is(
  (select array_agg(id order by id) from public.tasks
    where id in ('f7a00000-0000-4000-8000-000000000014', 'f7a00000-0000-4000-8000-000000000015')),
  array['f7a00000-0000-4000-8000-000000000014'::uuid],
  'set_topics_in_study_cycle keeps pinned task and deletes unpinned generated task'
);

-- Test 17 & 18: apply_exam_cram_plan and apply_exam_retro protect pinned exam_cram tasks
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source, origin_exam_id, pinned) values
  ('f7a00000-0000-4000-8000-000000000016', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Sabit sınav görevi', 'quiz', current_date + 1, 'exam_cram', 'e7a00000-0000-4000-8000-000000000001', true),
  ('f7a00000-0000-4000-8000-000000000017', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Serbest sınav görevi', 'quiz', current_date + 1, 'exam_cram', 'e7a00000-0000-4000-8000-000000000001', false);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select public.apply_exam_cram_plan('e7a00000-0000-4000-8000-000000000001', '[]'::jsonb);
reset role;
select is(
  (select array_agg(id order by id) from public.tasks
    where id in ('f7a00000-0000-4000-8000-000000000016', 'f7a00000-0000-4000-8000-000000000017')),
  array['f7a00000-0000-4000-8000-000000000016'::uuid],
  'apply_exam_cram_plan keeps pinned exam_cram task and removes unpinned sibling'
);

insert into public.tasks (id, user_id, topic_id, title, type, due_date, source, origin_exam_id, pinned) values
  ('f7a00000-0000-4000-8000-000000000018', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Retro serbest sınav görevi', 'quiz', current_date + 2, 'exam_cram', 'e7a00000-0000-4000-8000-000000000001', false);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select public.apply_exam_retro('e7a00000-0000-4000-8000-000000000001', 4::smallint, 'İyi geçti', '{}'::uuid[]);
reset role;
select is(
  (select (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000016')
          || ':' ||
          (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000018')),
  'pending:skipped',
  'apply_exam_retro leaves pinned exam_cram task pending and skips unpinned sibling'
);

-- ---------------------------------------------------------------------------
-- 4. R8: partially completed group removals without SQLSTATE 27000 + undo
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, title, type, due_date, source) values
  ('f7a00000-0000-4000-8000-000000000020', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'Carnot — öğrenme görevi', 'learning', current_date, 'ai_weekly_plan');
insert into public.tasks (id, user_id, topic_id, parent_task_id, title, type, due_date, source) values
  ('f7a00000-0000-4000-8000-000000000021', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'f7a00000-0000-4000-8000-000000000020', 'Konsept sayfası', 'concept_note', current_date, 'ai_weekly_plan'),
  ('f7a00000-0000-4000-8000-000000000022', 'aaaaaaaa-0000-4000-8000-0000000007a1', 'd7a00000-0000-4000-8000-000000000001',
   'f7a00000-0000-4000-8000-000000000020', 'Feynman sayfası', 'feynman', current_date, 'ai_weekly_plan');

-- Mark S1 completed → tasks_sync_parent makes parent P in_progress.
update public.tasks set status = 'completed', completed_at = now()
 where id = 'f7a00000-0000-4000-8000-000000000021';

-- Case A: remove single pending child S2 from partially completed group.
insert into public.daily_logs (id, user_id, log_date, raw_text, status, actor) values
  ('17a00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000007a1', current_date, '/r8-child', 'processing', 'claude_chat');

-- Test 19
select lives_ok(
  $$select public.apply_daily_checkin(
      'aaaaaaaa-0000-4000-8000-0000000007a1',
      '17a00000-0000-4000-8000-000000000002',
      'test', 'remove pending child',
      '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
      '[{"task_id":"f7a00000-0000-4000-8000-000000000022","reason":"sil"}]'::jsonb,
      '[]'::jsonb, '[]'::jsonb)$$,
  'R8 Case A: removing a pending step from a partially completed group succeeds without SQLSTATE 27000'
);

-- Test 20
select is(
  (select (select count(*)::int from public.tasks where id = 'f7a00000-0000-4000-8000-000000000022')::text
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000021')
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000020')),
  '0:completed:completed',
  'R8 Case A: pending child is deleted, completed sibling stays completed, parent syncs to completed'
);

-- Test 21: undo restores S2 and parent returns to in_progress
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select public.revert_daily_checkin('17a00000-0000-4000-8000-000000000002');
reset role;
select is(
  (select (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000022')
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000020')),
  'pending:in_progress',
  'R8 Case A undo: revert_daily_checkin recreates S2 and restores parent to in_progress'
);

-- Case B: remove whole partially completed group P.
insert into public.daily_logs (id, user_id, log_date, raw_text, status, actor) values
  ('17a00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000007a1', current_date, '/r8-group', 'processing', 'claude_chat');

-- Test 22
select lives_ok(
  $$select public.apply_daily_checkin(
      'aaaaaaaa-0000-4000-8000-0000000007a1',
      '17a00000-0000-4000-8000-000000000003',
      'test', 'remove whole partially completed group',
      '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
      '[{"task_id":"f7a00000-0000-4000-8000-000000000020","reason":"grubu kaldır"}]'::jsonb,
      '[]'::jsonb, '[]'::jsonb)$$,
  'R8 Case B: removing a partially completed group parent succeeds without SQLSTATE 27000'
);

-- Test 23
select is(
  (select (select count(*)::int from public.tasks where id = 'f7a00000-0000-4000-8000-000000000022')::text
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000021')
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000020')),
  '0:completed:completed',
  'R8 Case B: pending step deleted, completed step untouched (never overwritten to skipped), parent completed'
);

-- Test 24: undo restores S2 and parent back to in_progress
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';
select public.revert_daily_checkin('17a00000-0000-4000-8000-000000000003');
reset role;
select is(
  (select (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000022')
          || ':' || (select status::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000020')),
  'pending:in_progress',
  'R8 Case B undo: revert_daily_checkin restores group and pending step cleanly'
);

-- ---------------------------------------------------------------------------
-- 5. score_passed, is_extra, apply_checkin_edits(pinned) & focus_sessions undo
-- ---------------------------------------------------------------------------
insert into public.daily_logs (id, user_id, log_date, raw_text, status, actor) values
  ('17a00000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000007a1', current_date, '/result-and-time', 'processing', 'claude_chat');

select public.apply_daily_checkin(
  'aaaaaaaa-0000-4000-8000-0000000007a1',
  '17a00000-0000-4000-8000-000000000004',
  'test', '0/5 score + extra task',
  '[{"task_id":"f7a00000-0000-4000-8000-000000000001","new_status":"completed","completed_count":5,"correct_count":0,"score_passed":false}]'::jsonb,
  '[]'::jsonb,
  '[{"id":"f7a00000-0000-4000-8000-000000000030","topic_id":"d7a00000-0000-4000-8000-000000000001","title":"Ek tekrar","type":"quiz","due_date":"2026-12-05","target_count":10,"estimated_minutes":30,"source":"manual","is_extra":true}]'::jsonb,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
);

select public.apply_checkin_edits(
  'aaaaaaaa-0000-4000-8000-0000000007a1',
  '17a00000-0000-4000-8000-000000000004',
  '[{"task_id":"f7a00000-0000-4000-8000-000000000001","fields":{"pinned":true}}]'::jsonb,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
);

-- Log study time as OAuth client and link via daily_log_focus_sessions.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated","client_id":"claude-ai"}';
select set_config(
  'app.test_focus_id',
  public.log_study_time(now() - interval '2 hours', 30, null, null, 'f7a00000-0000-4000-8000-000000000001') ->> 'id',
  true
);
reset role;

insert into public.daily_log_focus_sessions (daily_log_id, focus_session_id, user_id)
values (
  '17a00000-0000-4000-8000-000000000004',
  current_setting('app.test_focus_id')::uuid,
  'aaaaaaaa-0000-4000-8000-0000000007a1'
);

-- Test 25
select is(
  (select row(status, score_passed, pinned)::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000001'),
  '(completed,f,t)',
  'apply_daily_checkin records score_passed=false and apply_checkin_edits sets pinned=true'
);

-- Test 26
select is(
  (select is_extra from public.tasks where id = 'f7a00000-0000-4000-8000-000000000030'),
  true,
  'apply_daily_checkin inserts extra tasks with is_extra=true'
);

-- Test 27: OAuth client direct delete on focus_sessions is still blocked by RLS!
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated","client_id":"claude-ai"}';
delete from public.focus_sessions where id = current_setting('app.test_focus_id')::uuid;
reset role;
select is(
  (select count(*)::int from public.focus_sessions where id = current_setting('app.test_focus_id')::uuid),
  1,
  'OAuth client still cannot delete focus_sessions directly'
);

-- Undo via revert_daily_checkin as the OAuth client: reverts score_passed, pinned, extra task AND focus_session!
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated","client_id":"claude-ai"}';
select public.revert_daily_checkin('17a00000-0000-4000-8000-000000000004');
reset role;

-- Test 28
select is(
  (select row(status, score_passed, pinned)::text from public.tasks where id = 'f7a00000-0000-4000-8000-000000000001'),
  '(pending,,f)',
  'revert_daily_checkin restores status, score_passed=null and pinned=false'
);

-- Test 29
select is(
  (select count(*)::int from public.tasks where id = 'f7a00000-0000-4000-8000-000000000030'),
  0,
  'revert_daily_checkin removes the created is_extra task'
);

-- Test 30
select is(
  (select count(*)::int from public.focus_sessions where id = current_setting('app.test_focus_id')::uuid),
  0,
  'revert_daily_checkin removes focus_sessions linked via daily_log_focus_sessions'
);

select * from finish();
rollback;
