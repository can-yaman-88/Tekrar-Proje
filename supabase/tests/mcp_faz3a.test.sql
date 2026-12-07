-- Faz 3a pgTAP tests:
--   3.1 attachments.structured_doc JSON shape
--   3.2 profiles.boox_page_size default, check & column UPDATE grant
--   3.3 study_attempts (A<8hex> + tombstone) & study_attempt_items RLS, checks, composite (id, user_id) FKs
--   3.4 topic_mistakes (tags, occurrences, reopened_count, last_seen_at), mistake_evidences RLS,
--       composite FKs, AFTER INSERT reopen trigger, updated change_events_on_mistakes()
-- Run with: npx supabase test db
begin;
select plan(26);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000003a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz3a-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000003a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz3a-b@tekrar.test', 'x', now(), now(), now());

-- Seed courses, topics and a mistake for Student B (for cross-user composite FK tests)
insert into public.courses (id, user_id, name, code)
values
  ('d3a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003a1', 'Termodinamik', 'ME 202'),
  ('d3a20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003a2', 'Akışkanlar', 'ME 301');

insert into public.topics (id, user_id, course_id, title, week_number, position)
values
  ('e3a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000003a1', 'd3a10000-0000-4000-8000-000000000001', 'Bölüm 5 · Kontrol Hacimleri', 5, 0),
  ('e3a20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003a2', 'd3a20000-0000-4000-8000-000000000002', 'Bernoulli', 2, 0);

insert into public.topic_mistakes (id, user_id, topic_id, body)
values ('13a20000-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-0000000003a2', 'e3a20000-0000-4000-8000-000000000002', 'Öğrenci B hatası');

-- ---------------------------------------------------------------------------
-- 3.2 profiles.boox_page_size default, column grant & constraint (1..3)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003a1","role":"authenticated"}';

