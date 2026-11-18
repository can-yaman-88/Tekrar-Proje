-- Kartlar (flashcards) and Sınav analizi (past exam papers).
-- Run with: npx supabase test db
--
-- Proves that the mistake book asks the card writer for a card per entry
-- only while the student's switch is on (the card it writes keeps the
-- entry's words as the student's note, follows them, and goes with the
-- entry; an older card the student rewrote keeps their words), that the
-- schedule cannot be written column by column, that an answer is recorded
-- with its old schedule and can be taken back (only the newest), that a topic
-- whose learned cards keep failing gets its review tomorrow (and back on
-- undo), that a mistake's card known on three days says so, that drafts stay
-- approved, that students see only their own, and that a past paper is the
-- student's to name and correct but not to mark analysed.
begin;
select plan(40);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'cards-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'cards-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c9f10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Fizik'),
  ('c9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2', 'B dersi');

insert into public.topics (id, user_id, course_id, title, week_number, position, in_study_cycle, next_review_on) values
  ('d9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'c9f10000-0000-4000-8000-00000000000a', 'Gauss yasası', 1, 0, true,
   public.user_today('aaaaaaaa-0000-4000-8000-0000000000c1') + 10),
  ('d9f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'c9f10000-0000-4000-8000-00000000000a', 'Kondansatörler', 2, 0, true, null),
  ('d9f10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000c2',
   'c9f10000-0000-4000-8000-0000000000bb', 'B konusu', 1, 0, true, null);

-- 1. The mistake book asks for cards — only with the switch on (off by default).
--    Since 20261021000000 the trigger makes no card itself: the entry waits
--    (card_pending_since) and the card-writer function writes a real question.
select is(
  (select cards_from_mistakes from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000000c1'),
  false, 'a new student''s mistake book makes no cards');
insert into public.topic_mistakes (id, user_id, topic_id, body, concept, correction) values
  ('f9f10000-0000-4000-8000-0000000000f0', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'd9f10000-0000-4000-8000-000000000001', 'Switch kapalıyken yazılan hata', null, 'Doğrusu bu');
select is(
  (select count(*)::int from public.cards where mistake_id = 'f9f10000-0000-4000-8000-0000000000f0')
    + (select count(*)::int from public.topic_mistakes
        where id = 'f9f10000-0000-4000-8000-0000000000f0' and card_pending_since is not null),
  0, 'with the switch off a new entry makes no card and asks for none');

update public.profiles set cards_from_mistakes = true where id = 'aaaaaaaa-0000-4000-8000-0000000000c1';
insert into public.topic_mistakes (id, user_id, topic_id, body, concept, correction) values
  ('f9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'd9f10000-0000-4000-8000-000000000001', 'Gauss yüzeyini simetriye uymayan seçtim', 'Yüzey seçimi',
   'Yüzeyi yükün simetrisine göre seç'),
  ('f9f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   'd9f10000-0000-4000-8000-000000000001', 'Akıyı işaretsiz yazdım', null, 'Dışarı çıkan akı artı, giren eksi');

select is(
  (select count(*)::int from public.topic_mistakes
    where id in ('f9f10000-0000-4000-8000-000000000001', 'f9f10000-0000-4000-8000-000000000002')
      and card_pending_since is not null and card_eligible is null),
  2, 'with the switch on, an entry with its correction waits for the card writer');
select is(
  (select count(*)::int from public.cards where mistake_id = 'f9f10000-0000-4000-8000-000000000001'),
  0, 'and the trigger itself makes no card from the student''s sentence');

-- What the card writer does (service role): a real question, the sentence kept as the student's note.
insert into public.cards (user_id, topic_id, kind, card_type, front, back, student_note, source, source_key, mistake_id)
values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'd9f10000-0000-4000-8000-000000000001', 'basic', 'trap_correction',
        'Silindirik yük dağılımı için Gauss yüzeyi ne seçilir?', '**Doğru kural:** eş eksenli silindir. **Neden:** E her yerde aynı.',
        '  Gauss yüzeyini simetriye uymayan seçtim  ', 'mistake', 'mistake:f9f10000-0000-4000-8000-000000000001',
        'f9f10000-0000-4000-8000-000000000001');
update public.topic_mistakes set card_eligible = true, card_pending_since = null
 where id = 'f9f10000-0000-4000-8000-000000000001';
select is(
  (select course_id::text || ' ' || student_note from public.cards where mistake_id = 'f9f10000-0000-4000-8000-000000000001'),
  'c9f10000-0000-4000-8000-00000000000a Gauss yüzeyini simetriye uymayan seçtim',
  'the written card carries the topic''s course and the student''s sentence as a note');

update public.topic_mistakes set body = 'Gauss yüzeyini simetriye göre seçmedim'
 where id = 'f9f10000-0000-4000-8000-000000000001';
select is(
  (select front || ' / ' || student_note from public.cards where mistake_id = 'f9f10000-0000-4000-8000-000000000001'),
  'Silindirik yük dağılımı için Gauss yüzeyi ne seçilir? / Gauss yüzeyini simetriye göre seçmedim',
  'the note follows the entry''s new words; the question stays the writer''s');

-- A card of the old kind (the entry's words in front) the student rewrote keeps their words.
insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id)
values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'd9f10000-0000-4000-8000-000000000001', 'mistake', 'Kendi sorum',
        'Dışarı çıkan akı artı, giren eksi', 'mistake', 'mistake:f9f10000-0000-4000-8000-000000000002',
        'f9f10000-0000-4000-8000-000000000002');
update public.topic_mistakes set body = 'Akının işaretini unuttum' where id = 'f9f10000-0000-4000-8000-000000000002';
select is(
  (select front from public.cards where mistake_id = 'f9f10000-0000-4000-8000-000000000002'),
  'Kendi sorum', 'a card the student rewrote keeps their words');

delete from public.topic_mistakes where id = 'f9f10000-0000-4000-8000-000000000002';
select is(
  (select count(*)::int from public.cards where source_key = 'mistake:f9f10000-0000-4000-8000-000000000002'),
  0, 'deleting the entry deletes its card');

select is(
  (select count(*)::int from public.topic_mistakes
    where id = 'f9f10000-0000-4000-8000-0000000000f0' and card_pending_since is not null),
  0, 'turning the switch on later asks for no card for an older entry');

-- Fixtures written by the server: a learned card, a quiz card, a draft, a past paper.
insert into public.cards (id, user_id, topic_id, kind, front, back, source, source_key, state, stability, difficulty, reps, scheduled_days, last_review, due)
values
  ('e9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'd9f10000-0000-4000-8000-000000000001',
   'basic', 'Gauss yasası nedir?', 'Kapalı yüzeyden akı = q/ε₀', 'quiz', 'quiz:m1:q1', 2, 10, 5, 5, 10, now() - interval '10 days', now());
insert into public.cards (id, user_id, topic_id, kind, front, back, source, status) values
  ('e9f10000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'd9f10000-0000-4000-8000-000000000002',
   'basic', 'C = ?', 'Q/V', 'chat', 'draft');

insert into public.card_reviews (user_id, card_id, topic_id, rating, reviewed_on, state_before, prior, state, stability, difficulty, scheduled_days, reviewed_at)
select 'aaaaaaaa-0000-4000-8000-0000000000c1', 'e9f10000-0000-4000-8000-000000000001', 'd9f10000-0000-4000-8000-000000000001',
       r.rating, public.user_today('aaaaaaaa-0000-4000-8000-0000000000c1') - 3, 2, '{}'::jsonb, 2, 10, 5, 10, now() - interval '3 days' + r.n * interval '1 minute'
  from (values (1, 1), (1, 2), (3, 3), (3, 4), (3, 5)) as r(rating, n);

insert into storage.objects (bucket_id, name, owner, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000000c1/exam-2023.pdf', 'aaaaaaaa-0000-4000-8000-0000000000c1',
   '{"size": 1000, "mimetype": "application/pdf"}');
insert into public.attachments (id, user_id, course_id, kind, title, storage_path, mime_type, size_bytes, category) values
  ('a9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'c9f10000-0000-4000-8000-00000000000a',
   'file', 'Fizik Vize 2023', 'aaaaaaaa-0000-4000-8000-0000000000c1/exam-2023.pdf', 'application/pdf', 1000, 'exam');
insert into public.past_exam_papers (attachment_id, user_id, status, question_count) values
  ('a9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'done', 1);
insert into public.past_exam_questions (id, user_id, attachment_id, position, number, body, points, kind, topic_id) values
  ('b9f10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'a9f10000-0000-4000-8000-000000000001',
   0, '1', 'Bir küresel kabuğun alanını bulun.', 20, 'calculation', 'd9f10000-0000-4000-8000-000000000001');

-- The student's today, readable once the role is theirs.
create temp table t_today on commit drop as select public.user_today('aaaaaaaa-0000-4000-8000-0000000000c1') as d;
grant select on t_today to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000c1","role":"authenticated"}';

-- 2. The student's own cards, but not their schedule.
insert into public.cards (id, user_id, topic_id, kind, front, back) values
  ('e9f10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'd9f10000-0000-4000-8000-000000000002',
   'basic', '  Kondansatörde enerji?  ', '½CV²');
select is(
  (select front || ' | ' || course_id::text || ' | ' || source || ' | ' || state::text from public.cards where id = 'e9f10000-0000-4000-8000-000000000002'),
  'Kondansatörde enerji? | c9f10000-0000-4000-8000-00000000000a | manual | 0',
  'a typed card is a new manual card on its topic''s course, trimmed');

select throws_ok(
  $$update public.cards set stability = 99 where id = 'e9f10000-0000-4000-8000-000000000002'$$,
  '42501', null, 'the schedule cannot be written column by column');
select throws_ok(
  $$insert into public.cards (user_id, front, source) values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'x', 'quiz')$$,
  '42501', null, 'the app cannot claim a card came from a quiz');
select throws_ok(
  $$insert into public.cards (user_id, kind, front) values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'cloze', 'Boşluk {{c1::burada}}')$$,
  '23514', null, 'a cloze card needs its number');
