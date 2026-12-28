-- Çalışma düzeni: the student's own shape of study, in the database.
-- Run with: npx supabase test db
--
-- Proves that a topic is finished by the rules of the student's own style, that
-- its first review comes on that style's day and in its words, that changing
-- style never opens a finished topic again and never deletes work, that trying
-- a style and going back changes nothing (whatever the topic: outside the
-- cycle, archived, reviewed long ago), that the mark of an old style only keeps
-- a topic finished, and that nobody else can be changed.
begin;
select plan(61);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select ('5555555' || n || '-7000-4000-8000-000000000001')::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'duzen-' || n || '@tekrar.test', 'x', now(), now(), now()
  from generate_series(1, 4) n;

-- 1 standard (a new account), 2 feynman (an account from before), 3 simple, 4 changes styles.
select results_eq(
  $$select distinct study_style from public.profiles where id::text like '5555555%-7000-4000-8000-000000000001'$$,
  array['standard'], 'a new account starts on Çalış ve soru çöz');
update public.profiles set study_style = 'feynman' where id in ('55555552-7000-4000-8000-000000000001', '55555554-7000-4000-8000-000000000001');
update public.profiles set study_style = 'simple' where id = '55555553-7000-4000-8000-000000000001';
update public.profiles
   set blocked_weekdays = '{}', review_push_hour = extract(hour from (now() at time zone timezone))::smallint, review_push_sent_on = null
 where id::text like '5555555%-7000-4000-8000-000000000001';

select throws_ok(
  $$update public.profiles set study_style = 'hizli' where id = '55555551-7000-4000-8000-000000000001'$$,
  '23514', null, 'only the three styles');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'study_style', 'UPDATE'),
  'a style is changed through set_study_style, never by writing the column');
select ok(not has_function_privilege('anon', 'public.set_study_style(text)', 'EXECUTE'), 'nobody without an account');

insert into public.courses (id, user_id, name)
select ('c700000' || n || '-7000-4000-8000-000000000001')::uuid, ('5555555' || n || '-7000-4000-8000-000000000001')::uuid, 'Statik'
  from generate_series(1, 4) n;

insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle)
select ('a700000' || n || '-7000-4000-8000-00000000000' || k)::uuid, ('5555555' || n || '-7000-4000-8000-000000000001')::uuid,
       ('c700000' || n || '-7000-4000-8000-000000000001')::uuid, 'Konu ' || k, k, 0, true
  from generate_series(1, 4) n cross join generate_series(1, 6) k;

-- ---------------------------------------------------------------------------
-- When a topic is finished
-- ---------------------------------------------------------------------------
select ok(public.loop_finished_by('standard', array['concept_note', 'quiz']), 'standard: studied and ten questions');
select ok(public.loop_finished_by('standard', array['feynman', 'quiz']), 'standard: an explanation stands in for the study');
select ok(not public.loop_finished_by('standard', array['concept_note', 'feynman']), 'standard: not without the questions');
select ok(not public.loop_finished_by('standard', array['quiz']), 'standard: not by the questions alone');
select ok(public.loop_finished_by('feynman', array['feynman', 'quiz']), 'feynman: the page and the quiz, as always');
select ok(not public.loop_finished_by('feynman', array['concept_note', 'quiz']), 'feynman: not without the page');
select ok(public.loop_finished_by('simple', array['concept_note']), 'simple: one sitting');
select ok(not public.loop_finished_by('simple', array['advanced_problems']), 'simple: the harder set is extra');
select ok(not public.loop_finished_by(null, array['concept_note', 'feynman', 'quiz']), 'no style, no answer');

-- ---------------------------------------------------------------------------
-- The first review comes on the style's own day
-- ---------------------------------------------------------------------------
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status)
select ('b700000' || n || '-7000-4000-8000-0000000000' || k || s.i)::uuid, ('5555555' || n || '-7000-4000-8000-000000000001')::uuid,
       ('a700000' || n || '-7000-4000-8000-00000000000' || k)::uuid, s.type::public.task_type, s.type, current_date, 'manual', 'pending'
  from generate_series(1, 4) n cross join generate_series(1, 6) k
 cross join (values (1, 'concept_note'), (2, 'feynman'), (3, 'quiz')) as s(i, type);

