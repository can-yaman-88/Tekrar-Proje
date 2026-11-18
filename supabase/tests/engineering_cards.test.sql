-- Kartlar, the engineering way (20261021000000_engineering_cards.sql).
-- Run with: npx supabase test db
--
-- Proves that a card's type is one of the five and fits its kind, that the
-- student's note is kept trimmed and short, that the student may type both,
-- that a lapse is counted by the server — a "Tekrar" once a day on a card
-- already met, none on a new card's first day — and said back, that
-- replace_card rewrites a card in place (same id, a fresh schedule, a cloze
-- of its own) and splits one into two, refusing photos, unknown types and a
-- boundary card without its blank, that a mistake-book entry closed or with
-- its card asks for none, and that another student's cards are out of reach.
begin;
select plan(27);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'eng-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'eng-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c7f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Fizik');
insert into public.topics (id, user_id, course_id, title, week_number, position, in_study_cycle) values
  ('d7f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1',
   'c7f10000-0000-4000-8000-00000000000a', 'Serbest düşme', 2, 0, true);

create temp table t_today as select public.user_today('aaaaaaaa-0000-4000-8000-0000000000e1') as d;
grant select on t_today to authenticated;

-- Fixtures the server writes: a learned card, a cloze note of two, a photo, an entry.
insert into public.cards (id, user_id, topic_id, kind, card_type, front, back, source, source_key, state, stability,
                          difficulty, reps, scheduled_days, last_review, due)
values
  ('e7f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd7f10000-0000-4000-8000-000000000001',
   'basic', 'quiz_variant', '3 s düşen cismin hızı?', '30 m/s', 'quiz', 'quiz:m:q1', 2, 10, 5, 4, 10,
   now() - interval '10 days', now());
insert into public.cards (id, user_id, topic_id, kind, front, back, cloze_index, group_id) values
  ('e7f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd7f10000-0000-4000-8000-000000000001',
   'cloze', '{{c1::a}} ve {{c2::b}}', '', 1, null),
  ('e7f10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd7f10000-0000-4000-8000-000000000001',
   'cloze', '{{c1::a}} ve {{c2::b}}', '', 2, 'e7f10000-0000-4000-8000-000000000002');
insert into public.cards (id, user_id, kind, front, back, image_path, image_masks, mask_index) values
  ('e7f10000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'image', 'Kalp', '',
   'aaaaaaaa-0000-4000-8000-0000000000e1/cards/k.png', '[{"x":0.1,"y":0.1,"w":0.2,"h":0.2,"label":"sol"}]', 0);

-- 1. What a card asks.
select throws_ok(
  $$insert into public.cards (user_id, kind, card_type, front, back) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'basic', 'trivia', 'x?', 'y')$$,
  '23514', null, 'a card type is one of the five');
select throws_ok(
  $$insert into public.cards (user_id, kind, card_type, front, back) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'basic', 'cloze_boundary', 'x?', 'y')$$,
  '23514', null, 'a boundary card is a cloze');
select throws_ok(
  $$insert into public.cards (user_id, kind, card_type, front, back, cloze_index) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'cloze', 'first_step', '{{c1::x}}', '', 1)$$,
  '23514', null, 'and only a boundary card is');
select throws_ok(
  $$update public.cards set card_type = 'trap_correction' where id = 'e7f10000-0000-4000-8000-000000000004'$$,
  '23514', null, 'a photo has no type');
select throws_ok(
  format($$insert into public.cards (user_id, front, back, student_note) values ('aaaaaaaa-0000-4000-8000-0000000000e1', 'x?', 'y', %L)$$, repeat('n', 601)),
  '23514', null, 'the student''s note is 600 characters at most');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

insert into public.cards (id, user_id, topic_id, kind, card_type, front, back, student_note) values
  ('e7f10000-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd7f10000-0000-4000-8000-000000000001',
   'basic', 'sanity_check', '$t \to \infty$ iken hız?', 'Limit hıza yaklaşır; m/s', '   ');
