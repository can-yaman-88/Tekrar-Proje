-- Yarış Mühendisi: record_session_debrief and session_debriefs.
-- Run with: npx supabase test db
--
-- Proves that a concrete sentence becomes a mistake-book entry on the task's
-- topic (with the task), that the same open sentence is not written twice,
-- that a topic keeps at most three open entries (the fourth stays a note),
-- that a note without a sentence or about the session never enters the book,
-- that the same note sent twice (offline replay) lands once, that a new entry
-- takes the id the app chose for it, that the study
-- day is pulled into range, that a note says something, and that students
-- read and write only their own.
begin;
select plan(18);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'coach-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'coach-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c9f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Termodinamik'),
  ('c9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2', 'B dersi');
insert into public.topics (id, user_id, course_id, title, week_number, position, in_study_cycle) values
  ('d9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'c9f10000-0000-4000-8000-00000000000a', 'Carnot çevrimi', 3, 0, true),
  ('d9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2',
   'c9f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0, true);
insert into public.tasks (id, user_id, topic_id, type, title, due_date, status, source, estimated_minutes) values
  ('e9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'd9f10000-0000-4000-8000-000000000001', 'quiz', 'Carnot · 10 soru', current_date, 'pending', 'manual', 30),
  ('e9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000e2',
   'd9f10000-0000-4000-8000-0000000000bb', 'quiz', 'B görevi', current_date, 'pending', 'manual', 30);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000001', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 52,
    p_estimate_minutes => 30, p_cause => 'procedure',
    p_body => '  Carnot veriminde   sıcaklıkları Kelvin yerine Celsius aldım ',
    p_question => 'Seni yavaşlatan şey işlem adımı mıydı?', p_to_book => true) ->> 'book',
  'added', 'a concrete sentence becomes a mistake-book entry');

select is(
  (select m.body || ' | ' || (m.task_id = 'e9f10000-0000-4000-8000-000000000001')::text || ' | ' || (m.topic_id = 'd9f10000-0000-4000-8000-000000000001')::text
     from public.topic_mistakes m
     join public.session_debriefs d on d.mistake_id = m.id
    where d.id = 'f9f10000-0000-4000-8000-000000000001'),
  'Carnot veriminde sıcaklıkları Kelvin yerine Celsius aldım | true | true',
  'the entry keeps the student''s sentence (whitespace tidied), on the task''s topic, with the task');

select is(
  (select reason || ' ' || estimate_minutes || ' ' || actual_minutes || ' ' || cause || ' ' || local_date::text
     from public.session_debriefs where id = 'f9f10000-0000-4000-8000-000000000001'),
  'overrun 30 52 procedure ' || current_date::text,
  'the note keeps why it opened, the minutes, the chip and the study day');

select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000001', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 52,
    p_estimate_minutes => 30, p_body => 'Carnot veriminde sıcaklıkları Kelvin yerine Celsius aldım', p_to_book => true) ->> 'book',
  'added', 'the same note sent again (offline replay) answers what happened the first time');
select is(
  (select count(*)::int from public.session_debriefs where user_id = 'aaaaaaaa-0000-4000-8000-0000000000e1')
    * 10 + (select count(*)::int from public.topic_mistakes where user_id = 'aaaaaaaa-0000-4000-8000-0000000000e1'),
  11, '… and lands once: one note, one entry');

select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000002', 'e9f10000-0000-4000-8000-000000000001', current_date, 'unfinished', 20,
    p_body => 'carnot veriminde sıcaklıkları kelvin yerine celsius aldım', p_to_book => true) ->> 'book',
  'duplicate', 'the same sentence, still open, is not written twice');
select is(
  (select mistake_id from public.session_debriefs where id = 'f9f10000-0000-4000-8000-000000000002'),
  (select mistake_id from public.session_debriefs where id = 'f9f10000-0000-4000-8000-000000000001'),
  '… the note points at the entry already there');

