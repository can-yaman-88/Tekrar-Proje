-- Faz 2a pgTAP tests (1.4 attachments.file_role & MIMEs, 1.5 tombstones,
-- 1.6 agent_files RLS / versioning / delete prohibition, agent_sync_tokens).
-- Run with: npx supabase test db
begin;
select plan(32);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000002a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz2a-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000002b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'faz2a-b@tekrar.test', 'x', now(), now(), now());

-- Seed course, topic, task and note for student A
insert into public.courses (id, user_id, name, code)
values ('d1111111-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'Termodinamik', 'ME 202');

insert into public.topics (id, user_id, course_id, title, week_number, position)
values ('e1111111-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'd1111111-0000-4000-8000-000000000001', 'Carnot', 1, 0);

insert into public.tasks (id, user_id, topic_id, title, type, due_date, source)
values ('b3f91a2c-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'e1111111-0000-4000-8000-000000000001', 'Silinecek görev', 'quiz', current_date, 'manual');

insert into public.notes (id, user_id, topic_id, title, body)
values ('c4d5e6f7-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'e1111111-0000-4000-8000-000000000001', 'Silinecek not', 'İçerik');

-- ---------------------------------------------------------------------------
-- 1.5 Tombstone AFTER DELETE triggers (assertions 1..4)
-- ---------------------------------------------------------------------------
delete from public.tasks where id = 'b3f91a2c-0000-4000-8000-000000000001';
-- 1
select is(
  (select count(*)::int from public.deleted_code_tombstones
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1' and kind = 'T' and hex8 = 'b3f91a2c'),
  1,
  'deleting a task records a T tombstone with its 8-hex prefix'
);

delete from public.notes where id = 'c4d5e6f7-0000-4000-8000-000000000002';
-- 2
select is(
  (select count(*)::int from public.deleted_code_tombstones
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000002a1' and kind = 'N' and hex8 = 'c4d5e6f7'),
  1,
  'deleting a note records an N tombstone with its 8-hex prefix'
);

-- 3
select throws_ok(
  $$ insert into public.deleted_code_tombstones (user_id, kind, hex8)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', 'T', 'not-hex!') $$,
  '23514', NULL, 'tombstone hex8 enforces 8 lowercase hex characters'
);

-- 4
select throws_ok(
  $$ insert into public.deleted_code_tombstones (user_id, kind, hex8)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', 'U', '1234abcd') $$,
  '23514', NULL, 'tombstone kind rejects unknown/school prefixes such as U'
);

-- ---------------------------------------------------------------------------
-- 1.4 attachments.file_role, origin 'mcp' & text/TeX MIMEs (assertions 5..9)
-- ---------------------------------------------------------------------------
insert into public.attachments (id, user_id, topic_id, kind, title, url, origin)
values ('f1111111-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000002a1', 'e1111111-0000-4000-8000-000000000001', 'link', 'Kaynak', 'https://example.com', 'mcp');

-- 5
select is(
  (select file_role from public.attachments where id = 'f1111111-0000-4000-8000-000000000001'),
  'other',
  'attachments.file_role defaults to other and accepts origin mcp'
);

update public.attachments set file_role = 'study_material' where id = 'f1111111-0000-4000-8000-000000000001';
-- 6
select is(
  (select file_role from public.attachments where id = 'f1111111-0000-4000-8000-000000000001'),
  'study_material',
  'attachments.file_role accepts valid FileRole values'
);

-- 7
select throws_ok(
  $$ update public.attachments set file_role = 'bogus_role' where id = 'f1111111-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'attachments.file_role rejects unknown role values'
);

-- 8
select ok(
  (select pg_get_constraintdef(oid) like '%text/markdown%' and pg_get_constraintdef(oid) like '%text/x-tex%'
     from pg_constraint where conname = 'attachments_mime'),
  'attachments_mime allows text/markdown and text/x-tex'
);

-- 9
select ok(
  (select 'text/markdown' = any(b.allowed_mime_types) and 'text/x-tex' = any(b.allowed_mime_types)
     from storage.buckets b where b.id = 'attachments'),
  'attachments storage bucket allows text/markdown and text/x-tex'
);

-- ---------------------------------------------------------------------------
-- 1.6 agent_sync_tokens hash-only schema checks (assertions 10..11)
-- ---------------------------------------------------------------------------
-- 10
select ok(
  exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'agent_sync_tokens' and column_name = 'token_hash'
  )
  and not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'agent_sync_tokens' and column_name = 'token'
  ),
  'agent_sync_tokens stores only token_hash (no plaintext token column)'
);

-- 11
select throws_ok(
  $$ insert into public.agent_sync_tokens (user_id, token_hash, label)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', 'plaintext-token', 'Test') $$,
  '23514', NULL, 'agent_sync_tokens enforces 64-hex SHA-256 token_hash format'
);

-- ---------------------------------------------------------------------------
-- As Student A (authenticated) (assertions 12..27)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000002a1","role":"authenticated"}';

-- 12
select throws_ok(
  $$ select * from public.deleted_code_tombstones $$,
  '42501', NULL, 'authenticated cannot read deleted_code_tombstones directly'
);

-- 13
select throws_ok(
  $$ select * from public.agent_sync_tokens $$,
  '42501', NULL, 'authenticated cannot read agent_sync_tokens directly (service_role only)'
);

-- 14
select throws_ok(
  $$ insert into public.agent_sync_tokens (user_id, token_hash, label)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', repeat('a', 64), 'Hack') $$,
  '42501', NULL, 'authenticated cannot insert directly into agent_sync_tokens'
);

-- 15
select matches(
  (public.issue_agent_sync_token('Linux dizüstü') ->> 'token'),
  '^tsync_[0-9a-f]{64}$',
  'issue_agent_sync_token returns a tsync_<64hex> token once'
);

-- 16
select is(
  jsonb_array_length(public.agent_sync_overview() -> 'tokens'),
  1,
  'agent_sync_overview returns active token metadata'
);

-- 17
select ok(
  not ((public.agent_sync_overview() -> 'tokens' -> 0) ? 'token_hash')
  and not ((public.agent_sync_overview() -> 'tokens' -> 0) ? 'token'),
  'agent_sync_overview never exposes token or token_hash'
);

-- 18
select lives_ok(
  $$ insert into public.agent_files (user_id, path, content)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', 'memory/profil.md', '# v1') $$,
  'authenticated can insert own agent_file'
);

-- 19
select throws_ok(
  $$ insert into public.agent_files (user_id, path, content)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', '../escape.md', 'bad') $$,
  '23514', NULL, 'agent_files rejects parent traversal (..) paths'
);

-- 20
select throws_ok(
  $$ insert into public.agent_files (user_id, path, content)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', '/etc/passwd.md', 'bad') $$,
  '23514', NULL, 'agent_files rejects absolute paths'
);

-- 21
select throws_ok(
  $$ insert into public.agent_files (user_id, path, content)
     values ('aaaaaaaa-0000-4000-8000-0000000002a1', 'memory/script.sh', 'echo hi') $$,
  '23514', NULL, 'agent_files rejects disallowed file extensions'
);

update public.agent_files
   set content = '# v2'
 where path = 'memory/profil.md';

-- 22
select is(
  (select version from public.agent_files where path = 'memory/profil.md'),
  2,
  'updating agent_files content increments version automatically'
);

-- 23
select is(
  (select version::text || ':' || content from public.agent_file_versions where path = 'memory/profil.md'),
  '1:# v1',
  'updating agent_files archives previous content into agent_file_versions'
);

-- 24
select throws_ok(
  $$ delete from public.agent_files where path = 'memory/profil.md' $$,
  '42501', NULL, 'authenticated is forbidden from deleting agent_files rows'
);

-- 25
select throws_ok(
  $$ insert into public.agent_file_versions (file_id, user_id, path, version, content, sha256, actor)
     select id, user_id, path, 99, 'forged', repeat('b', 64), 'student'
       from public.agent_files where path = 'memory/profil.md' $$,
  '42501', NULL, 'authenticated cannot insert directly into agent_file_versions'
);

update public.agent_files
   set archived_at = now()
 where path = 'memory/profil.md';

-- 26
select is(
  (select version from public.agent_files where path = 'memory/profil.md'),
  2,
  'archiving an agent_file leaves version unchanged'
);

select public.revoke_agent_sync_token(((public.agent_sync_overview() -> 'tokens' -> 0) ->> 'id')::uuid);
-- 27
select is(
  jsonb_array_length(public.agent_sync_overview() -> 'tokens'),
  0,
  'revoke_agent_sync_token removes the token from active overview'
);

-- ---------------------------------------------------------------------------
-- As Student B (authenticated): strict RLS isolation (assertions 28..30)
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated"}';

-- 28
select is(
  (select count(*)::int from public.agent_files),
  0,
  'student B sees none of student A''s agent_files'
);

-- 29
select is(
  (select count(*)::int from public.agent_file_versions),
  0,
  'student B sees none of student A''s agent_file_versions'
);

-- 30
select is(
  jsonb_array_length(public.agent_sync_overview() -> 'tokens'),
  0,
  'student B sees none of student A''s sync tokens'
);

-- 31–32: an outside AI's session (its token carries client_id) neither issues nor revokes a sync key.
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000002b2","role":"authenticated","client_id":"claude-ai"}';

-- 31
select throws_ok(
  $$ select public.issue_agent_sync_token('Dış YZ') $$,
  '42501', NULL, 'an outside AI cannot issue a sync token'
);

-- 32
select throws_ok(
  $$ select public.revoke_agent_sync_token(gen_random_uuid()) $$,
  '42501', NULL, 'an outside AI cannot revoke a sync token'
);

select * from finish();
rollback;