select throws_ok(
  $$insert into public.cards (user_id, kind, front, image_path, image_masks, mask_index)
    values ('aaaaaaaa-0000-4000-8000-0000000000c1', 'image', '', 'bbbbbbbb-0000-4000-8000-0000000000c2/cards/x.png', '[]', 0)$$,
  '23514', null, 'a photo card''s picture lives in the student''s own folder');

update public.cards set status = 'active' where id = 'e9f10000-0000-4000-8000-000000000003';
select throws_ok(
  $$update public.cards set status = 'draft' where id = 'e9f10000-0000-4000-8000-000000000003'$$,
  '23514', null, 'an approved draft cannot become a draft again');

-- 3. Answers.
select is(
  (public.record_card_review(
     'e9f10000-0000-4000-8000-000000000002', 3::smallint, (select d from t_today),
     jsonb_build_object('state', 1, 'due', now() + interval '10 minutes', 'stability', 2.3, 'difficulty', 5.1,
       'elapsed_days', 0, 'scheduled_days', 0, 'learning_steps', 1, 'reps', 1, 'lapses', 0, 'last_review', now()),
     4200, 0) ->> 'topic_pulled'),
  'false', 'an answer is recorded');
select is(
  (select state::text || ' ' || reps::text || ' ' || round(stability::numeric, 1)::text from public.cards where id = 'e9f10000-0000-4000-8000-000000000002'),
  '1 1 2.3', 'the card takes the schedule the app computed');
