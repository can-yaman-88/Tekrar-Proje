-- Modül kapatma on the server: a part that is off gets no work.
-- Run with: npx supabase test db
--
-- Proves that turning Aralıklı tekrar off makes no review task and no review
-- reminder, that turning Defter off writes nothing into the mistake book, that
-- turning a part on again goes on from where it was, and that nothing the
-- student has is deleted or changed by it.
begin;
select plan(28);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Two students with the same term: one topic whose loop is finished and whose
-- review is due, a phone that takes reminders at this very hour. A turns
-- parts off, B keeps everything on.
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-6000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kapali-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-6000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kapali-b@tekrar.test', 'x', now(), now(), now());

update public.profiles
   set hidden_modules = '{}',
       blocked_weekdays = '{}',
       review_push_hour = extract(hour from (now() at time zone timezone))::smallint,
       review_push_sent_on = null
 where id in ('aaaaaaaa-6000-4000-8000-000000000001', 'bbbbbbbb-6000-4000-8000-000000000001');

insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[kapali-modul-a]', 'aaaaaaaa-6000-4000-8000-000000000001', 'android'),
  ('ExponentPushToken[kapali-modul-b]', 'bbbbbbbb-6000-4000-8000-000000000001', 'android');

insert into public.courses (id, user_id, name) values
  ('c6000000-6000-4000-8000-00000000000a', 'aaaaaaaa-6000-4000-8000-000000000001', 'Statik'),
  ('c6000000-6000-4000-8000-00000000000b', 'bbbbbbbb-6000-4000-8000-000000000001', 'Statik');

insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle) values
  ('a6000000-6000-4000-8000-00000000000a', 'aaaaaaaa-6000-4000-8000-000000000001', 'c6000000-6000-4000-8000-00000000000a', 'Moment', 1, 0, true),
  ('a6000000-6000-4000-8000-00000000000b', 'bbbbbbbb-6000-4000-8000-000000000001', 'c6000000-6000-4000-8000-00000000000b', 'Moment', 1, 0, true);

insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at)
select gen_random_uuid(), t.user_id, t.id, step.type::public.task_type, step.type, current_date - 10, 'manual', 'completed', now() - interval '10 days'
  from public.topics t
 cross join (values ('concept_note'), ('feynman'), ('quiz')) as step(type)
 where t.id in ('a6000000-6000-4000-8000-00000000000a', 'a6000000-6000-4000-8000-00000000000b');

update public.topics
   set next_review_on = public.user_today(user_id), repetitions = 2, interval_days = 6, review_task_on = null
 where id in ('a6000000-6000-4000-8000-00000000000a', 'a6000000-6000-4000-8000-00000000000b');

-- Both on the same calendar; asked here, because a student may not call user_today.
select set_config('test.today', public.user_today('aaaaaaaa-6000-4000-8000-000000000001')::text, true);

-- ---------------------------------------------------------------------------
-- The one check
-- ---------------------------------------------------------------------------
select ok(public.module_open('aaaaaaaa-6000-4000-8000-000000000001', 'spaced_review'), 'a part is on until the student turns it off');
select ok(public.module_open(gen_random_uuid(), 'spaced_review'), 'and on for an account that is not there');

-- The student turns two parts off, as the site does: on their own profile.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-6000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ update public.profiles set hidden_modules = array['spaced_review', 'notebook']
      where id = 'aaaaaaaa-6000-4000-8000-000000000001' $$,
  'Aralıklı tekrar is a part that can be turned off'
);
select throws_ok(
  $$ select public.module_open('bbbbbbbb-6000-4000-8000-000000000001', 'notebook') $$,
  '42501', NULL, 'a student cannot ask it about another account'
);
reset role;

select ok(not public.module_open('aaaaaaaa-6000-4000-8000-000000000001', 'spaced_review'), 'off for the one who turned it off');
select ok(public.module_open('aaaaaaaa-6000-4000-8000-000000000001', 'cards'), 'their other parts stay on');
select ok(public.module_open('bbbbbbbb-6000-4000-8000-000000000001', 'spaced_review'), 'and so does everything of the other student');

-- ---------------------------------------------------------------------------
-- Aralıklı tekrar off: no review task
-- ---------------------------------------------------------------------------
select is(
  public.create_due_review_tasks('aaaaaaaa-6000-4000-8000-000000000001', current_setting('test.today')::date, 3, null) ->> 'tasks',
  '0', 'the review job makes no task for a student who turned reviews off'
);
select is(
  public.create_due_review_tasks('bbbbbbbb-6000-4000-8000-000000000001', current_setting('test.today')::date, 3, null) ->> 'tasks',
  '1', 'the same topic gets its review where the part is on'
);

