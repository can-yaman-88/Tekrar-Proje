-- Faz 3b pgTAP tests:
--   3.5 topic_patterns (O<8hex> + tombstone), RLS, composite FK, study_attempt_items.pattern_id FK
--   3.7 attachments (term, exam_kind), past_exam_papers guard preserved, past_exam_questions (pattern_id, summary)
--   3.8 courses (rubric_md, rubric_updated_at), course_rubric_versions RLS & server-only writes
--   4.1 topic_briefings exact-3 check, answers-only authenticated update grant, RLS & composite FK
--   4.2 feynman_reviews RLS, checks, composite FKs & server-only writes
--   4.3 cards situation_action constraint, replace_card(), card_versions RLS & composite FK
-- Run with: npx supabase test db
begin;
select plan(34);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000003b1', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated',
   'faz3b-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000003b2', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated',
   'faz3b-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name, code)
values
  ('d3b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'Termodinamik', 'ME 202'),
  ('d3b20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003b2', 'Matematik', 'MATH 212');

insert into public.topics (id, user_id, course_id, title, week_number, position, chapter)
values
  ('e3b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 'Kontrol Hacimleri', 5, 0, 'Ch5'),
  ('e3b20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003b2', 'd3b20000-0000-4000-8000-000000000002', 'Laplace Dönüşümü', 6, 0, 'Ch6');

insert into public.attachments (id, user_id, course_id, kind, title, url, origin, category)
values
  ('f3b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 'link', 'ME 202 2024 Vize 1', 'https://example.com/vize1.pdf', 'mcp', 'exam'),
  ('f3b20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003b2', 'd3b20000-0000-4000-8000-000000000002', 'link', 'MATH 212 Vize', 'https://example.com/math-vize.pdf', 'mcp', 'exam');

insert into public.study_attempts (id, user_id, source_kind, title, attempted_on, points_got, points_max, points_in_scope_max)
values
  ('a3b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'manual', 'Deneme A', current_date, 10, 10, 10),
  ('a3b20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003b2', 'manual', 'Deneme B', current_date, 10, 10, 10);

-- ---------------------------------------------------------------------------
-- 3.5 topic_patterns RLS, checks, composite FK, attempt_items link & O tombstone (1..7)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

insert into public.topic_patterns (id, user_id, topic_id, title, steps, formulas, traps, position)
values (
  '03b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'e3b10000-0000-4000-8000-000000000001',
  'Türbin enerji dengesi',
  array['Giriş çıkış entalpilerini oku', 'İşi farktan bul']::text[],
  array['\dot{W} = \dot{m}(h_1 - h_2)']::text[],
  array['Birim dönüşümünü unutma']::text[],
  0
);

-- 1
select ok(
  (select title = 'Türbin enerji dengesi'
      and 'Giriş çıkış entalpilerini oku' = any(steps)
      and 'Birim dönüşümünü unutma' = any(traps)
     from public.topic_patterns
    where id = '03b10000-0000-4000-8000-000000000001'),
  'authenticated user inserts and reads own topic_patterns row'
);

-- 2
select throws_ok(
  $$ insert into public.topic_patterns (user_id, topic_id, title)
     values ('aaaaaaaa-0000-4000-8000-0000000003b1', 'e3b10000-0000-4000-8000-000000000001', '   ') $$,
  '23514', NULL, 'topic_patterns rejects blank title'
);

-- Switch to Student B
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 3
select is(
  (select count(*)::int from public.topic_patterns where id = '03b10000-0000-4000-8000-000000000001'),
  0,
  'topic_patterns RLS hides Student A patterns from Student B'
);

-- 4
select throws_ok(
  $$ insert into public.topic_patterns (user_id, topic_id, title)
     values ('bbbbbbbb-0000-4000-8000-0000000003b2', 'e3b10000-0000-4000-8000-000000000001', 'Çapraz örüntü') $$,
  '23503', NULL, 'topic_patterns composite (topic_id, user_id) FK blocks cross-user topic link'
);

-- Switch back to Student A and link study_attempt_items.pattern_id
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

insert into public.study_attempt_items (id, user_id, attempt_id, position, question, topic_id, pattern_id, pattern_code, max_points, points, status)
values (
  'a3b10001-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'a3b10000-0000-4000-8000-000000000001',
  0, 'Q1', 'e3b10000-0000-4000-8000-000000000001', '03b10000-0000-4000-8000-000000000001', 'O03b10000',
  10, 10, 'correct'
);

-- 5
select is(
  (select pattern_id::text from public.study_attempt_items where id = 'a3b10001-0000-4000-8000-000000000001'),
  '03b10000-0000-4000-8000-000000000001'::text,
  'study_attempt_items links to own topic_patterns row via pattern_id'
);

-- Switch to Student B: cross-user pattern_id FK blocked
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 6
select throws_ok(
  $$ insert into public.study_attempt_items (user_id, attempt_id, position, question, pattern_id, max_points, points, status)
     values ('bbbbbbbb-0000-4000-8000-0000000003b2', 'a3b20000-0000-4000-8000-000000000002', 0, 'Q1', '03b10000-0000-4000-8000-000000000001', 10, 10, 'correct') $$,
  '23503', NULL, 'study_attempt_items composite (pattern_id, user_id) FK blocks cross-user pattern link'
);

-- Student A deletes pattern -> tombstone kind='O' recorded & study_attempt_items.pattern_id set null
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';
delete from public.topic_patterns where id = '03b10000-0000-4000-8000-000000000001';

reset role;

-- 7
select ok(
  exists (
    select 1 from public.deleted_code_tombstones
     where user_id = 'aaaaaaaa-0000-4000-8000-0000000003b1'
       and kind = 'O'
       and hex8 = '03b10000'
  )
  and (select pattern_id is null from public.study_attempt_items where id = 'a3b10001-0000-4000-8000-000000000001'),
  'deleting topic_patterns records O tombstone and sets study_attempt_items.pattern_id to null'
);

-- Re-seed pattern for subsequent tests
insert into public.topic_patterns (id, user_id, topic_id, title, steps)
values (
  '03b10000-0000-4000-8000-000000000002',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'e3b10000-0000-4000-8000-000000000001',
  'Lületaşı enerji dengesi',
  array['Kütle dengesini kur']::text[]
);

-- ---------------------------------------------------------------------------
-- 3.7 Past exam bank columns, checks, composite FK & preserved student guards (8..13)
-- ---------------------------------------------------------------------------
update public.attachments
   set file_role = 'past_exam', term = '2024-Güz', exam_kind = 'lab_exam'
 where id = 'f3b10000-0000-4000-8000-000000000001';

insert into public.past_exam_papers (attachment_id, user_id, label, exam_kind, term, status, question_count, analyzed_at)
values (
  'f3b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  '2024 Güz Lab Sınavı', 'lab_exam', '2024-Güz', 'done', 1, now()
);

insert into public.past_exam_questions (id, user_id, attachment_id, position, number, body, summary, kind, topic_id, pattern_id)
values (
  '93b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'f3b10000-0000-4000-8000-000000000001',
  0, '1', 'Lületaşı çıkış hızını hesaplayın.', 'Lületaşı hız hesabı', 'calculation',
  'e3b10000-0000-4000-8000-000000000001', '03b10000-0000-4000-8000-000000000002'
);

insert into public.past_exam_papers (attachment_id, user_id, label, exam_kind, status, question_count)
values (
  'f3b20000-0000-4000-8000-000000000002',
  'bbbbbbbb-0000-4000-8000-0000000003b2',
  'MATH 212 Vize', 'midterm', 'done', 0
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

-- 8
select ok(
  (select term = '2024-Güz' and exam_kind = 'lab_exam' from public.attachments where id = 'f3b10000-0000-4000-8000-000000000001')
  and (select term = '2024-Güz' and exam_kind = 'lab_exam' from public.past_exam_papers where attachment_id = 'f3b10000-0000-4000-8000-000000000001')
  and (select summary = 'Lületaşı hız hesabı' and pattern_id = '03b10000-0000-4000-8000-000000000002' from public.past_exam_questions where id = '93b10000-0000-4000-8000-000000000001'),
  'authenticated user reads server-written term, exam_kind, summary and pattern_id on bank tables'
);

-- 9 (guard preserved: authenticated still cannot change past_exam_papers.status)
select throws_ok(
  $$ update public.past_exam_papers set status = 'failed' where attachment_id = 'f3b10000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'past_exam_papers guard preserved: authenticated cannot update status'
);

-- 10 (guard preserved: authenticated still cannot insert directly into past_exam_papers)
select throws_ok(
  $$ insert into public.past_exam_papers (attachment_id, user_id, label, status)
     values ('f3b10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'Test', 'done') $$,
  '42501', NULL, 'past_exam_papers guard preserved: authenticated cannot insert directly'
);

reset role;

-- 11
select throws_ok(
  $$ update public.attachments set exam_kind = 'pop_quiz' where id = 'f3b10000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'attachments.exam_kind rejects unknown values'
);

-- 12
select throws_ok(
  $$ insert into public.past_exam_questions (user_id, attachment_id, position, number, body, pattern_id)
     values ('bbbbbbbb-0000-4000-8000-0000000003b2', 'f3b20000-0000-4000-8000-000000000002', 0, '1', 'Soru B', '03b10000-0000-4000-8000-000000000002') $$,
  '23503', NULL, 'past_exam_questions composite (pattern_id, user_id) FK blocks cross-user pattern link'
);

-- 13
select throws_ok(
  $$ update public.past_exam_questions set summary = repeat('x', 601) where id = '93b10000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'past_exam_questions.summary enforces max length 600'
);

-- ---------------------------------------------------------------------------
-- 3.8 courses.rubric_md & course_rubric_versions (14..18)
-- ---------------------------------------------------------------------------
insert into public.course_rubric_versions (user_id, course_id, version, markdown, actor)
values
  ('aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 1, 'v1: Birim yaz.', 'claude_chat'),
  ('aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 2, 'v2: Birim ve şema yaz.', 'claude_chat');

update public.courses
   set rubric_md = 'v2: Birim ve şema yaz.', rubric_updated_at = now()
 where id = 'd3b10000-0000-4000-8000-000000000001';

-- 14
select throws_ok(
  $$ insert into public.course_rubric_versions (user_id, course_id, version, markdown)
     values ('aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 1, 'duplicate v1') $$,
  '23505', NULL, 'course_rubric_versions unique (course_id, version) blocks duplicate version'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

-- 15
select is(
  (select count(*)::int from public.course_rubric_versions where course_id = 'd3b10000-0000-4000-8000-000000000001'),
  2,
  'authenticated user reads own course_rubric_versions rows'
);

-- 16 (cannot bypass version history by directly updating courses.rubric_md)
select throws_ok(
  $$ update public.courses set rubric_md = 'bypass' where id = 'd3b10000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated user cannot directly update courses.rubric_md without version history'
);

-- 17 (cannot directly insert into course_rubric_versions)
select throws_ok(
  $$ insert into public.course_rubric_versions (user_id, course_id, version, markdown)
     values ('aaaaaaaa-0000-4000-8000-0000000003b1', 'd3b10000-0000-4000-8000-000000000001', 3, 'direct') $$,
  '42501', NULL, 'authenticated user cannot insert directly into course_rubric_versions'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 18
select is(
  (select count(*)::int from public.course_rubric_versions where course_id = 'd3b10000-0000-4000-8000-000000000001'),
  0,
  'course_rubric_versions RLS hides Student A versions from Student B'
);

-- ---------------------------------------------------------------------------
-- 4.1 topic_briefings exact 3 questions, answers-only update grant, RLS & FK (19..24)
-- ---------------------------------------------------------------------------
reset role;

insert into public.topic_briefings (topic_id, user_id, markdown, pre_questions)
values (
  'e3b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  '## Kapsam\nKontrol hacmi temelleri.',
  array['Soru 1?', 'Soru 2?', 'Soru 3?']::text[]
);

-- 19
select throws_ok(
  $$ insert into public.topic_briefings (topic_id, user_id, markdown, pre_questions)
     values ('e3b20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003b2', 'Kısa', array['Tek soru']::text[]) $$,
  '23514', NULL, 'topic_briefings requires exactly 3 pre_questions'
);

-- 20
select throws_ok(
  $$ insert into public.topic_briefings (topic_id, user_id, markdown, pre_questions)
     values ('e3b20000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000003b1', 'Çapraz', array['1', '2', '3']::text[]) $$,
  '23503', NULL, 'topic_briefings composite (topic_id, user_id) FK blocks cross-user topic link'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

-- 21
select ok(
  (select 'Soru 1?' = any(pre_questions) and cardinality(answers) = 3
     from public.topic_briefings
    where topic_id = 'e3b10000-0000-4000-8000-000000000001'),
  'authenticated user reads own topic_briefings row'
);

update public.topic_briefings
   set answers = array['Cevap 1', 'Cevap 2', '']::text[]
 where topic_id = 'e3b10000-0000-4000-8000-000000000001';

-- 22
select ok(
  (select 'Cevap 1' = any(answers) from public.topic_briefings where topic_id = 'e3b10000-0000-4000-8000-000000000001'),
  'authenticated user can update own topic_briefings.answers'
);

-- 23
select throws_ok(
  $$ update public.topic_briefings set markdown = 'changed' where topic_id = 'e3b10000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated user cannot directly overwrite topic_briefings.markdown'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 24
select is(
  (select count(*)::int from public.topic_briefings where topic_id = 'e3b10000-0000-4000-8000-000000000001'),
  0,
  'topic_briefings RLS hides Student A briefing from Student B'
);

-- ---------------------------------------------------------------------------
-- 4.2 feynman_reviews checks, RLS & composite FKs (25..28)
-- ---------------------------------------------------------------------------
reset role;

insert into public.feynman_reviews (
  id, user_id, topic_id, coverage, covered, missing, misconceptions,
  attachment_ids, pre_question_check, closed_since_last, still_missing, next_step, actor
)
values (
  '73b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'e3b10000-0000-4000-8000-000000000001',
  75,
  '["Kütle dengesi"]'::jsonb,
  '[{"point":"Kinetik enerji terimi","why":"Lületaşında gerekli","major":true}]'::jsonb,
  '[]'::jsonb,
  array['f3b10000-0000-4000-8000-000000000001']::uuid[],
  '[{"question":"Soru 1?","verdict":"correct","note":"Tam"}]'::jsonb,
  array['Birim dönüşümü']::text[],
  array['Kinetik enerji terimi']::text[],
  'Lületaşı örneği çöz.',
  'claude_chat'
);

-- 25
select throws_ok(
  $$ insert into public.feynman_reviews (user_id, topic_id, coverage)
     values ('aaaaaaaa-0000-4000-8000-0000000003b1', 'e3b10000-0000-4000-8000-000000000001', 105) $$,
  '23514', NULL, 'feynman_reviews.coverage enforces 0..100 range'
);

-- 26
select throws_ok(
  $$ insert into public.feynman_reviews (user_id, topic_id, coverage)
     values ('bbbbbbbb-0000-4000-8000-0000000003b2', 'e3b10000-0000-4000-8000-000000000001', 60) $$,
  '23503', NULL, 'feynman_reviews composite (topic_id, user_id) FK blocks cross-user topic link'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

-- 27
select ok(
  (select coverage = 75 and 'Birim dönüşümü' = any(closed_since_last)
     from public.feynman_reviews
    where id = '73b10000-0000-4000-8000-000000000001'),
  'authenticated user reads own feynman_reviews history row'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 28
select is(
  (select count(*)::int from public.feynman_reviews where id = '73b10000-0000-4000-8000-000000000001'),
  0,
  'feynman_reviews RLS hides Student A reviews from Student B'
);

-- ---------------------------------------------------------------------------
-- 4.3 cards situation_action, replace_card() & card_versions (29..34)
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

insert into public.cards (id, user_id, topic_id, kind, card_type, front, back)
values (
  'c3b10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'e3b10000-0000-4000-8000-000000000001',
  'basic', 'situation_action',
  'Durum: Sürekli akışlı adyabatik türbin.',
  'Ne yapılır / nasıl yapılır: w = h1 - h2 yaz. · Olası hata: h2 - h1 almak.'
);

-- 29
select is(
  (select card_type::text from public.cards where id = 'c3b10000-0000-4000-8000-000000000001'),
  'situation_action'::text,
  'cards accepts card_type = situation_action on basic cards'
);

-- 30
select throws_ok(
  $$ insert into public.cards (user_id, topic_id, kind, card_type, front, back, cloze_index)
     values ('aaaaaaaa-0000-4000-8000-0000000003b1', 'e3b10000-0000-4000-8000-000000000001', 'cloze', 'situation_action', '{{c1::x}}', '', 1) $$,
  '23514', NULL, 'cards_card_type_kind rejects situation_action on cloze cards'
);

-- 31
select is(
  (select (public.replace_card(
    'c3b10000-0000-4000-8000-000000000001',
    '[{"card_type":"situation_action","front":"Durum: Yeni durum","back":"Ne yapılır / nasıl yapılır: Adım · Olası hata: Tuzak"}]'::jsonb
  ) ->> 'card_id')::text),
  'c3b10000-0000-4000-8000-000000000001'::text,
  'replace_card accepts situation_action card_type'
);

reset role;

insert into public.card_versions (id, user_id, card_id, front, back, card_type, actor)
values (
  'c3b10001-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003b1',
  'c3b10000-0000-4000-8000-000000000001',
  'Eski ön yüz',
  'Eski arka yüz',
  'first_step',
  'claude_chat'
);

-- 32
select throws_ok(
  $$ insert into public.card_versions (user_id, card_id, front, back)
     values ('bbbbbbbb-0000-4000-8000-0000000003b2', 'c3b10000-0000-4000-8000-000000000001', 'x', 'y') $$,
  '23503', NULL, 'card_versions composite (card_id, user_id) FK blocks cross-user card link'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003b1","role":"authenticated"}';

-- 33
select is(
  (select front::text from public.card_versions where id = 'c3b10001-0000-4000-8000-000000000001'),
  'Eski ön yüz'::text,
  'authenticated user reads own card_versions snapshot'
);

set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003b2","role":"authenticated"}';

-- 34
select is(
  (select count(*)::int from public.card_versions where id = 'c3b10001-0000-4000-8000-000000000001'),
  0,
  'card_versions RLS hides Student A versions from Student B'
);

select * from finish();
rollback;