select is(
  (select card_type || ' ' || coalesce(student_note, 'null') from public.cards where id = 'e7f10000-0000-4000-8000-000000000005'),
  'sanity_check null', 'the student types a card''s type; a blank note is none');
update public.cards set student_note = '  benim notum  ' where id = 'e7f10000-0000-4000-8000-000000000005';
select is(
  (select student_note from public.cards where id = 'e7f10000-0000-4000-8000-000000000005'),
  'benim notum', 'and writes a note, trimmed');

-- 2. Lapses, counted here.
select is(
  (select (public.record_card_review(
     'e7f10000-0000-4000-8000-000000000005', 1::smallint, (select d from t_today),
     jsonb_build_object('state', 1, 'due', now() + interval '1 minute', 'stability', 0.4, 'difficulty', 7,
       'scheduled_days', 0, 'reps', 1, 'lapses', 0, 'last_review', now()), null, null) ->> 'lapses')),
  '0', 'a new card failed on its first answer is no lapse');
select is(
  (select (public.record_card_review(
     'e7f10000-0000-4000-8000-000000000005', 1::smallint, (select d from t_today),
     jsonb_build_object('state', 1, 'due', now() + interval '1 minute', 'stability', 0.4, 'difficulty', 7,
       'scheduled_days', 0, 'reps', 2, 'lapses', 0, 'last_review', now()), null, null) ->> 'lapses')),
  '0', 'nor failed again the same day it was first met');

select is(
  (select r ->> 'lapses' || ' ' || (r ->> 'lapsed')
     from (select public.record_card_review(
             'e7f10000-0000-4000-8000-000000000001', 1::smallint, (select d from t_today) - 1,
             jsonb_build_object('state', 3, 'due', now() + interval '10 minutes', 'stability', 2, 'difficulty', 6,
               'scheduled_days', 0, 'reps', 5, 'lapses', 7, 'last_review', now()), null, null) as r) x),
  '1 true', 'a learned card failed is a lapse — counted here, whatever the app sent');
select is(
  (select r ->> 'lapses' || ' ' || (r ->> 'lapsed')
     from (select public.record_card_review(
             'e7f10000-0000-4000-8000-000000000001', 1::smallint, (select d from t_today) - 1,
             jsonb_build_object('state', 3, 'due', now() + interval '10 minutes', 'stability', 2, 'difficulty', 6,
               'scheduled_days', 0, 'reps', 6, 'lapses', 1, 'last_review', now()), null, null) as r) x),
  '1 false', 'failed again the same day: still one');
select is(
  (with answers as (
     select d, public.record_card_review(
       'e7f10000-0000-4000-8000-000000000001', 1::smallint, (select t.d from t_today t) + d,
       jsonb_build_object('state', 3, 'due', now() + interval '10 minutes', 'stability', 2, 'difficulty', 6,
         'scheduled_days', 0, 'reps', 7 + d, 'lapses', 0, 'last_review', now()), null, null) as r
       from generate_series(0, 1) as d)
   select string_agg(r ->> 'lapses', ',' order by d) from answers),
  '2,3', 'one lapse for each other day: the third makes it a leech');
select is(
  (select lapses from public.cards where id = 'e7f10000-0000-4000-8000-000000000001'),
  3, 'the card keeps the count');
select is(
  (public.record_card_review(
     'e7f10000-0000-4000-8000-000000000001', 3::smallint, (select d from t_today),
     jsonb_build_object('state', 2, 'due', now() + interval '2 days', 'stability', 3, 'difficulty', 6,
       'scheduled_days', 2, 'reps', 9, 'lapses', 3, 'last_review', now()), null, null) ->> 'lapses'),
  '3', 'a right answer adds none');

-- 3. A bad card repaired: rewritten in place, split in two.
select is(
  (public.replace_card('e7f10000-0000-4000-8000-000000000001',
     '[{"card_type": "first_step", "front": "Kalem oynatmadan: 45 m yükseklikten düşüş süresi için hangi denklem?", "back": "**İlk adım:** $h = \\tfrac12 g t^2$"}]'::jsonb)
     ->> 'card_id'),
  'e7f10000-0000-4000-8000-000000000001', 'a rewrite keeps the card''s id');