-- The same through the door the site and the phone app knock on.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-6000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.ensure_review_tasks(current_setting('test.today')::date, 3, 120) ->> 'tasks',
  '0', 'opening the day makes none either'
);
reset role;
select is(
  (select count(*)::int from public.tasks where user_id = 'aaaaaaaa-6000-4000-8000-000000000001' and type = 'spaced_review'),
  0, 'no review task is on the board'
);
select is(
  (select next_review_on from public.topics where id = 'a6000000-6000-4000-8000-00000000000a'),
  current_setting('test.today')::date,
  'the review schedule itself is kept as it was'
);

-- ---------------------------------------------------------------------------
-- … and no reminder
-- ---------------------------------------------------------------------------
select is(public.send_review_reminders(), 1, 'one reminder goes out: to the student whose reviews are on');
select is(
  (select review_push_sent_on from public.profiles where id = 'aaaaaaaa-6000-4000-8000-000000000001'),
  null::date, 'the other one was not reminded'
);
select isnt(
  (select review_push_sent_on from public.profiles where id = 'bbbbbbbb-6000-4000-8000-000000000001'),
  null::date, 'this one was'
);

-- ---------------------------------------------------------------------------
-- Defter off: a report and a session note write nothing into the book
-- ---------------------------------------------------------------------------
select is(
  public.apply_checkin_mistakes(
    'aaaaaaaa-6000-4000-8000-000000000001', null,
    '[{"topic_id":"a6000000-6000-4000-8000-00000000000a","body":"Momentin işaretini ters aldım"}]'::jsonb
  ),
  0, 'a report writes no mistake with the book turned off'
);
select is(
  public.apply_checkin_mistakes(
    'bbbbbbbb-6000-4000-8000-000000000001', null,
    '[{"topic_id":"a6000000-6000-4000-8000-00000000000b","body":"Momentin işaretini ters aldım"}]'::jsonb
  ),
  1, 'and writes it where the book is on'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-6000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.record_session_debrief(
    'd6000000-6000-4000-8000-00000000000a',
    (select id from public.tasks where topic_id = 'a6000000-6000-4000-8000-00000000000a' and type = 'quiz'),
    current_setting('test.today')::date, 'overrun', 40, 25, 'procedure', 'Momentin işaretini ters aldım', null, true, null
  ) ->> 'book',
  'note_only', 'a session note stays a note'
);
reset role;
select is(
  (select count(*)::int from public.topic_mistakes where user_id = 'aaaaaaaa-6000-4000-8000-000000000001'),
  0, 'the book has nothing new in it'
);
select is(
  (select count(*)::int from public.session_debriefs where user_id = 'aaaaaaaa-6000-4000-8000-000000000001'),
  1, 'the note itself is kept'
);

-- ---------------------------------------------------------------------------
-- Notlar off: the search finds everything else, and notes again once it is on
-- ---------------------------------------------------------------------------
insert into public.notes (user_id, title, body) values ('aaaaaaaa-6000-4000-8000-000000000001', 'Moment özeti', 'Kapalı bölüm denemesi');
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-6000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.search_everything('moment ozeti')), 1, 'with Notlar on the search finds the note');
update public.profiles set hidden_modules = array_append(hidden_modules, 'notes') where id = 'aaaaaaaa-6000-4000-8000-000000000001';
select is((select count(*)::int from public.search_everything('moment ozeti')), 0, 'with Notlar off it does not');
select isnt((select count(*)::int from public.search_everything('statik')), 0, 'and still finds the rest');
reset role;

-- ---------------------------------------------------------------------------
-- On again: everything goes on from where it was
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-6000-4000-8000-000000000001","role":"authenticated"}';
update public.profiles set hidden_modules = '{}' where id = 'aaaaaaaa-6000-4000-8000-000000000001';
select is(
  public.ensure_review_tasks(current_setting('test.today')::date, 3, 120) ->> 'tasks',
  '1', 'turned on again, the waiting review comes to the board'
);
reset role;
select is(public.send_review_reminders(), 1, 'and its reminder goes out');
select is(
  (select repetitions from public.topics where id = 'a6000000-6000-4000-8000-00000000000a'),
  2, 'with the schedule it had before'
);

-- ---------------------------------------------------------------------------
-- What nobody else may call
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.create_due_review_tasks(uuid, date, integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.send_review_reminders()', 'execute')
  and not has_function_privilege('anon', 'public.module_open(uuid, text)', 'execute'),
  'the server''s jobs are still the server''s own'
);
select ok(has_function_privilege('service_role', 'public.module_open(uuid, text)', 'execute'), 'the server can ask');

select * from finish();
rollback;
