-- The assistant's conversations, memories, files and MCP connections.
-- Run with: npx supabase test db
--
-- Proves that a conversation is a tree that keeps its shape (questions and
-- answers alternate, a parent stays in its thread, a question is never
-- rewritten, deleting a message takes its branch), that the app writes only
-- what is the student's to decide while the Edge Function writes the rest,
-- that one student never sees another's, that an MCP token goes into Vault and
-- never back out to the app — and is dropped when the address changes — and
-- that chat files are measured by storage and leave their path to be cleared.
begin;
select plan(73);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: student A with two threads, student B with one.
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'b@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('70000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Fizik'),
  ('70000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'Kimya'),
  ('70000000-0000-4000-8000-00000000000b', 'bbbbbbbb-0000-4000-8000-000000000002', 'B sohbeti');

-- One at a time, the way the Edge Function writes them:
-- q1 → a1 → q2 → a2, and q2b, an edited second question, beside q2.
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('71000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001', null, 'user', 'Fizikte nasılım?');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, tool_calls) values
  ('71000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001', 'assistant',
   'Vize kapsamı seçilmemiş.', '[{"id": "s1-1", "tool": "get_student_telemetry"}]');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('71000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002', 'user', '5. haftaya kadar');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, status, content) values
  ('71000000-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000003', 'assistant', 'running', '');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('71000000-0000-4000-8000-000000000005', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002', 'user', '6. haftaya kadar');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content) values
  ('71000000-0000-4000-8000-000000000021', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000002', null, 'user', 'Mol hesapları');

-- ---------------------------------------------------------------------------
-- 1. The tree keeps its shape.
-- ---------------------------------------------------------------------------
select is(
  (select active_leaf_id from public.assistant_threads where id = '70000000-0000-4000-8000-000000000001'),
  '71000000-0000-4000-8000-000000000005'::uuid,
  'the newest message becomes the branch on screen'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', null, 'assistant', 'Merhaba')$$,
  '23514', null, 'a conversation starts with a question'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '71000000-0000-4000-8000-000000000001', 'user', 'İkinci soru')$$,
  '23514', null, 'two questions never follow each other'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002',
     '71000000-0000-4000-8000-000000000002', 'user', 'Başka sohbetten devam')$$,
  '23503', null, 'a parent is a message of the same thread'
);
select throws_ok(
  $$update public.assistant_messages set content = 'değişti' where id = '71000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a question is never rewritten'
);
select throws_ok(
  $$update public.assistant_messages set parent_id = '71000000-0000-4000-8000-000000000005'
     where id = '71000000-0000-4000-8000-000000000004'$$,
  '23514', null, 'a message keeps its parent'
);
select lives_ok(
  $$update public.assistant_messages
       set status = 'complete', content = 'Vize 1: 1–5. haftalar bağlandı.',
           cards = '[{"type": "quick_replies", "id": "c1"}]'
     where id = '71000000-0000-4000-8000-000000000004'$$,
  'an answer is written while it is worked on'
);
select throws_ok(
  $$update public.assistant_messages set status = 'failed' where id = '71000000-0000-4000-8000-000000000004'$$,
  '23514', null, 'a failed answer says why'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content, cards) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '71000000-0000-4000-8000-000000000004', 'user', 'Kartlı soru', '[{"type": "plan_diff"}]')$$,
  '23514', null, 'a question carries no cards'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '71000000-0000-4000-8000-000000000004', 'user', '   ')$$,
  '23514', null, 'a question is never empty'
);