select is(
  (select (prior ->> 'reps') || ' ' || duration_ms::text from public.card_reviews where card_id = 'e9f10000-0000-4000-8000-000000000002'),
  '0 4200', 'the answer keeps the schedule it replaced');

select throws_ok(
  $$select public.record_card_review('e9f10000-0000-4000-8000-000000000002', 3::smallint, null,
      jsonb_build_object('state', 2, 'due', now() + interval '3 days', 'stability', 3, 'difficulty', 5,
        'scheduled_days', 3, 'reps', 2, 'lapses', 0), null, 0)$$,
  '40001', null, 'a second tap with stale counts is refused');
select throws_ok(
  $$select public.record_card_review('e9f10000-0000-4000-8000-000000000002', 3::smallint, null,
      jsonb_build_object('state', 7, 'due', now(), 'stability', 3, 'difficulty', 5, 'scheduled_days', 3, 'reps', 2, 'lapses', 0), null, 1)$$,
  '22023', null, 'a schedule out of range is refused');
select throws_ok(
  $$select public.record_card_review('e9f10000-0000-4000-8000-000000000002', 5::smallint, null, '{}'::jsonb, null, 1)$$,
  '22023', null, 'a rating outside 1–4 is refused');

-- A second answer, then undo: only the newest goes.
select lives_ok(
  $$select public.record_card_review('e9f10000-0000-4000-8000-000000000002', 4::smallint, null,
      jsonb_build_object('state', 2, 'due', now() + interval '4 days', 'stability', 4.1, 'difficulty', 4,
        'scheduled_days', 4, 'reps', 2, 'lapses', 0, 'last_review', now()), null, 1)$$,
  'a second answer is recorded');
select throws_ok(
  format('select public.undo_card_review(%L)',
    (select id from public.card_reviews where card_id = 'e9f10000-0000-4000-8000-000000000002' order by reviewed_at limit 1)),
  '22023', null, 'an older answer cannot be taken back');
select lives_ok(
  format('select public.undo_card_review(%L)',
    (select id from public.card_reviews where card_id = 'e9f10000-0000-4000-8000-000000000002' order by reviewed_at desc limit 1)),
  'the newest answer can be taken back');
select is(
  (select state::text || ' ' || reps::text || ' ' || (select count(*) from public.card_reviews r where r.card_id = c.id)::text
     from public.cards c where id = 'e9f10000-0000-4000-8000-000000000002'),
  '1 1 1', 'undo puts the schedule back and removes the answer');

