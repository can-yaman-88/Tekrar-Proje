-- MAS as a day planner (migration 20261120000000).
-- Run with: npx supabase test db
--
-- Proves that a task can carry a time, a priority and a checklist (a bad one
-- is refused, a task without a day has no time); that a routine writes one
-- task per day it comes on, today and ahead only, never for a frozen project
-- and never twice; that changing a routine changes its open tasks and a day
-- taken out takes its task away, while a finished one stays; that closing a
-- day moves its open tasks on and skips the routine ones, reopening puts them
-- back, and the app cannot mark a day closed by hand; and that another
-- student's routines and days stay out of reach.
begin;
select plan(21);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'day-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'day-b@tekrar.test', 'x', now(), now(), now());
update public.profiles set timezone = 'UTC'
 where id in ('aaaaaaaa-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-0000000000d2');

insert into public.mas_projects (id, user_id, title, status) values
  ('a2d00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Portfolyo', 'active'),
  ('a2d00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Uyuyan', 'paused');
insert into public.mas_routines (id, user_id, title, weekdays, starts_on) values
  ('c2d00000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000d2', 'Başkasının rutini', '{1,2,3,4,5,6,7}',
   (now() at time zone 'UTC')::date);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 1. A task's time, priority and checklist
-- ---------------------------------------------------------------------------
insert into public.mas_tasks (id, user_id, title, scheduled_date, start_time, priority, checklist, consumes_capacity) values
  ('e2d00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Market', (now() at time zone 'UTC')::date,
   '18:30', 2, '[{"id":"a","text":"Süt","done":false},{"id":"b","text":"Ekmek","done":true}]', false);
select is(
  (select row(start_time, priority, jsonb_array_length(checklist))::text from public.mas_tasks where id = 'e2d00000-0000-4000-8000-000000000001'),
  '(18:30:00,2,2)',
  'a task keeps its time of day, its priority and its checklist'
);

select throws_ok(
  $$ update public.mas_tasks set checklist = '[{"id":"a","text":"","done":false}]' where id = 'e2d00000-0000-4000-8000-000000000001' $$,
  '23514', null,
  'a checklist step needs words'
);

select throws_ok(
  $$ update public.mas_tasks set priority = 4 where id = 'e2d00000-0000-4000-8000-000000000001' $$,
  '23514', null,
  'priority is 0 to 3'
);

update public.mas_tasks set scheduled_date = null where id = 'e2d00000-0000-4000-8000-000000000001';
select is(
  (select start_time from public.mas_tasks where id = 'e2d00000-0000-4000-8000-000000000001'),
  null,
  'a task taken off its day leaves its time behind'
);

-- ---------------------------------------------------------------------------
-- 2. Routines write their days
-- ---------------------------------------------------------------------------
insert into public.mas_routines (id, user_id, title, weekdays, start_time, estimated_minutes, checklist) values
  ('c2d00000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1', '  Sabah   koşusu ', '{7,1,2,3,4,5,6,1}', '07:30', 45,
   '[{"id":"s","text":"Isın","done":true}]');