-- ---------------------------------------------------------------------------
-- 2. What the app may do, as A.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  (select count(*)::int from public.assistant_messages where thread_id = '70000000-0000-4000-8000-000000000001'),
  5,
  'A reads their whole conversation, every branch'
);
select throws_ok(
  $$insert into public.assistant_threads (user_id, title) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Elle')$$,
  '42501', null, 'threads are started by the server, not the app'
);
select throws_ok(
  $$insert into public.assistant_messages (user_id, thread_id, parent_id, role, content) values
    ('aaaaaaaa-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '71000000-0000-4000-8000-000000000004', 'user', 'Doğrudan')$$,
  '42501', null, 'the app cannot write a message'
);
select throws_ok(
  $$update public.assistant_messages set content = 'sahte cevap' where id = '71000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'the app cannot edit an answer'
);
select lives_ok(
  $$update public.assistant_threads
       set title = '  Fizik   vizesi ', active_leaf_id = '71000000-0000-4000-8000-000000000004',
           capabilities = '{"write": true, "web": false, "files": true, "mcp": false}'
     where id = '70000000-0000-4000-8000-000000000001'$$,
  'A renames the thread, switches branch and turns on writing'
);
select is(
  (select title from public.assistant_threads where id = '70000000-0000-4000-8000-000000000001'),
  'Fizik vizesi',
  'the title is tidied on the way in'
);
select throws_ok(
  $$update public.assistant_threads set aliases = '{"T1": "e0000000-0000-4000-8000-00000000000a"}'
     where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'the app cannot write the handles'
);
select throws_ok(
  $$update public.assistant_threads set active_leaf_id = '71000000-0000-4000-8000-000000000021'
     where id = '70000000-0000-4000-8000-000000000001'$$,
  '23503', null, 'the branch on screen is a message of the same thread'
);
select throws_ok(
  $$update public.assistant_threads set capabilities = '{"write": true}'
     where id = '70000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'the toggles are all there, and nothing else'
);

delete from public.assistant_messages where id = '71000000-0000-4000-8000-000000000003';
select is(
  (select array_agg(id order by id) from public.assistant_messages
    where thread_id = '70000000-0000-4000-8000-000000000001'),
  array['71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002',
        '71000000-0000-4000-8000-000000000005']::uuid[],
  'deleting a question takes its branch with it, and leaves the sibling'
);
select is(
  (select active_leaf_id from public.assistant_threads where id = '70000000-0000-4000-8000-000000000001'),
  null,
  'a deleted branch is no longer on screen'
);
reset role;

-- ---------------------------------------------------------------------------
-- 3. Memories.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into public.assistant_memories (id, user_id, kind, body) values
    ('72000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pedagogy',
     '  Örnekle   daha iyi anlıyor ')$$,
  'A writes a memory in the drawer'
);
select is(
  (select body || ' · ' || source from public.assistant_memories where id = '72000000-0000-4000-8000-000000000001'),
  'Örnekle daha iyi anlıyor · student',
  'it is tidied and marked as the student''s'
);
select throws_ok(
  $$insert into public.assistant_memories (user_id, body, source) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'Sabahları çalışır', 'assistant')$$,
  '42501', null, 'the app cannot claim the assistant wrote it'
);
select throws_ok(
  $$insert into public.assistant_memories (user_id, body) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'örnekle daha iyi anlıyor')$$,
  '23505', null, 'the same note twice is refused'
);
select lives_ok(
  $$update public.assistant_memories set body = 'Somut örnekle daha iyi anlıyor', kind = 'preference'
     where id = '72000000-0000-4000-8000-000000000001'$$,
  'A rewrites a memory'
);
select throws_ok(
  $$update public.assistant_memories set source_message_id = '71000000-0000-4000-8000-000000000002'
     where id = '72000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'where a memory came from is not the app''s to say'
);
select throws_ok(
  $$insert into public.assistant_memories (user_id, body) values ('bbbbbbbb-0000-4000-8000-000000000002', 'sızma')$$,
  '42501', null, 'A cannot write a memory for B'
);
reset role;

-- The assistant's own note, from an answer, as the Edge Function writes it.
insert into public.assistant_memories (id, user_id, kind, body, source, source_message_id) values
  ('72000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001', 'context',
   'Cumartesileri çalışıyor', 'assistant', '71000000-0000-4000-8000-000000000002');

