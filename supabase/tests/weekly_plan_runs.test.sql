-- Weekly plan runs: preview → apply → undo.
-- Run with: npx supabase test db
--
-- Proves what the undo promises: applying replaces exactly what the preview
-- showed and nothing the student touched; a preview made against a week that
-- has since changed is refused; undoing puts the days back as they were, later
-- plans of the same days first; work the student put a hand on survives the
-- undo, without a twin coming back beside it.
begin;
select plan(34);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: student A with two topics and last week's plan; student B.
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c0000000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-000000000001', 'A dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000a', 'Birinci konu', 1, 0),
  ('d0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-00000000000a', 'İkinci konu', 1, 1);

-- The week of 2030-01-07. X1 untouched, X2 carries a note, X3 is the student's own.
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source) values
  ('e0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001', 'concept_note', 'Eski plan: konsept', '2030-01-07', 'ai_weekly_plan'),
  ('e0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000002', 'quiz', 'Eski plan: notlu sınav', '2030-01-08', 'ai_weekly_plan'),
  ('e0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000002', 'problem_set', 'Kendi görevim', '2030-01-09', 'manual');

insert into public.task_notes (user_id, task_id, body) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'Burada takıldım');

-- ---------------------------------------------------------------------------
-- 1. What a plan may replace.
-- ---------------------------------------------------------------------------
select is(
  public.weekly_plan_removable_task_ids('aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', '2030-01-13'),
  array['e0000000-0000-4000-8000-000000000001']::uuid[],
  'only the untouched generated task is replaceable'
);

-- ---------------------------------------------------------------------------
-- 2. Run 1: a preview with a learning group, applied.
-- ---------------------------------------------------------------------------
insert into public.weekly_plan_runs
  (id, user_id, week_start, week_end, source, request_text, standing, plan, expected_removals)
values (
  '10000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', '2030-01-13',
  'manual', 'pazartesileri hafif tut',
  '{"label": "Pazartesi: normalin %50''si (hafif).", "directives": {"dayBudgets": [{"weekday": 1, "minutes": null, "scale": 0.5}]}}',
  '[
    {"id": "f0000000-0000-4000-8000-0000000000a0", "parent_task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000001",
     "type": "learning", "title": "Birinci konu — öğrenme görevi", "instructions": "x", "target_count": null,
     "estimated_minutes": null, "due_date": "2030-01-08", "plan_reason": "Dersi işlendi, henüz başlanmadı."},
    {"id": "f0000000-0000-4000-8000-0000000000a1", "parent_task_id": "f0000000-0000-4000-8000-0000000000a0",
     "topic_id": "d0000000-0000-4000-8000-000000000001", "type": "concept_note", "title": "Konsept", "instructions": "x",
     "target_count": null, "estimated_minutes": 30, "due_date": "2030-01-08", "plan_reason": "Dersi işlendi, henüz başlanmadı."},
    {"id": "f0000000-0000-4000-8000-0000000000a2", "parent_task_id": "f0000000-0000-4000-8000-0000000000a0",
     "topic_id": "d0000000-0000-4000-8000-000000000001", "type": "feynman", "title": "Feynman", "instructions": "x",
     "target_count": null, "estimated_minutes": 25, "due_date": "2030-01-08", "plan_reason": "Dersi işlendi, henüz başlanmadı."},
    {"id": "f0000000-0000-4000-8000-0000000000a3", "parent_task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000001",
     "type": "quiz", "title": "Sınav", "instructions": "x", "target_count": 10, "estimated_minutes": 25,
     "due_date": "2030-01-20", "plan_reason": "Hafta dışı: yazılmamalı."}
  ]',
  array['e0000000-0000-4000-8000-000000000001']::uuid[]
);