insert into public.mas_routines (id, user_id, project_id, title, weekdays) values
  ('c2d00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'a2d00000-0000-4000-8000-000000000002', 'Uyuyan projenin rutini', '{1,2,3,4,5,6,7}');

select is(
  (select row(title, weekdays, starts_on = (now() at time zone 'UTC')::date, consumes_capacity)::text
     from public.mas_routines where id = 'c2d00000-0000-4000-8000-000000000001'),
  '("Sabah koşusu","{1,2,3,4,5,6,7}",t,f)',
  'a routine is tidied: its words trimmed, its days sorted once each, it starts today, an everyday one takes no study time'
);

select is(public.ensure_mas_routine_tasks(null, 3), 3, 'three days of an everyday routine are written; the frozen project''s routine writes nothing');
select is(public.ensure_mas_routine_tasks(null, 3), 0, 'the same days are never written twice');
select is(public.ensure_mas_routine_tasks((now() at time zone 'UTC')::date - 5, 1), 0, 'no day before today is written');

select is(
  (select row(title, start_time, estimated_minutes, checklist -> 0 ->> 'done')::text
     from public.mas_tasks
    where routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date),
  '("Sabah koşusu",07:30:00,45,false)',
  'a routine''s day is an ordinary task with its time, minutes and unticked steps'
);

-- Today's is done, tomorrow's is moved by hand.
update public.mas_tasks set status = 'done'
 where routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date;
update public.mas_tasks set scheduled_date = scheduled_date + 5
 where routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date + 1;

update public.mas_routines set title = 'Akşam koşusu', start_time = '19:00' where id = 'c2d00000-0000-4000-8000-000000000001';
select is(
  (select array_agg(row(title, start_time)::text order by routine_date)
     from public.mas_tasks where routine_id = 'c2d00000-0000-4000-8000-000000000001'),
  array['("Sabah koşusu",07:30:00)', '("Akşam koşusu",07:30:00)', '("Akşam koşusu",19:00:00)'],
  'a changed routine renames its open days; a finished day stays as it was, a day moved by hand keeps its time'
);

-- The day after tomorrow is taken out of the routine.
update public.mas_routines
   set weekdays = array_remove('{1,2,3,4,5,6,7}'::smallint[], extract(isodow from (now() at time zone 'UTC')::date + 2)::smallint)
 where id = 'c2d00000-0000-4000-8000-000000000001';
select is(
  (select count(*)::int from public.mas_tasks where routine_id = 'c2d00000-0000-4000-8000-000000000001'),
  2,
  'a day taken out of a routine takes its open task away'
);

-- ---------------------------------------------------------------------------
-- 3. "Günü kapat" and "Günü yeniden aç"
-- ---------------------------------------------------------------------------
insert into public.mas_tasks (id, user_id, title, scheduled_date, start_time, consumes_capacity) values
  ('e2d00000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Fatura öde', (now() at time zone 'UTC')::date, '10:00', false),
  ('e2d00000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Mail yaz', (now() at time zone 'UTC')::date, null, false);
update public.mas_tasks set status = 'todo'
 where routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date;

select is(
  public.close_mas_day((now() at time zone 'UTC')::date, null, false, 'Yorucu ama iyi', 3::smallint) - 'to',
  '{"moved": 2, "skipped": 1}'::jsonb,
  'closing the day moves its two open tasks on and skips the routine''s'
);

select is(
  (select array_agg(row(scheduled_date - (now() at time zone 'UTC')::date, start_time)::text order by title)
     from public.mas_tasks where id in ('e2d00000-0000-4000-8000-000000000002', 'e2d00000-0000-4000-8000-000000000003')),
  array['(1,)', '(1,)'],
  'they are on the next day, without their times'
);

select is(
  (select row(reflection, energy, closed_at is not null)::text from public.mas_day_plans where day = (now() at time zone 'UTC')::date),
  '("Yorucu ama iyi",3,t)',
  'the day is closed with its evening note'
);

select lives_ok(
  $$ insert into public.mas_day_plans (user_id, day, intention) values ('aaaaaaaa-0000-4000-8000-0000000000d1', (now() at time zone 'UTC')::date, 'Raporu bitir')
     on conflict (user_id, day) do update set user_id = excluded.user_id, day = excluded.day, intention = excluded.intention $$,
  'the app writes a day''s words as an upsert, its key columns included'
);

select throws_ok(
  $$ update public.mas_day_plans set closed_at = null where day = (now() at time zone 'UTC')::date $$,
  '42501', null,
  'the app cannot reopen a day by hand'
);

select throws_ok(
  $$ select public.close_mas_day((now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date - 1) $$,
  '22023', null,
  'open tasks only move to a later day'
);

select is(public.reopen_mas_day((now() at time zone 'UTC')::date) ->> 'restored', '3', 'reopening puts all three back');
select is(
  (select array_agg(row(status, scheduled_date = (now() at time zone 'UTC')::date, start_time)::text order by title)
     from public.mas_tasks
    where id in ('e2d00000-0000-4000-8000-000000000002', 'e2d00000-0000-4000-8000-000000000003')
       or (routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date)),
  array['(todo,t,10:00:00)', '(todo,t,)', '(todo,t,07:30:00)'],
  'with their day, their time and the routine task open again'
);

-- ---------------------------------------------------------------------------
-- 4. Deleting a routine, and another student's rows
-- ---------------------------------------------------------------------------
update public.mas_tasks set status = 'done'
 where routine_id = 'c2d00000-0000-4000-8000-000000000001' and routine_date = (now() at time zone 'UTC')::date;
delete from public.mas_routines where id = 'c2d00000-0000-4000-8000-000000000001';
select is(
  (select array_agg(row(title, status, routine_id is null)::text) from public.mas_tasks where title in ('Akşam koşusu', 'Sabah koşusu')),
  array['("Sabah koşusu",done,t)'],
  'a deleted routine takes its open days with it; a finished one stays, as an ordinary task'
);

select is((select count(*)::int from public.mas_routines where id = 'c2d00000-0000-4000-8000-0000000000bb'), 0, 'another student''s routine is not seen');

select * from finish();
rollback;