select set_config('test.today', public.user_today('55555551-7000-4000-8000-000000000001')::text, true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555551-7000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_task_status('b7000001-7000-4000-8000-000000000011', 'completed', null, 4::smallint)$$, 'standard: studied');
select is((select next_review_on from public.topics where id = 'a7000001-7000-4000-8000-000000000001'), null, 'standard: still in the loop');
select lives_ok($$select public.set_task_status('b7000001-7000-4000-8000-000000000013', 'completed', null, 4::smallint)$$, 'standard: ten questions done');
select is((select next_review_on - current_setting('test.today')::date from public.topics where id = 'a7000001-7000-4000-8000-000000000001'),
  3, 'standard: first review three days out');
select is((select repetitions from public.topics where id = 'a7000001-7000-4000-8000-000000000001'), 1, 'standard: one repetition');

select set_config('request.jwt.claims', '{"sub":"55555553-7000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_task_status('b7000003-7000-4000-8000-000000000011', 'completed', null, 4::smallint)$$, 'simple: the one sitting');
select is((select next_review_on - current_setting('test.today')::date from public.topics where id = 'a7000003-7000-4000-8000-000000000001'),
  2, 'simple: first review two days out');
select is((select array_agg(concept_done) from public.topic_loop_steps()), array[true], 'the study sitting is told to the planners');

select set_config('request.jwt.claims', '{"sub":"55555552-7000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$select public.set_task_status('b7000002-7000-4000-8000-000000000012', 'completed', null, 4::smallint);
                  select public.set_task_status('b7000002-7000-4000-8000-000000000013', 'completed', null, 4::smallint)$$, 'feynman: page and quiz');
select is((select next_review_on - current_setting('test.today')::date from public.topics where id = 'a7000002-7000-4000-8000-000000000001'),
  6, 'feynman: six days, as before');
reset role;

-- ---------------------------------------------------------------------------
-- The review job writes the review in the student's own style
-- ---------------------------------------------------------------------------
delete from public.tasks where status = 'pending' and user_id::text like '5555555%-7000-4000-8000-000000000001' and user_id <> '55555554-7000-4000-8000-000000000001';
update public.topics set next_review_on = current_setting('test.today')::date, review_task_on = null
 where next_review_on is not null and user_id::text like '5555555%-7000-4000-8000-000000000001';
select is(public.create_due_review_tasks(p.id, current_setting('test.today')::date, 5, null) ->> 'topics', '1', p.study_style || ': one review due')
  from public.profiles p where p.id in ('55555552-7000-4000-8000-000000000001', '55555553-7000-4000-8000-000000000001') order by p.study_style;
select results_eq(
  $$select title, target_count::integer, estimated_minutes::integer from public.tasks where type = 'spaced_review'
     and user_id in ('55555552-7000-4000-8000-000000000001', '55555553-7000-4000-8000-000000000001') order by title$$,
  $$values ('Tekrar: Konu 1 — 5 soru', 5, 15), ('Tekrar: Konu 1 — aklında kalanı yaz', null::integer, 10)$$,
  'five questions in one style, what is remembered in the other');

-- ---------------------------------------------------------------------------
-- Changing style: account 4, on the loop with a Feynman page.
--   Konu 1  finished (page and quiz), reviewed on schedule
--   Konu 2  studied and quizzed, no page: unfinished here, finished in standard
--   Konu 3  concept page only
--   Konu 4  finished before reviews were kept: no schedule at all
--   Konu 5  concept page, page and quiz: finished in every style
--   Konu 6  untouched
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555554-7000-4000-8000-000000000001","role":"authenticated"}', true);
select public.set_task_status(('b7000004-7000-4000-8000-0000000000' || x)::uuid, 'completed', null, 4::smallint)
  from unnest(array['12', '13', '21', '23', '31', '51', '52', '53']) as x;
reset role;
update public.topics set loop_preserved_steps = '{feynman,quiz}' where id = 'a7000004-7000-4000-8000-000000000004';
select set_config('test.before', (select jsonb_object_agg(id, to_jsonb(tp) - 'updated_at')::text from public.topics tp where user_id = '55555554-7000-4000-8000-000000000001'), true);

set local role authenticated;
select throws_ok($$select public.set_study_style('hizli')$$, '22023', null, 'an unknown style is refused');
select is(public.set_study_style('feynman') ->> 'changed', 'false', 'the style they are on: nothing to do');
select is(public.set_study_style('standard'), '{"style": "standard", "changed": true, "kept": 0, "started": 1}'::jsonb,
  'to standard: Konu 2 counts as finished now');
select is((select next_review_on - current_setting('test.today')::date from public.topics where id = 'a7000004-7000-4000-8000-000000000002'),
  3, 'and its reviews start on the new style''s day');

select is(public.set_study_style('feynman'), '{"style": "feynman", "changed": true, "kept": 0, "started": 0}'::jsonb, 'back again');
select is(
  (select jsonb_object_agg(id, to_jsonb(tp) - 'updated_at') from public.topics tp where user_id = '55555554-7000-4000-8000-000000000001'),
  current_setting('test.before')::jsonb, 'trying a style and going back leaves every topic as it was');

select is(public.set_study_style('simple') ->> 'started', '2', 'to one sitting: Konu 2 and Konu 3 are finished');
select lives_ok($$select public.log_topic_review('a7000004-7000-4000-8000-000000000003', 4::smallint)$$, 'and Konu 3 gets reviewed');
select is(public.set_study_style('standard') ->> 'kept', '1', 'to standard: Konu 3 stays finished');
select is((select loop_style from public.topics where id = 'a7000004-7000-4000-8000-000000000003'), 'simple', 'because it was, under the old style');
reset role;
select ok(public.topic_loop_finished('55555554-7000-4000-8000-000000000001', 'a7000004-7000-4000-8000-000000000003'), 'a finished topic is not opened again');
select ok(not public.topic_loop_finished('55555554-7000-4000-8000-000000000001', 'a7000004-7000-4000-8000-000000000006'), 'an untouched one is not finished by it');
select is((select count(*)::integer from public.tasks where user_id = '55555554-7000-4000-8000-000000000001'), 18, 'no task is added or deleted');
select is((select count(*)::integer from public.topics where user_id <> '55555554-7000-4000-8000-000000000001' and loop_style is not null), 0, 'nobody else''s topics change');
select is((select study_style from public.profiles where id = '55555552-7000-4000-8000-000000000001'), 'feynman', 'nor their style');

-- Taken back after a delete, a topic keeps the style it was finished under.
set local role authenticated;
select set_config('test.batch', public.apply_topic_course_batch(p_kind => 'manage_topics', p_label => 'Konu silindi',
  p_ops => '{"delete": ["a7000004-7000-4000-8000-000000000003"]}'::jsonb) ->> 'batch_id', true);
select lives_ok($$select public.revert_undo_batch(current_setting('test.batch')::uuid)$$, 'a deleted topic comes back');
select is((select loop_style from public.topics where id = 'a7000004-7000-4000-8000-000000000003'), 'simple', 'with the style it was finished under');
reset role;

-- ---------------------------------------------------------------------------
-- İnceleme P1.1, P1.2: trying a style leaves no mark, whatever the topic
--   (account 5, on the original loop; every topic studied and quizzed, no page:
--   unfinished here, finished in standard and simple)
--   Konu 1  in the cycle, never reviewed
--   Konu 2  outside the study cycle
--   Konu 3  marked "işlenmedi"
--   Konu 4  reviewed long ago, from before the loop had an end, schedule cleared since
--   Konu 5, 6 and three more  in an archived course
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select ('5555555' || n || '-7000-4000-8000-000000000001')::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'duzen-' || n || '@tekrar.test', 'x', now(), now(), now()
  from generate_series(5, 6) n;
update public.profiles set study_style = 'feynman', blocked_weekdays = '{}' where id = '55555555-7000-4000-8000-000000000001';
insert into public.courses (id, user_id, name, archived_at) values
  ('c7000005-7000-4000-8000-000000000001', '55555555-7000-4000-8000-000000000001', 'Statik', null),
  ('c0000005-7000-4000-8000-000000000001', '55555555-7000-4000-8000-000000000001', 'Eski ders', now()); -- first by course id
insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle, not_covered, last_reviewed_at)
select ('a7000005-7000-4000-8000-00000000000' || k)::uuid, '55555555-7000-4000-8000-000000000001',
       (case when k >= 5 then 'c0000005' else 'c7000005' end || '-7000-4000-8000-000000000001')::uuid,
       'Konu ' || k, k, 0, k <> 2, k = 3, case when k = 4 then now() - interval '40 days' end
  from generate_series(1, 9) k;