-- ---------------------------------------------------------------------------
-- 4. MCP connections and their tokens.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into public.assistant_mcp_servers (id, user_id, name, label, url) values
    ('73000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'notion',
     ' Notion  notlarım ', 'https://mcp.example.com/mcp')$$,
  'A connects an MCP server'
);
select throws_ok(
  $$insert into public.assistant_mcp_servers (user_id, name, label, url) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'yerel', 'Yerel', 'http://localhost:3000/mcp')$$,
  '23514', null, 'only https addresses'
);
select throws_ok(
  $$insert into public.assistant_mcp_servers (user_id, name, label, url) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'Notion!', 'Notion', 'https://mcp.example.com/mcp')$$,
  '23514', null, 'a server''s name is a plain lowercase handle'
);
select is(
  (select public.set_mcp_server_token('73000000-0000-4000-8000-000000000001', 'ntn_abcdefgh1234wxyz') ->> 'hint'),
  'wxyz',
  'storing a token returns only its last characters'
);
select is(
  (select label || ' · ' || token_hint from public.assistant_mcp_servers
    where id = '73000000-0000-4000-8000-000000000001'),
  'Notion notlarım · wxyz',
  'the row keeps the hint, not the token'
);
select throws_ok(
  $$select public.read_mcp_server_token('aaaaaaaa-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'the app cannot read a token back, not even its own'
);
select throws_ok(
  $$select public.set_mcp_server_token('73000000-0000-4000-8000-000000000001', 'Bearer abcdefgh')$$,
  '22023', null, 'a pasted header is not a token'
);
select throws_ok(
  $$update public.assistant_mcp_servers set tool_catalog = '[{"name": "sahte"}]'
     where id = '73000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'the tool list is what the server said, not what the app says'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.set_mcp_server_token('73000000-0000-4000-8000-000000000001', 'bbbbbbbbbbbbbbbb')$$,
  'P0002', null, 'B cannot put a token on A''s server'
);
reset role;

set local role service_role;
select is(
  public.read_mcp_server_token('aaaaaaaa-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001'),
  'ntn_abcdefgh1234wxyz',
  'the server reads the token it will call with'
);
select is(
  public.read_mcp_server_token('bbbbbbbb-0000-4000-8000-000000000002', '73000000-0000-4000-8000-000000000001'),
  null,
  'a token is read only for the student who owns the server'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
update public.assistant_mcp_servers set url = 'https://other.example.org/mcp'
 where id = '73000000-0000-4000-8000-000000000001';
select is(
  (select token_hint from public.assistant_mcp_servers where id = '73000000-0000-4000-8000-000000000001'),
  null,
  'a new address starts without the old one''s token'
);
reset role;
select is(
  (select count(*)::int from vault.secrets where name = public.mcp_token_secret_name('73000000-0000-4000-8000-000000000001')),
  0,
  'and the token is gone from Vault'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.set_mcp_server_token('73000000-0000-4000-8000-000000000001', 'ntn_secondtoken9999')$$,
  'A gives the new address a token'
);
delete from public.assistant_mcp_servers where id = '73000000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*)::int from vault.secrets where name = public.mcp_token_secret_name('73000000-0000-4000-8000-000000000001')),
  0,
  'deleting a server deletes its token'
);

-- ---------------------------------------------------------------------------
-- 5. Files dropped into the chat.
-- ---------------------------------------------------------------------------
insert into storage.objects (bucket_id, name, metadata) values
  ('assistant-files', 'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000001.pdf',
   '{"size": 1234, "mimetype": "application/pdf"}'),
  ('assistant-files', 'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000002.jpg',
   '{"size": 2048, "mimetype": "image/jpeg"}'),
  ('assistant-files', 'bbbbbbbb-0000-4000-8000-000000000002/74000000-0000-4000-8000-00000000000b.png',
   '{"size": 512, "mimetype": "image/png"}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$insert into public.assistant_files (user_id, storage_path, original_filename, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001/yok.pdf', 'yok.pdf',
     'application/pdf', 10)$$,
  '23503', null, 'a file that was never uploaded is not registered'
);
select lives_ok(
  $$insert into public.assistant_files (id, user_id, storage_path, original_filename, mime_type, size_bytes) values
    ('74000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
     'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000001.pdf', 'odev4.pdf',
     'application/pdf', 1),
    ('74000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000001',
     'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000002.jpg', 'tahta.jpg',
     'image/jpeg', 1)$$,
  'A registers two uploaded files'
);
select is(
  (select size_bytes from public.assistant_files where id = '74000000-0000-4000-8000-000000000001'),
  1234,
  'the size is what storage measured, not what the device said'
);
select throws_ok(
  $$insert into public.assistant_files (user_id, storage_path, original_filename, mime_type, size_bytes) values
    ('aaaaaaaa-0000-4000-8000-000000000001',
     'bbbbbbbb-0000-4000-8000-000000000002/74000000-0000-4000-8000-00000000000b.png', 'b.png', 'image/png', 1)$$,
  '23514', null, 'A cannot register a file from B''s folder'
);
select throws_ok(
  $$insert into public.assistant_files (user_id, message_id, storage_path, original_filename, mime_type, size_bytes)
    values ('aaaaaaaa-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001',
     'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000002.jpg', 'x.jpg', 'image/jpeg', 1)$$,
  '42501', null, 'the app cannot attach a file to a message itself'
);
delete from public.assistant_files where id = '74000000-0000-4000-8000-000000000002';
select is(
  (select path from public.storage_trash where bucket = 'assistant-files'),
  'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000002.jpg',
  'an unsent file taken back leaves its path for the app to clear'
);
select lives_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('assistant-files', 'aaaaaaaa-0000-4000-8000-000000000001/yeni.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  'A uploads into their own chat folder'
);
select throws_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('assistant-files', 'bbbbbbbb-0000-4000-8000-000000000002/sizma.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  '42501', null, 'A cannot upload into B''s chat folder'
);
reset role;