-- 4. A topic whose learned cards keep failing: its review comes tomorrow.
select is(
  (public.record_card_review(
     'e9f10000-0000-4000-8000-000000000001', 1::smallint, null,
     jsonb_build_object('state', 3, 'due', now() + interval '10 minutes', 'stability', 2, 'difficulty', 7,
       'scheduled_days', 0, 'reps', 6, 'lapses', 1, 'last_review', now()), null, 5) ->> 'topic_pulled'),
  'true', 'three failures in six answers bring the topic forward');
select is(
  (select next_review_on from public.topics where id = 'd9f10000-0000-4000-8000-000000000001'),
  (select d from t_today) + 1, 'to tomorrow');
select lives_ok(
  format('select public.undo_card_review(%L)',
    (select id from public.card_reviews where card_id = 'e9f10000-0000-4000-8000-000000000001' order by reviewed_at desc limit 1)),
  'that answer can be taken back');
select is(
  (select next_review_on from public.topics where id = 'd9f10000-0000-4000-8000-000000000001'),
  (select d from t_today) + 10, 'and the review goes back to its day');

-- 5. A mistake's card known on three days: the entry may be closed.
select is(
  (with card as (select id from public.cards where mistake_id = 'f9f10000-0000-4000-8000-000000000001')
   select string_agg(r ->> 'mistake_ready', ',' order by d)
     from (select d, public.record_card_review(
                 (select id from card), 3::smallint,
                 (select d from t_today) + d,
                 jsonb_build_object('state', 2, 'due', now() + (d + 2) * interval '1 day', 'stability', 3 + d, 'difficulty', 5,
                   'scheduled_days', 2, 'reps', d + 2, 'lapses', 0, 'last_review', now()),
                 null, d + 1) as r
             from generate_series(-1, 1) as d) answers),
  'false,false,true', 'the third day it is known says the entry may be closed');

select is(
  (select count(*)::int from public.cards where id = 'e9f10000-0000-4000-8000-000000000003' and status = 'active'),
  1, 'an approved draft is an active card');

select is((public.reset_cards(array['e9f10000-0000-4000-8000-000000000001']::uuid[])), 1, 'cards can be learned from scratch');
select is(
  (select state::text || ' ' || reps::text || ' ' || lapses::text from public.cards where id = 'e9f10000-0000-4000-8000-000000000001'),
  '0 0 0', 'with a new schedule');

-- 6. Past papers: named and corrected by the student, analysed by the server.
update public.past_exam_papers set label = '2023 Vize 1', exam_kind = 'midterm', exam_year = 2023
 where attachment_id = 'a9f10000-0000-4000-8000-000000000001';
select is(
  (select label || ' ' || exam_kind || ' ' || exam_year from public.past_exam_papers where attachment_id = 'a9f10000-0000-4000-8000-000000000001'),
  '2023 Vize 1 midterm 2023', 'the student names a past paper');
select throws_ok(
  $$update public.past_exam_papers set status = 'pending' where attachment_id = 'a9f10000-0000-4000-8000-000000000001'$$,
  '42501', null, 'but does not mark it analysed or not');
select throws_ok(
  $$update public.past_exam_questions set topic_id = 'd9f10000-0000-4000-8000-0000000000bb'
     where id = 'b9f10000-0000-4000-8000-000000000001'$$,
  '23503', null, 'a question cannot point at another student''s topic');
insert into public.past_exam_questions (user_id, attachment_id, position, number, body) values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', 'a9f10000-0000-4000-8000-000000000001', 1, '2a', ' Elle eklenen soru ');
select is(
  (select count(*)::int from public.past_exam_questions where attachment_id = 'a9f10000-0000-4000-8000-000000000001' and body = 'Elle eklenen soru'),
  1, 'a question can be added by hand');

-- 7. Another student sees none of it.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000c2","role":"authenticated"}';
select is(
  (select count(*)::int from public.cards) + (select count(*)::int from public.card_reviews)
    + (select count(*)::int from public.past_exam_papers) + (select count(*)::int from public.past_exam_questions),
  0, 'another student sees no card, answer, paper or question');
select throws_ok(
  $$select public.record_card_review('e9f10000-0000-4000-8000-000000000002', 3::smallint, null,
      jsonb_build_object('state', 2, 'due', now(), 'stability', 3, 'difficulty', 5, 'scheduled_days', 3, 'reps', 2, 'lapses', 0), null, null)$$,
  'P0002', null, 'and cannot answer another student''s card');

reset role;
delete from public.attachments where id = 'a9f10000-0000-4000-8000-000000000001';
select is(
  (select count(*)::int from public.past_exam_questions where attachment_id = 'a9f10000-0000-4000-8000-000000000001'),
  0, 'deleting the file deletes its analysis');

select * from finish();
rollback;
