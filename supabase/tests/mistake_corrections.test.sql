-- "Doğrusu" on the mistake book (topic_mistakes.correction), the cards it
-- makes, and Settings' "Sınavları otomatik PDF olarak kaydet"
-- (profiles.auto_save_exams).
-- Run with: npx supabase test db
--
-- Proves that an entry without its correction asks for no card even with
-- "Otomatik kart" on, that writing the correction asks the card writer for
-- one (since 20261021000000 no card is made from the entry's words), that an
-- entry judged too vague is judged again once rewritten, that an older card
-- (concept behind) takes the correction, that a
-- blank or overlong correction is refused, that the student writes their own
-- entry's correction and not another's, and that exams are not saved as PDFs
-- until the student says so.
begin;
select plan(11);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'corr-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'corr-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c8f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Matematik'),
  ('c8f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000d2', 'B dersi');
insert into public.topics (id, user_id, course_id, title, week_number, position, in_study_cycle) values
  ('d8f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1',
   'c8f10000-0000-4000-8000-00000000000a', 'İntegral', 1, 0, true),
  ('d8f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000d2',
   'c8f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0, true);

select is(
  (select auto_save_exams from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000000d1'),
  false, 'a new student''s exams are not saved as PDFs by themselves');

update public.profiles set cards_from_mistakes = true where id = 'aaaaaaaa-0000-4000-8000-0000000000d1';
insert into public.topic_mistakes (id, user_id, topic_id, body, concept) values
  ('f8f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1',
   'd8f10000-0000-4000-8000-000000000001', 'Kısmi integralde u''yu yanlış seçtim', 'Kısmi integral'),
  ('f8f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000d1',
   'd8f10000-0000-4000-8000-000000000001', 'Sınırları değiştirmeyi unuttum', 'Değişken değiştirme');
select is(
  (select count(*)::int from public.cards where mistake_id = 'f8f10000-0000-4000-8000-000000000001')
    + (select count(*)::int from public.topic_mistakes where card_pending_since is not null
        and id = 'f8f10000-0000-4000-8000-000000000001'),
  0, 'with "Otomatik kart" on, an entry without its correction makes no card and asks for none');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';

update public.profiles set auto_save_exams = true where id = 'aaaaaaaa-0000-4000-8000-0000000000d1';
select is(
  (select auto_save_exams from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000000d1'),
  true, 'the student turns the PDF saving on in Settings');

update public.topic_mistakes set correction = 'u, LIATE sırasında önce gelen: ln x'
 where id = 'f8f10000-0000-4000-8000-000000000001';
select is(
  (select (card_pending_since is not null)::text || ' ' || (select count(*) from public.cards c where c.mistake_id = m.id)::text
     from public.topic_mistakes m where id = 'f8f10000-0000-4000-8000-000000000001'),
  'true 0',
  'writing the correction asks the card writer for a card; none is made from the entry''s words');

-- The writer judged it too vague; the student sharpens the sentence: judged again.
update public.topic_mistakes set card_eligible = false, card_pending_since = null
 where id = 'f8f10000-0000-4000-8000-000000000001';
update public.topic_mistakes set body = 'Kısmi integralde u''yu ln x yerine x seçtim'
 where id = 'f8f10000-0000-4000-8000-000000000001';
select is(
  (select coalesce(card_eligible::text, 'null') || ' ' || (card_pending_since is not null)::text
     from public.topic_mistakes where id = 'f8f10000-0000-4000-8000-000000000001'),
  'null true', 'an entry judged too vague, rewritten, waits to be judged again');

select throws_ok(
  $$update public.topic_mistakes set correction = '   ' where id = 'f8f10000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a blank correction is refused');
select throws_ok(
  format($$update public.topic_mistakes set correction = %L where id = 'f8f10000-0000-4000-8000-000000000002'$$, repeat('a', 601)),
  '23514', null, 'a correction over 600 characters is refused');

reset role;
insert into public.topic_mistakes (id, user_id, topic_id, body) values
  ('f8f10000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000000d2',
   'd8f10000-0000-4000-8000-0000000000bb', 'B''nin hatası');
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';
update public.topic_mistakes set correction = 'A yazdı' where id = 'f8f10000-0000-4000-8000-0000000000b1';
reset role;
select is(
  (select correction from public.topic_mistakes where id = 'f8f10000-0000-4000-8000-0000000000b1'),
  null, 'another student''s entry is out of reach');

-- A card made before corrections answered with the label: it takes the correction.
insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'd8f10000-0000-4000-8000-000000000001', 'mistake',
   'Sınırları değiştirmeyi unuttum', 'Değişken değiştirme', 'mistake', 'mistake:f8f10000-0000-4000-8000-000000000002',
   'f8f10000-0000-4000-8000-000000000002');
update public.topic_mistakes set correction = 'u = g(x) ise sınırlar g(a) ve g(b) olur'
 where id = 'f8f10000-0000-4000-8000-000000000002';
select is(
  (select back from public.cards where mistake_id = 'f8f10000-0000-4000-8000-000000000002'),
  'u = g(x) ise sınırlar g(a) ve g(b) olur', 'an older card answering with the label takes the correction');
select is(
  (select count(*)::int from public.cards where mistake_id = 'f8f10000-0000-4000-8000-000000000002')
    + (select count(*)::int from public.topic_mistakes where card_pending_since is not null
        and id = 'f8f10000-0000-4000-8000-000000000002'),
  1, 'and no second card is made or asked for');

-- With the switch off, a correction makes no card.
update public.profiles set cards_from_mistakes = false where id = 'aaaaaaaa-0000-4000-8000-0000000000d1';
insert into public.topic_mistakes (id, user_id, topic_id, body, correction) values
  ('f8f10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000d1',
   'd8f10000-0000-4000-8000-000000000001', 'dx''i yazmadım', 'Her integralin sonunda dx olur');
select is(
  (select count(*)::int from public.cards where mistake_id = 'f8f10000-0000-4000-8000-000000000003')
    + (select count(*)::int from public.topic_mistakes where card_pending_since is not null
        and id = 'f8f10000-0000-4000-8000-000000000003'),
  0, 'with "Otomatik kart" off, even an entry with its correction asks for no card');

select * from finish();
rollback;