-- The question that carries it is sent: the server ties the file to it.
update public.assistant_files set message_id = '71000000-0000-4000-8000-000000000005'
 where id = '74000000-0000-4000-8000-000000000001';
select throws_ok(
  $$update public.assistant_files set message_id = '71000000-0000-4000-8000-000000000001'
     where id = '74000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a sent file stays with its question'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
delete from public.assistant_files where id = '74000000-0000-4000-8000-000000000001';
select is(
  (select count(*)::int from public.assistant_files where id = '74000000-0000-4000-8000-000000000001'),
  1,
  'a sent file cannot be taken back on its own'
);
reset role;

-- A chat folder at 100 MB takes nothing more.
insert into storage.objects (bucket_id, name, metadata) values
  ('assistant-files', 'aaaaaaaa-0000-4000-8000-000000000001/buyuk.pdf', '{"size": 104857600, "mimetype": "application/pdf"}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('assistant-files', 'aaaaaaaa-0000-4000-8000-000000000001/fazla.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  '42501', null, 'a full chat folder refuses the next upload'
);
reset role;

-- ---------------------------------------------------------------------------
-- 6. B sees and touches none of it; anonymous callers get nothing.
-- ---------------------------------------------------------------------------
insert into public.assistant_mcp_servers (user_id, name, label, url) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'takvim', 'Takvim', 'https://mcp.example.com/takvim');

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.assistant_threads where user_id = 'aaaaaaaa-0000-4000-8000-000000000001')
    + (select count(*)::int from public.assistant_messages)
    + (select count(*)::int from public.assistant_memories)
    + (select count(*)::int from public.assistant_mcp_servers)
    + (select count(*)::int from public.assistant_files)
    + (select count(*)::int from storage.objects where bucket_id = 'assistant-files'
        and name like 'aaaaaaaa-0000-4000-8000-000000000001/%'),
  0,
  'B sees none of A''s threads, messages, memories, servers or files'
);
select is(
  (select count(*)::int from public.assistant_threads),
  1,
  'B sees their own thread'
);
update public.assistant_threads set title = 'ele geçirildi' where id = '70000000-0000-4000-8000-000000000001';
delete from public.assistant_messages where thread_id = '70000000-0000-4000-8000-000000000001';
delete from public.assistant_memories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001';
reset role;
select is(
  (select title from public.assistant_threads where id = '70000000-0000-4000-8000-000000000001'),
  'Fizik vizesi',
  'B cannot rename A''s thread'
);
select is(
  (select count(*)::int from public.assistant_messages where thread_id = '70000000-0000-4000-8000-000000000001')
    + (select count(*)::int from public.assistant_memories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  5,
  'B cannot delete A''s messages or memories'
);

set local role anon;
select throws_ok('select count(*) from public.assistant_threads', '42501', null, 'anon cannot read threads');
select throws_ok('select count(*) from public.assistant_messages', '42501', null, 'anon cannot read messages');
select throws_ok('select count(*) from public.assistant_memories', '42501', null, 'anon cannot read memories');
select throws_ok('select count(*) from public.assistant_mcp_servers', '42501', null, 'anon cannot read MCP servers');
reset role;

-- ---------------------------------------------------------------------------
-- 7. What outlives a deleted answer, and what goes with a deleted thread.
-- ---------------------------------------------------------------------------
insert into public.plan_standing_directives (id, user_id, label, directives, source_message_id) values
  ('75000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Pazartesileri hafif tut',
   '{"intensity": null}', '71000000-0000-4000-8000-000000000002');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
delete from public.assistant_messages where id = '71000000-0000-4000-8000-000000000002';
select is(
  (select count(*)::int from public.assistant_messages where thread_id = '70000000-0000-4000-8000-000000000001'),
  1,
  'deleting an answer takes everything after it'
);
select is(
  (select source_message_id from public.assistant_memories where id = '72000000-0000-4000-8000-000000000002'),
  null,
  'the assistant''s note stays when the answer that wrote it goes'
);
select is(
  (select label from public.plan_standing_directives where source_message_id is null
     and id = '75000000-0000-4000-8000-000000000001'),
  'Pazartesileri hafif tut',
  'so does a standing directive it added'
);
select is(
  (select count(*)::int from public.storage_trash
    where path = 'aaaaaaaa-0000-4000-8000-000000000001/74000000-0000-4000-8000-000000000001.pdf'),
  1,
  'a file goes with the question that carried it, and leaves its path behind'
);
select lives_ok(
  $$delete from public.assistant_threads where id = '70000000-0000-4000-8000-000000000001'$$,
  'A deletes a whole thread'
);
select is(
  (select count(*)::int from public.assistant_messages where thread_id = '70000000-0000-4000-8000-000000000001'),
  0,
  'and its messages go with it'
);
reset role;

-- ---------------------------------------------------------------------------
-- 8. Limits: a thousand threads.
-- ---------------------------------------------------------------------------
insert into public.assistant_threads (user_id, title)
select 'bbbbbbbb-0000-4000-8000-000000000002', 'Sohbet ' || n from generate_series(2, 1000) as n;
select throws_ok(
  $$insert into public.assistant_threads (user_id, title) values ('bbbbbbbb-0000-4000-8000-000000000002', 'Bir tane daha')$$,
  '23514', null, 'a student keeps at most a thousand threads'
);

-- ---------------------------------------------------------------------------
-- 9. How a question was asked: an ordinary question or a Feynman explanation.
-- ---------------------------------------------------------------------------
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, intent) values
  ('71000000-0000-4000-8000-000000000031', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000002', null, 'user', 'Entropiyi şöyle anlatırım…', 'feynman');
insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, status) values
  ('71000000-0000-4000-8000-000000000032', 'aaaaaaaa-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000002', '71000000-0000-4000-8000-000000000031', 'assistant', 'pending');
select is(
  (select intent from public.assistant_messages where id = '71000000-0000-4000-8000-000000000031'),
  'feynman',
  'a question keeps how it was asked'
);
select is(
  (select intent from public.assistant_messages where id = '71000000-0000-4000-8000-000000000032'),
  'chat',
  'an intent left out is an ordinary question'
);
select throws_ok(
  $$update public.assistant_messages set intent = 'sohbet' where id = '71000000-0000-4000-8000-000000000032'$$,
  '23514', null, 'only the known intents are kept'
);
set local role authenticated;
set local request.jwt.claims = '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}';
select throws_ok(
  $$update public.assistant_messages set intent = 'chat' where id = '71000000-0000-4000-8000-000000000031'$$,
  '42501', null, 'the app cannot rewrite how a question was asked'
);
reset role;

select * from finish();
rollback;