insert into public.topic_review_events (user_id, topic_id, reviewed_on, source, quality, ease_before, ease_after, interval_before, interval_after,
                                        repetitions_before, repetitions_after, created_at)
values ('55555555-7000-4000-8000-000000000001', 'a7000005-7000-4000-8000-000000000004', current_date - 40, 'task', 4, 2.5, 2.5, 0, 1, 0, 1, now() - interval '40 days');
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at)
select ('b7000005-7000-4000-8000-0000000000' || k || s.i)::uuid, '55555555-7000-4000-8000-000000000001',
       ('a7000005-7000-4000-8000-00000000000' || k)::uuid, s.type::public.task_type, s.type, current_date - 41, 'manual', 'completed', now() - interval '41 days'
  from generate_series(1, 9) k cross join (values (1, 'concept_note'), (3, 'quiz')) as s(i, type);
select set_config('test.before', (select jsonb_object_agg(id, to_jsonb(tp) - 'updated_at')::text from public.topics tp where user_id = '55555555-7000-4000-8000-000000000001'), true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-7000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.set_study_style('standard'), '{"style": "standard", "changed": true, "kept": 0, "started": 2}'::jsonb,
  'to standard: only the topics that get reviews start one, never an archived course''s');
select results_eq(
  $$select right(id::text, 1), next_review_on - current_setting('test.today')::date from public.topics
     where user_id = '55555555-7000-4000-8000-000000000001' and next_review_on is not null order by id$$,
  $$values ('1', 3), ('4', 3)$$, 'archived topics take no place in the three a day');