select is(
  (select kind || ' ' || card_type || ' ' || state::text || ' ' || reps::text || ' ' || lapses::text || ' ' || source || ' ' || source_key
     from public.cards where id = 'e7f10000-0000-4000-8000-000000000001'),
  'basic first_step 0 0 0 quiz quiz:m:q1', 'and gives it the new words, a fresh schedule, its source');
select is(
  (select count(*)::int from public.card_reviews where card_id = 'e7f10000-0000-4000-8000-000000000001'),
  5, 'its history stays');

select is(
  (select (r ->> 'card_id') = 'e7f10000-0000-4000-8000-000000000002' and (r ->> 'added_id') is not null
     from (select public.replace_card('e7f10000-0000-4000-8000-000000000002',
             '[{"card_type": "cloze_boundary", "front": "{{c1::Sürtünmesiz}} ortamda mekanik enerji korunur", "back": "**Sağlanmazsa:** ısıya gider"},
               {"card_type": "sanity_check", "front": "Hava direnciyle $t \\to \\infty$ iken hız?", "back": "Limit hıza yaklaşır; m/s"}]'::jsonb) as r) x),
  true, 'a split keeps the first card and adds the second');
select is(
  (select kind || ' ' || cloze_index::text || ' ' || coalesce(group_id::text, 'none') from public.cards where id = 'e7f10000-0000-4000-8000-000000000002'),
  'cloze 1 none', 'the first, a boundary card, is a cloze of its own');
select is(
  (select count(*)::int from public.cards
    where topic_id = 'd7f10000-0000-4000-8000-000000000001' and card_type = 'sanity_check' and source = 'manual' and state = 0),
  1, 'the second sits on the same topic, from the same source, new');
select isnt(
  (select group_id from public.cards where id = 'e7f10000-0000-4000-8000-000000000003'),
  'e7f10000-0000-4000-8000-000000000002'::uuid, 'the note''s other card keeps a group of its own');

select throws_ok(
  $$select public.replace_card('e7f10000-0000-4000-8000-000000000004', '[{"card_type": "first_step", "front": "x?", "back": "y"}]'::jsonb)$$,
  '22023', null, 'a photo card is not rewritten');
select throws_ok(
  $$select public.replace_card('e7f10000-0000-4000-8000-000000000005', '[{"card_type": "cloze_boundary", "front": "boşluksuz", "back": ""}]'::jsonb)$$,
  '22023', null, 'a boundary card needs its blank');
select throws_ok(
  $$select public.replace_card('e7f10000-0000-4000-8000-000000000005', '[{"card_type": "x", "front": "a", "back": "b"}, {"card_type": "x", "front": "a", "back": "b"}, {"card_type": "x", "front": "a", "back": "b"}]'::jsonb)$$,
  '22023', null, 'one or two cards, no more');

-- 4. Another student's cards are out of reach.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000e2","role":"authenticated"}';
select throws_ok(
  $$select public.replace_card('e7f10000-0000-4000-8000-000000000005', '[{"card_type": "first_step", "front": "x?", "back": "y"}]'::jsonb)$$,
  'P0002', null, 'another student cannot rewrite the card');
select is(
  (select count(*)::int from public.cards where student_note is not null or card_type is not null),
  0, 'nor see its type or note');

reset role;

-- 5. An entry closed, or with its card, asks for none.
update public.profiles set cards_from_mistakes = true where id = 'aaaaaaaa-0000-4000-8000-0000000000e1';
insert into public.topic_mistakes (id, user_id, topic_id, body, correction, resolved_at) values
  ('f7f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'd7f10000-0000-4000-8000-000000000001',
   'g yerine 9.8 yerine 10 aldım', 'Soruda g verilir', now());
select is(
  (select count(*)::int from public.topic_mistakes
    where id = 'f7f10000-0000-4000-8000-000000000001' and card_pending_since is not null),
  0, 'a closed entry asks for no card');

select * from finish();
rollback;