select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000003', 'e9f10000-0000-4000-8000-000000000001', current_date, 'unfinished', 25,
    p_cause => 'distraction', p_body => 'Telefon yüzünden üç kez bölündüm', p_to_book => false) ->> 'book',
  'note_only', 'a note the app does not send to the book stays a note');
select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000004', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 45,
    p_cause => 'concept', p_to_book => true) ->> 'book',
  'note_only', 'a chip without a sentence never becomes an entry');

-- Two more concrete sentences fill the topic's three open places.
do $$
begin
  perform public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000005', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 45,
    p_body => 'İzotermal adımda işi pozitif yerine negatif işaretle yazdım', p_to_book => true);
  perform public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000006', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 45,
    p_body => 'Adyabatik adımda Q yerine W formülünü kullandım', p_to_book => true);
end $$;
select is(
  (public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000007', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 45,
    p_body => 'Verim formülünde payda ile payı ters yazdım', p_to_book => true))::jsonb - 'debrief_id' - 'mistake_id',
  '{"book": "topic_full", "open_count": 3}'::jsonb,
  'a topic keeps at most three open entries: the fourth stays a note');

update public.topic_mistakes set resolved_at = now()
 where body = 'Adyabatik adımda Q yerine W formülünü kullandım';
select is(
  public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000008', 'e9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 45,
    p_body => 'Verim formülünde payda ile payı ters yazdım', p_to_book => true,
    p_mistake_id => 'f9f10000-0000-4000-8000-0000000000f1') ->> 'book',
  'added', 'once one is resolved, there is room again');
select is(
  (select body from public.topic_mistakes where id = 'f9f10000-0000-4000-8000-0000000000f1'),
  'Verim formülünde payda ile payı ters yazdım',
  'the new entry takes the id the app chose, so the entry it already shows is the real one');

do $$
begin
  perform public.record_session_debrief(
    'f9f10000-0000-4000-8000-000000000009', 'e9f10000-0000-4000-8000-000000000001', current_date - 30, 'unfinished', 12,
    p_cause => 'estimate');
end $$;
select ok(
  (select local_date between current_date - 2 and current_date + 1
     from public.session_debriefs where id = 'f9f10000-0000-4000-8000-000000000009'),
  'a study day far in the past is pulled to yesterday at the earliest');

select throws_ok(
  $$select public.record_session_debrief('f9f10000-0000-4000-8000-00000000000a', 'e9f10000-0000-4000-8000-000000000001',
      current_date, 'overrun', 45, p_body => ' ')$$,
  '22023', 'Bir neden seç ya da bir cümle yaz.', 'a note must say something: a chip or a sentence');
select throws_ok(
  $$select public.record_session_debrief('f9f10000-0000-4000-8000-00000000000b', 'e9f10000-0000-4000-8000-000000000001',
      current_date, 'bored', 45, p_cause => 'concept')$$,
  '22023', null, 'an unknown reason is refused');
select throws_ok(
  $$select public.record_session_debrief('f9f10000-0000-4000-8000-00000000000c', 'e9f10000-0000-4000-8000-0000000000bb',
      current_date, 'overrun', 45, p_cause => 'concept')$$,
  'P0002', null, 'a note cannot be filed under another student''s task');
select throws_ok(
  $$insert into public.session_debriefs (id, user_id, topic_id, local_date, reason, actual_minutes, cause, book)
    values ('f9f10000-0000-4000-8000-00000000000d', 'aaaaaaaa-0000-4000-8000-0000000000e1',
            'd9f10000-0000-4000-8000-000000000001', current_date, 'overrun', 40, 'concept', 'note_only')$$,
  '42501', null, 'notes are written only through record_session_debrief');

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000e2","role":"authenticated"}';
select is(
  (select count(*)::int from public.session_debriefs),
  0, 'another student sees none of them');

select * from finish();
rollback;