select public.set_study_style('simple');
select is(public.set_study_style('feynman'), '{"style": "feynman", "changed": true, "kept": 0, "started": 0}'::jsonb, 'back again, through a third style');
select is(
  (select jsonb_object_agg(id, to_jsonb(tp) - 'updated_at') from public.topics tp where user_id = '55555555-7000-4000-8000-000000000001'),
  current_setting('test.before')::jsonb, 'no topic is called finished for having been tried in another style, old reviews or not');
reset role;
select is((select count(*)::integer from public.topics tp where user_id = '55555555-7000-4000-8000-000000000001'
             and public.topic_loop_finished(tp.user_id, tp.id)), 0, 'so their missing step is planned again');

-- What was finished in a style stays finished, an archived course's too, and is told once it is active.
update public.profiles set study_style = 'standard' where id = '55555555-7000-4000-8000-000000000001';
set local role authenticated;
select is(public.set_study_style('feynman') ->> 'kept', '4', 'finished under standard: the four of the active course are told');
reset role;
select is((select count(*)::integer from public.topics where user_id = '55555555-7000-4000-8000-000000000001' and loop_style = 'standard'), 9,
  'and all nine stay finished');

-- ---------------------------------------------------------------------------
-- P1.5: the mark keeps a topic finished, it never finishes one
-- ---------------------------------------------------------------------------
set local role authenticated;
select public.set_task_status('b7000005-7000-4000-8000-000000000013', 'pending');
set constraints all immediate;
set constraints all deferred;
select is((select loop_style from public.topics where id = 'a7000005-7000-4000-8000-000000000001'), null, 'unticked: the topic is open again, in today''s style');
delete from public.tasks where id = 'b7000005-7000-4000-8000-000000000021';
set constraints all immediate;
set constraints all deferred;
select is((select loop_style from public.topics where id = 'a7000005-7000-4000-8000-000000000002'), null, 'so does a deleted one');
reset role;
update public.topics set loop_preserved_steps = '{concept_note,quiz}' where id = 'a7000005-7000-4000-8000-000000000003';
delete from public.tasks where topic_id = 'a7000005-7000-4000-8000-000000000003';
set constraints all immediate;
set constraints all deferred;
select is((select loop_style from public.topics where id = 'a7000005-7000-4000-8000-000000000003'), 'standard', 'but not one whose finished steps were kept');
set local role authenticated;
select set_config('test.batch', public.reset_topic_loop_steps(
  '[{"topic_id": "a7000005-7000-4000-8000-000000000003", "steps": ["quiz"]}]'::jsonb, 'Sıfırla') ->> 'batch_id', true);