select is(
  public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
  '{"deleted": 1, "inserted": 3}'::jsonb,
  'run 1 replaces the one untouched task and writes the group (not the row outside the week)'
);
select ok(
  not exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000001'),
  'the untouched task is gone'
);
select ok(
  exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000002')
    and exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000003'),
  'the noted task and the student''s own task stay'
);
select is(
  (select snapshot ->> 'title' from public.weekly_plan_run_deletions
    where run_id = '10000000-0000-4000-8000-000000000001'),
  'Eski plan: konsept',
  'the deleted task is snapshotted'
);
select is(
  (select count(*)::int from public.tasks where origin_plan_run_id = '10000000-0000-4000-8000-000000000001'),
  3,
  'the new rows carry the run'
);
select is(
  (select plan_reason from public.tasks where id = 'f0000000-0000-4000-8000-0000000000a1'),
  'Dersi işlendi, henüz başlanmadı.',
  'the new rows carry their reason'
);
select is(
  (select status from public.weekly_plan_runs where id = '10000000-0000-4000-8000-000000000001'),
  'applied',
  'run 1 is applied'
);
select is(
  (select jsonb_array_length(plan) from public.weekly_plan_runs where id = '10000000-0000-4000-8000-000000000001'),
  0,
  'an applied run no longer carries its rows'
);
select is(
  (select count(*)::int from public.plan_standing_directives where created_by_run_id = '10000000-0000-4000-8000-000000000001'),
  1,
  'its "every week" becomes a standing directive'
);
select throws_like(
  $$ select public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001') $$,
  '%plan_not_preview%',
  'a run is applied once'
);

-- ---------------------------------------------------------------------------
-- 3. A preview made before the week changed is refused.
-- ---------------------------------------------------------------------------
insert into public.weekly_plan_runs (id, user_id, week_start, week_end, source, plan, expected_removals)
values (
  '10000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', '2030-01-13', 'manual',
  '[{"id": "f0000000-0000-4000-8000-0000000000b1", "parent_task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000002",
     "type": "quiz", "title": "Yeni sınav", "instructions": "x", "target_count": 10, "estimated_minutes": 25,
     "due_date": "2030-01-10", "plan_reason": null}]',
  -- It expects to replace run 1's group, but the student is about to tick a step.
  array['f0000000-0000-4000-8000-0000000000a0', 'f0000000-0000-4000-8000-0000000000a1',
        'f0000000-0000-4000-8000-0000000000a2']::uuid[]
);
update public.tasks set completed_count = 1 where id = 'f0000000-0000-4000-8000-0000000000a1';

select throws_like(
  $$ select public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002') $$,
  '%plan_stale%',
  'a stale preview is refused'
);
select ok(
  exists (select 1 from public.tasks where id = 'f0000000-0000-4000-8000-0000000000a0'),
  'and nothing was deleted'
);
update public.tasks set completed_count = 0 where id = 'f0000000-0000-4000-8000-0000000000a1';

-- ---------------------------------------------------------------------------
-- 4. An old preview (2+ hours old) is still applied (6.2: no expiry lock)
--    and replaces run 1's group while keeping its absolute due_date.
-- ---------------------------------------------------------------------------
update public.weekly_plan_runs set created_at = now() - interval '2 hours'
 where id = '10000000-0000-4000-8000-000000000002';

select is(
  public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'),
  '{"deleted": 3, "inserted": 1}'::jsonb,
  'an old preview is still applied and replaces run 1''s whole group'
);
select is(
  (select due_date from public.tasks where id = 'f0000000-0000-4000-8000-0000000000b1'),
  '2030-01-10'::date,
  'the applied old preview keeps its absolute due_date'
);

-- ---------------------------------------------------------------------------
-- 5. Who may undo.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.weekly_plan_runs), 0, 'B sees none of A''s runs');
select is((select count(*)::int from public.weekly_plan_run_deletions), 0, 'B sees none of A''s snapshots');
select throws_like(
  $$ select public.revert_weekly_plan_run('10000000-0000-4000-8000-000000000001') $$,
  '%plan_not_found%',
  'B cannot undo A''s plan'
);
select throws_ok(
  $$ select public.apply_weekly_plan_run('bbbbbbbb-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001') $$,
  '42501',
  null,
  'the app cannot apply runs directly'
);
select throws_ok(
  $$ select public.undo_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001') $$,
  '42501',
  null,
  'the app cannot call the internal undo'
);
reset role;

-- ---------------------------------------------------------------------------
-- 6. A undoes run 1: run 2 goes first, then run 1, and the week is as it was.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.revert_weekly_plan_run('10000000-0000-4000-8000-000000000001'),
  '{"runs": 2, "kept": 0, "removed": 4, "restored": 4}'::jsonb,
  'undoing run 1 undoes run 2 first'
);
reset role;