-- 1
select is(
  (select boox_page_size::text from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000003a1'),
  'A4'::text,
  'profiles.boox_page_size defaults to A4'
);

update public.profiles
   set boox_page_size = 'A5'
 where id = 'aaaaaaaa-0000-4000-8000-0000000003a1';

-- 2
select is(
  (select boox_page_size::text from public.profiles where id = 'aaaaaaaa-0000-4000-8000-0000000003a1'),
  'A5'::text,
  'authenticated user can update own profiles.boox_page_size'
);

-- 3
select throws_ok(
  $$ update public.profiles set boox_page_size = 'B5' where id = 'aaaaaaaa-0000-4000-8000-0000000003a1' $$,
  '23514', NULL, 'profiles.boox_page_size rejects unsupported sizes such as B5'
);

-- ---------------------------------------------------------------------------
-- 3.1 attachments.structured_doc shape constraint (4..5)
-- ---------------------------------------------------------------------------
insert into public.attachments (id, user_id, topic_id, kind, title, url, origin, structured_doc)
values (
  'f3a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  'e3a10000-0000-4000-8000-000000000001',
  'link',
  'ME 202 Ch5 Deneme',
  'https://example.com/me202-ch5.pdf',
  'mcp',
  '{"title":"ME 202 Ch5 Deneme","kind":"mock_exam","pointTotal":100,"questions":[{"id":"Q1","points":34}]}'::jsonb
);

-- 4
select is(
  (select (structured_doc ->> 'pointTotal')::text from public.attachments where id = 'f3a10000-0000-4000-8000-000000000001'),
  '100'::text,
  'attachments.structured_doc stores valid JSON object metadata'
);

-- 5
select throws_ok(
  $$ update public.attachments
        set structured_doc = '[1, 2, 3]'::jsonb
      where id = 'f3a10000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'attachments.structured_doc rejects non-object JSON values'
);

-- ---------------------------------------------------------------------------
-- 3.3 study_attempts & study_attempt_items checks, RLS & composite FKs (6..13)
-- ---------------------------------------------------------------------------
insert into public.study_attempts (
  id, user_id, source_kind, source_attachment_id, title, attempted_on,
  points_got, points_max, points_in_scope_max, summary, actor
)
values (
  'a3a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  'document',
  'f3a10000-0000-4000-8000-000000000001',
  'ME 202 Ch5 Deneme',
  current_date,
  48, 100, 100,
  '{"blankCount":0,"outOfScopeCount":0}'::jsonb,
  'claude_chat'
);

-- 6
select is(
  (select points_got::numeric from public.study_attempts where id = 'a3a10000-0000-4000-8000-000000000001'),
  48::numeric,
  'authenticated user inserts and reads own study_attempts row'
);

insert into public.study_attempt_items (
  id, user_id, attempt_id, position, question, topic_id, pattern_code,
  max_points, points, status, follow_through, tags, note
)
values (
  'a3a10001-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  'a3a10000-0000-4000-8000-000000000001',
  0, 'Q1', 'e3a10000-0000-4000-8000-000000000001', 'O12345678',
  34, 23, 'partial', false, array['S', 'M']::text[], 'İşaret ve yöntem'
);

-- 7
select ok(
  (select 'S' = any(tags) and 'M' = any(tags) and pattern_code = 'O12345678'
     from public.study_attempt_items
    where id = 'a3a10001-0000-4000-8000-000000000001'),
  'study_attempt_items stores valid C/M/S/T/A tags and optional pattern_code'
);

-- 8
select throws_ok(
  $$ insert into public.study_attempt_items (user_id, attempt_id, position, question, max_points, points, status, tags)
     values ('aaaaaaaa-0000-4000-8000-0000000003a1', 'a3a10000-0000-4000-8000-000000000001', 1, 'Q2', 66, 25, 'partial', array['Z']::text[]) $$,
  '23514', NULL, 'study_attempt_items rejects invalid tag Z'
);

-- 9
select throws_ok(
  $$ insert into public.study_attempt_items (user_id, attempt_id, position, question, max_points, points, status)
     values ('aaaaaaaa-0000-4000-8000-0000000003a1', 'a3a10000-0000-4000-8000-000000000001', 1, 'Q2', 66, 25, 'guessed') $$,
  '23514', NULL, 'study_attempt_items rejects unknown status'
);

-- 10
select throws_ok(
  $$ insert into public.study_attempt_items (user_id, attempt_id, position, question, max_points, points, status)
     values ('aaaaaaaa-0000-4000-8000-0000000003a1', 'a3a10000-0000-4000-8000-000000000001', 1, 'Q2', 30, 40, 'correct') $$,
  '23514', NULL, 'study_attempt_items rejects points exceeding max_points'
);

-- Switch to Student B: RLS isolation & composite FK enforcement
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003a2","role":"authenticated"}';

-- 11
select is(
  (select count(*)::int from public.study_attempts where id = 'a3a10000-0000-4000-8000-000000000001'),
  0,
  'study_attempts RLS hides Student A attempts from Student B'
);

-- 12
select is(
  (select count(*)::int from public.study_attempt_items where attempt_id = 'a3a10000-0000-4000-8000-000000000001'),
  0,
  'study_attempt_items RLS hides Student A items from Student B'
);

-- 13
select throws_ok(
  $$ insert into public.study_attempt_items (user_id, attempt_id, position, question, max_points, points, status)
     values ('bbbbbbbb-0000-4000-8000-0000000003a2', 'a3a10000-0000-4000-8000-000000000001', 2, 'Q9', 10, 5, 'partial') $$,
  '23503', NULL, 'study_attempt_items composite (attempt_id, user_id) FK blocks cross-user linking'
);

-- ---------------------------------------------------------------------------
-- 3.4 topic_mistakes tags/occurrences/reopened_count, mistake_evidences & triggers (14..24)
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003a1","role":"authenticated"}';

insert into public.topic_mistakes (id, user_id, topic_id, body, tags)
values (
  '13a10000-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  'e3a10000-0000-4000-8000-000000000001',
  'Kontrol hacmi enerji denkleminde Q işaretini ters aldım',
  array['S', 'A']::text[]
);

-- 14
select ok(
  (select occurrences = 1 and reopened_count = 0 and 'S' = any(tags) and 'A' = any(tags)
     from public.topic_mistakes
    where id = '13a10000-0000-4000-8000-000000000001'),
  'topic_mistakes initializes occurrences=1, reopened_count=0 and accepts valid tags'
);

-- 15
select throws_ok(
  $$ update public.topic_mistakes
        set tags = array['X']::text[]
      where id = '13a10000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'topic_mistakes.tags rejects invalid tag X'
);

-- Add evidence to OPEN mistake -> occurrences 1 -> 2, reopened_count stays 0
insert into public.mistake_evidences (user_id, mistake_id, note, happened_on)
values (
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  '13a10000-0000-4000-8000-000000000001',
  'Ödev 3 soru 2de tekrarladı',
  current_date
);

-- 16
select ok(
  (select occurrences = 2 and reopened_count = 0 and resolved_at is null
     from public.topic_mistakes
    where id = '13a10000-0000-4000-8000-000000000001'),
  'mistake_evidences insert on open mistake bumps occurrences to 2 without bumping reopened_count'
);

-- 17
select ok(
  exists (
    select 1 from public.change_events
     where kind = 'mistake_changed'
       and summary like 'Hata tekrar etti (×2):%'
  ),
  'occurrences bump via evidence logs mistake_changed in change_events'
);

-- Resolve mistake, then insert evidence -> REOPENS mistake (resolved_at IS NULL, occurrences=3, reopened_count=1)
update public.topic_mistakes
   set resolved_at = now()
 where id = '13a10000-0000-4000-8000-000000000001';

insert into public.mistake_evidences (id, user_id, mistake_id, attempt_id, note, happened_on)
values (
  '23a10000-0000-4000-8000-000000000002',
  'aaaaaaaa-0000-4000-8000-0000000003a1',
  '13a10000-0000-4000-8000-000000000001',
  'a3a10000-0000-4000-8000-000000000001',
  'ME 202 Ch5 denemesinde geri döndü',
  current_date
);

-- 18
select ok(
  (select resolved_at is null and occurrences = 3 and reopened_count = 1
     from public.topic_mistakes
    where id = '13a10000-0000-4000-8000-000000000001'),
  'mistake_evidences insert on resolved mistake reopens it and increments occurrences & reopened_count'
);

-- 19
select ok(
  exists (
    select 1 from public.change_events
     where kind = 'mistake_changed'
       and summary like 'Hata yeniden açıldı:%'
  ),
  'reopening mistake via evidence logs mistake_changed with reopen summary'
);

-- 20
select is(
  (select attempt_id::text from public.mistake_evidences where id = '23a10000-0000-4000-8000-000000000002'),
  'a3a10000-0000-4000-8000-000000000001'::text,
  'mistake_evidences links cleanly to own study_attempts row'
);

-- Switch to Student B: RLS & cross-user composite FKs on mistake_evidences
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000003a2","role":"authenticated"}';

-- 21
select is(
  (select count(*)::int from public.mistake_evidences where mistake_id = '13a10000-0000-4000-8000-000000000001'),
  0,
  'mistake_evidences RLS hides Student A evidences from Student B'
);

-- 22
select throws_ok(
  $$ insert into public.mistake_evidences (user_id, mistake_id, note)
     values ('bbbbbbbb-0000-4000-8000-0000000003a2', '13a10000-0000-4000-8000-000000000001', 'Çapraz kanıt') $$,
  '23503', NULL, 'mistake_evidences composite (mistake_id, user_id) FK blocks cross-user mistake reference'
);

-- 23
select throws_ok(
  $$ insert into public.mistake_evidences (user_id, mistake_id, attempt_id, note)
     values (
       'bbbbbbbb-0000-4000-8000-0000000003a2',
       '13a20000-0000-4000-8000-000000000002',
       'a3a10000-0000-4000-8000-000000000001',
       'Çapraz deneme bağlantısı'
     ) $$,
  '23503', NULL, 'mistake_evidences composite (attempt_id, user_id) FK blocks cross-user attempt reference'
);

-- Back to Student A: delete attempt -> tombstone 'A' recorded + mistake_evidences.attempt_id set null
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000003a1","role":"authenticated"}';
delete from public.study_attempts where id = 'a3a10000-0000-4000-8000-000000000001';

reset role;

-- 24
select ok(
  exists (
    select 1 from public.deleted_code_tombstones
     where user_id = 'aaaaaaaa-0000-4000-8000-0000000003a1'
       and kind = 'A'
       and hex8 = 'a3a10000'
  )
  and (select attempt_id is null from public.mistake_evidences where id = '23a10000-0000-4000-8000-000000000002'),
  'deleting study_attempts records A tombstone and sets mistake_evidences.attempt_id to null'
);

-- ---------------------------------------------------------------------------
-- 3.6 a deleted PDF sends its page previews to storage_trash with the file (25..26)
-- ---------------------------------------------------------------------------
insert into storage.objects (bucket_id, name, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000003a1/f3a1onizleme.pdf', '{"size": 2048, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000003a1/f3a1foto.jpg', '{"size": 1024, "mimetype": "image/jpeg"}');
insert into public.attachments (id, user_id, topic_id, kind, title, storage_path, mime_type, size_bytes)
values
  ('f3a10000-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000003a1', 'e3a10000-0000-4000-8000-000000000001',
   'file', 'Önizlemeli PDF', 'aaaaaaaa-0000-4000-8000-0000000003a1/f3a1onizleme.pdf', 'application/pdf', 2048),
  ('f3a10000-0000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-0000000003a1', 'e3a10000-0000-4000-8000-000000000001',
   'file', 'Fotoğraf', 'aaaaaaaa-0000-4000-8000-0000000003a1/f3a1foto.jpg', 'image/jpeg', 1024);
delete from public.attachments where id in ('f3a10000-0000-4000-8000-0000000000f1', 'f3a10000-0000-4000-8000-0000000000f2');

-- 25
select is(
  (select count(*)::int from public.storage_trash
    where path like 'aaaaaaaa-0000-4000-8000-0000000003a1/previews/f3a10000-0000-4000-8000-0000000000f1/p%.jpg'),
  30,
  'a deleted PDF queues its 30 possible page previews for removal'
);

-- 26
select ok(
  exists (select 1 from public.storage_trash where path = 'aaaaaaaa-0000-4000-8000-0000000003a1/f3a1foto.jpg')
  and not exists (select 1 from public.storage_trash where path like '%/previews/f3a10000-0000-4000-8000-0000000000f2/%'),
  'a deleted image queues only its own file'
);

select * from finish();
rollback;