set constraints all immediate;
set constraints all deferred;
select is((select loop_style from public.topics where id = 'a7000005-7000-4000-8000-000000000003'), null, 'a reset step opens the topic');
select public.revert_undo_batch(current_setting('test.batch')::uuid);
set constraints all immediate;
set constraints all deferred;
select is((select loop_style from public.topics where id = 'a7000005-7000-4000-8000-000000000003'), 'standard', 'and its undo finishes it again');

-- P1.4: the mark is the app's to write.
select throws_ok($$update public.topics set loop_style = 'simple' where id = 'a7000005-7000-4000-8000-000000000001'$$,
  '42501', null, 'the student''s own session cannot write the mark');
select throws_ok($$update public.topics set loop_credited_at = now() where id = 'a7000005-7000-4000-8000-000000000001'$$,
  '42501', null, 'nor the moment behind it');
select lives_ok($$update public.topics set title = 'Konu 1 (yeni ad)' where id = 'a7000005-7000-4000-8000-000000000001'$$, 'the rest of a topic is theirs');
reset role;

-- ---------------------------------------------------------------------------
-- P1.6: an old homework score is not the sitting's
-- ---------------------------------------------------------------------------
update public.profiles set study_style = 'simple', review_push_hour = extract(hour from (now() at time zone timezone))::smallint
 where id = '55555556-7000-4000-8000-000000000001';
insert into public.courses (id, user_id, name) values ('c7000006-7000-4000-8000-000000000001', '55555556-7000-4000-8000-000000000001', 'Tarih');
insert into public.topics (id, user_id, course_id, title, week_number, "position", in_study_cycle)
values ('a7000006-7000-4000-8000-000000000001', '55555556-7000-4000-8000-000000000001', 'c7000006-7000-4000-8000-000000000001', 'Konu 1', 1, 0, true);
insert into public.tasks (id, user_id, topic_id, type, title, due_date, source, status, completed_at, target_count, completed_count, correct_count)
values ('b7000006-7000-4000-8000-000000000010', '55555556-7000-4000-8000-000000000001', 'a7000006-7000-4000-8000-000000000001',
        'problem_set', 'Ödev 1', current_date - 3, 'homework', 'completed', now() - interval '3 days', 10, 10, 2),
       ('b7000006-7000-4000-8000-000000000011', '55555556-7000-4000-8000-000000000001', 'a7000006-7000-4000-8000-000000000001',
        'concept_note', 'Çalış', current_date, 'manual', 'pending', null, null, 0, null);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555556-7000-4000-8000-000000000001","role":"authenticated"}', true);
select public.set_task_status('b7000006-7000-4000-8000-000000000011', 'completed', null, 4::smallint);
reset role;
select is((select next_review_on - public.user_today(user_id) from public.topics where id = 'a7000006-7000-4000-8000-000000000001'), 2,
  'simple: first review two days out, whatever an old homework scored');

-- P1.2: no reminder about a course that is put away.
insert into public.push_tokens (user_id, token, platform) values ('55555556-7000-4000-8000-000000000001', 'ExponentPushToken[duzen-6]', 'ios');
update public.topics set next_review_on = public.user_today(user_id) where id = 'a7000006-7000-4000-8000-000000000001';
update public.courses set archived_at = now() where id = 'c7000006-7000-4000-8000-000000000001';
select is(public.send_review_reminders(), 0, 'an archived course sends no reminder');
update public.courses set archived_at = null where id = 'c7000006-7000-4000-8000-000000000001';
update public.profiles set review_push_sent_on = null where id = '55555556-7000-4000-8000-000000000001';
select is(public.send_review_reminders(), 1, 'the same topic does once the course is back');

select * from finish();
rollback;