select ok(
  exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000001'),
  'the original untouched task is back, under its own id'
);
select ok(
  not exists (select 1 from public.tasks where id in ('f0000000-0000-4000-8000-0000000000a0',
    'f0000000-0000-4000-8000-0000000000b1')),
  'neither plan''s rows are left'
);
select is(
  (select count(*)::int from public.weekly_plan_runs where status = 'reverted'),
  2,
  'both runs are marked undone'
);
select is(
  (select count(*)::int from public.plan_standing_directives where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  0,
  'the standing directive run 1 added goes with it'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_like(
  $$ select public.revert_weekly_plan_run('10000000-0000-4000-8000-000000000001') $$,
  '%plan_already_reverted%',
  'an undone plan cannot be undone again'
);
reset role;

-- ---------------------------------------------------------------------------
-- 7. Work the student touched survives the undo, and its twin stays away.
-- ---------------------------------------------------------------------------
insert into public.weekly_plan_runs (id, user_id, week_start, week_end, source, plan, expected_removals)
values (
  '10000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', '2030-01-13', 'manual',
  '[{"id": "f0000000-0000-4000-8000-0000000000c1", "parent_task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000001",
     "type": "concept_note", "title": "Yeni konsept", "instructions": "x", "target_count": null, "estimated_minutes": 30,
     "due_date": "2030-01-09", "plan_reason": null}]',
  array['e0000000-0000-4000-8000-000000000001']::uuid[]
);
select is(
  public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003'),
  '{"deleted": 1, "inserted": 1}'::jsonb,
  'run 3 replaces the restored task'
);
insert into public.task_notes (user_id, task_id, body) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-0000000000c1', 'Başladım');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.revert_weekly_plan_run('10000000-0000-4000-8000-000000000003'),
  '{"runs": 1, "kept": 1, "removed": 0, "restored": 0}'::jsonb,
  'the touched task is kept, and the old one does not come back beside it'
);
reset role;
select ok(
  exists (select 1 from public.tasks where id = 'f0000000-0000-4000-8000-0000000000c1')
    and not exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000001'),
  'one concept page for the topic, the one the student worked on'
);

-- ---------------------------------------------------------------------------
-- 8. Standing directives: the student may read and delete their own.
-- ---------------------------------------------------------------------------
insert into public.plan_standing_directives (id, user_id, label, directives) values
  ('20000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Pazar yok.', '{}');
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
delete from public.plan_standing_directives where id = '20000000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*)::int from public.plan_standing_directives where id = '20000000-0000-4000-8000-000000000001'),
  1,
  'B cannot delete A''s standing directive'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
delete from public.plan_standing_directives where id = '20000000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*)::int from public.plan_standing_directives where id = '20000000-0000-4000-8000-000000000001'),
  0,
  'A deletes their own'
);

-- ---------------------------------------------------------------------------
-- 9. "Üstüne ekle": an add run deletes nothing, not even untouched plan work.
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source) values
  ('e0000000-0000-4000-8000-000000000009', 'aaaaaaaa-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000002', 'concept_note', 'Dokunulmamış plan görevi', '2030-01-10', 'ai_weekly_plan');
insert into public.weekly_plan_runs (id, user_id, week_start, week_end, source, mode, plan, expected_removals)
values (
  '10000000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001', '2030-01-07', '2030-01-13', 'manual',
  'add',
  '[{"id": "f0000000-0000-4000-8000-0000000000d1", "parent_task_id": null, "topic_id": "d0000000-0000-4000-8000-000000000002",
     "type": "feynman", "title": "Eklenen Feynman", "instructions": "x", "target_count": null, "estimated_minutes": 25,
     "due_date": "2030-01-11", "plan_reason": null}]',
  '{}'
);
select is(
  public.apply_weekly_plan_run('aaaaaaaa-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004'),
  '{"deleted": 0, "inserted": 1}'::jsonb,
  'an add run only inserts'
);
select ok(
  exists (select 1 from public.tasks where id = 'e0000000-0000-4000-8000-000000000009'),
  'the untouched plan task is still there'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.revert_weekly_plan_run('10000000-0000-4000-8000-000000000004'),
  '{"runs": 1, "kept": 0, "removed": 1, "restored": 0}'::jsonb,
  'undoing an add run takes away only what it added'
);
reset role;

select * from finish();
rollback;
