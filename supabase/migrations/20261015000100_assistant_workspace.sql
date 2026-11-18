-- =============================================================================
-- The study assistant: its conversations, what it remembers about the
-- student, the files dropped into it and the outside tools it may reach.
--
-- The assistant reads everything the student has — courses, the syllabus,
-- tasks, sessions, the mistake book, reviews, exams — and changes nothing by
-- itself: every change goes through the RPCs and planners that already make
-- it (set_exam_topics, the weekly plan's preview → apply → revert, the cram
-- plan, the check-in engine and its undo). What is new here is only what a
-- conversation needs in order to exist:
--
--   assistant_threads      one conversation: the branch on screen, the
--                          toggles it runs with, its model, and the short
--                          handles (T1, K4, S2…) it has minted — kept, so a
--                          message from yesterday still means the same rows;
--   assistant_messages     a tree, not a list. Editing a question or asking
--                          for another answer starts a sibling, and the
--                          thread remembers which branch is being read. An
--                          answer carries its trace of tool calls, its
--                          citations, its in-chat cards, the artifact it
--                          opened on the canvas and what it cost;
--   assistant_files        PDFs and photos dropped into the chat (F1, F2…),
--                          until the assistant files them under a task or a
--                          topic as ordinary attachments;
--   assistant_memories     what the assistant learned about how this student
--                          studies — shown to them, editable and deletable;
--   assistant_mcp_servers  outside tools (MCP) the student connected. Their
--                          tokens live in Vault, like the OpenRouter key.
--
-- The app reads all of it and writes only what is the student's to decide: a
-- thread's title, branch, toggles and model; memories; MCP connections;
-- files not yet sent. Messages, traces, cards and handles are written by the
-- Edge Function alone — column grants, not only policies, draw that line.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Threads.
-- ----------------------------------------------------------------------------
create table public.assistant_threads (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  title            text not null default 'Yeni sohbet',
  -- The last message of the branch on screen; null falls back to the newest.
  active_leaf_id   uuid,
  -- The bar under the composer: what answers in this thread may do.
  capabilities     jsonb not null default '{"write": false, "web": false, "files": false, "mcp": false}'::jsonb,
  -- The student's pick for this thread; null uses the model from Settings.
  llm_model        text,
  -- Handle → id for every row this thread has named: {"T1": "<task id>", "K4": "<topic id>"}.
  aliases          jsonb not null default '{}'::jsonb,
  archived_at      timestamptz,
  last_message_at  timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint assistant_threads_id_user_key unique (id, user_id),
  constraint assistant_threads_title_length check (char_length(btrim(title)) between 1 and 120),
  constraint assistant_threads_model_length check (llm_model is null or char_length(llm_model) between 2 and 120),
  constraint assistant_threads_capabilities_shape check (
    jsonb_typeof(capabilities) = 'object'
    and capabilities ?& array['write', 'web', 'files', 'mcp']
    and capabilities - array['write', 'web', 'files', 'mcp'] = '{}'::jsonb
    and jsonb_typeof(capabilities -> 'write') = 'boolean'
    and jsonb_typeof(capabilities -> 'web') = 'boolean'
    and jsonb_typeof(capabilities -> 'files') = 'boolean'
    and jsonb_typeof(capabilities -> 'mcp') = 'boolean'
  ),
  constraint assistant_threads_aliases_shape check (
    jsonb_typeof(aliases) = 'object' and octet_length(aliases::text) <= 262144
  )
);

comment on table public.assistant_threads is
  'One assistant conversation: its branch on screen, toggles, model and the handles (T1, K4…) it has minted.';
comment on column public.assistant_threads.aliases is
  'Handles minted in this thread, kept so older messages keep meaning the same rows. Written by the Edge Function.';

create index assistant_threads_user_recent_idx on public.assistant_threads (user_id, last_message_at desc);

create trigger assistant_threads_set_updated_at
  before update on public.assistant_threads
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Messages: a tree of questions and answers.
-- ----------------------------------------------------------------------------
create table public.assistant_messages (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  thread_id        uuid not null,
  -- The message this one follows. Siblings are branches; null is the thread's first question.
  parent_id        uuid,
  role             text not null check (role in ('user', 'assistant')),
  -- An answer is written while it is worked on, so its trace can be watched live.
  status           text not null default 'complete'
                     check (status in ('pending', 'running', 'complete', 'failed', 'cancelled')),
  content          text not null default '',
  -- A question: what the student pointed at with @ and #, and the toggles that were on.
  context_refs     jsonb not null default '[]'::jsonb,
  capabilities     jsonb,
  -- An answer: what it ran, what it cites, the cards it shows, the canvas it opened.
  tool_calls       jsonb not null default '[]'::jsonb,
  citations        jsonb not null default '[]'::jsonb,
  cards            jsonb not null default '[]'::jsonb,
  canvas_artifact  jsonb,
  -- Model, prompt size against its limit, tokens and speed — the telemetry bar.
  usage            jsonb,
  error_message    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint assistant_messages_id_user_key unique (id, user_id),
  -- What a parent and a thread's active leaf point at: a message of the same thread.
  constraint assistant_messages_id_thread_key unique (id, thread_id),
  constraint assistant_messages_thread_fk
    foreign key (thread_id, user_id) references public.assistant_threads (id, user_id) on delete cascade,
  -- Deleting a message deletes the branch below it.
  constraint assistant_messages_parent_fk
    foreign key (parent_id, user_id) references public.assistant_messages (id, user_id) on delete cascade,
  constraint assistant_messages_parent_thread_fk
    foreign key (parent_id, thread_id) references public.assistant_messages (id, thread_id) on delete cascade,
  constraint assistant_messages_content_length check (char_length(content) <= 40000),
  -- A question is written once and whole: never empty, never in progress.
  constraint assistant_messages_question_shape check (
    role = 'assistant'
    or (status = 'complete' and char_length(btrim(content)) between 1 and 8000
        and tool_calls = '[]'::jsonb and citations = '[]'::jsonb and cards = '[]'::jsonb
        and canvas_artifact is null and usage is null)
  ),
  constraint assistant_messages_answer_shape check (
    role = 'user' or (context_refs = '[]'::jsonb and capabilities is null)
  ),
  constraint assistant_messages_error_iff_failed check ((status = 'failed') = (error_message is not null)),
  constraint assistant_messages_error_length check (char_length(error_message) <= 1000),
  constraint assistant_messages_refs_shape check (
    jsonb_typeof(context_refs) = 'array' and octet_length(context_refs::text) <= 16384
    and (capabilities is null or jsonb_typeof(capabilities) = 'object')
  ),
  constraint assistant_messages_trace_shape check (
    jsonb_typeof(tool_calls) = 'array' and octet_length(tool_calls::text) <= 65536
  ),
  constraint assistant_messages_citations_shape check (
    jsonb_typeof(citations) = 'array' and octet_length(citations::text) <= 65536
  ),
  constraint assistant_messages_cards_shape check (
    jsonb_typeof(cards) = 'array' and octet_length(cards::text) <= 262144
  ),
  constraint assistant_messages_canvas_shape check (
    canvas_artifact is null
    or (jsonb_typeof(canvas_artifact) = 'object' and octet_length(canvas_artifact::text) <= 524288)
  ),
  constraint assistant_messages_usage_shape check (usage is null or jsonb_typeof(usage) = 'object')
);

comment on table public.assistant_messages is
  'Questions and answers as a tree: a sibling is another branch. Written by the Edge Function only.';
comment on column public.assistant_messages.tool_calls is
  'The answer''s trace: every tool it ran, with its outcome and duration, in order.';
comment on column public.assistant_messages.cards is
  'In-chat cards: exam scope picker, plan diff, telemetry, weak spots, change sets, quick replies…';

create index assistant_messages_thread_idx on public.assistant_messages (thread_id, created_at);
create index assistant_messages_parent_idx on public.assistant_messages (parent_id) where parent_id is not null;
create index assistant_messages_user_idx on public.assistant_messages (user_id);

create trigger assistant_messages_set_updated_at
  before update on public.assistant_messages
  for each row execute function public.set_updated_at();

-- The branch on screen is a message of the same thread; when it goes, the app
-- falls back to the newest message.
alter table public.assistant_threads
  add constraint assistant_threads_active_leaf_fk
    foreign key (active_leaf_id, id) references public.assistant_messages (id, thread_id)
    on delete set null (active_leaf_id);

create index assistant_threads_active_leaf_idx on public.assistant_threads (active_leaf_id)
  where active_leaf_id is not null;

-- A thread's title reads as one line; a student keeps at most a thousand.
create or replace function public.assistant_threads_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and (select count(*) from public.assistant_threads t where t.user_id = new.user_id) >= 1000 then
    raise exception 'En fazla 1000 sohbet tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
  end if;
  new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

create trigger assistant_threads_prepare
  before insert or update of title on public.assistant_threads
  for each row execute function public.assistant_threads_prepare();

-- A message keeps its place, questions and answers alternate, and a question
-- is never rewritten: editing one is asking again, as a new branch. Fixing
-- the parent once also keeps the tree free of cycles.
create or replace function public.assistant_messages_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent_role text;
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id
       or new.thread_id is distinct from old.thread_id
       or new.parent_id is distinct from old.parent_id
       or new.role is distinct from old.role
       or new.created_at is distinct from old.created_at then
      raise exception 'A message keeps its place in the conversation.' using errcode = '23514';
    end if;
    if old.role = 'user' and new.content is distinct from old.content then
      raise exception 'A question is edited by asking again, as a new branch.' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.parent_id is null then
    if new.role <> 'user' then
      raise exception 'A conversation starts with a question.' using errcode = '23514';
    end if;
  else
    select m.role into v_parent_role
      from public.assistant_messages m
     where m.id = new.parent_id and m.thread_id = new.thread_id and m.user_id = new.user_id;
    if found and v_parent_role = new.role then
      raise exception 'Questions and answers alternate.' using errcode = '23514';
    end if;
  end if;

  if (select count(*) from public.assistant_messages m where m.thread_id = new.thread_id) >= 2000 then
    raise exception 'Bu sohbet çok uzadı; yeni bir sohbet başlat.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger assistant_messages_prepare
  before insert or update on public.assistant_messages
  for each row execute function public.assistant_messages_prepare();

-- A new message is what the student reads next: it becomes the branch on
-- screen, and the thread moves to the top of the list.
create or replace function public.assistant_messages_touch_thread()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.assistant_threads
     set active_leaf_id  = new.id,
         last_message_at = new.created_at
   where id = new.thread_id and user_id = new.user_id;
  return null;
end;
$$;

create trigger assistant_messages_touch_thread
  after insert on public.assistant_messages
  for each row execute function public.assistant_messages_touch_thread();

-- ----------------------------------------------------------------------------
-- 3. Files dropped into the chat.
--
--    Uploaded by the app into its own private bucket, registered here, and
--    tied to the question that carries them when it is sent. The assistant
--    reads them (F1, F2…) and files copies under tasks and topics as ordinary
--    attachments; the chat's own copy goes with its message.
-- ----------------------------------------------------------------------------
create table public.assistant_files (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  -- Null until the question that carries it is sent.
  message_id         uuid,
  storage_path       text not null,
  original_filename  text not null,
  mime_type          text not null,
  size_bytes         integer not null,
  created_at         timestamptz not null default now(),

  constraint assistant_files_id_user_key unique (id, user_id),
  constraint assistant_files_storage_path_key unique (storage_path),
  constraint assistant_files_message_fk
    foreign key (message_id, user_id) references public.assistant_messages (id, user_id) on delete cascade,
  constraint assistant_files_name_length check (char_length(btrim(original_filename)) between 1 and 255),
  constraint assistant_files_mime check (
    mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),
  constraint assistant_files_size check (size_bytes between 1 and 20971520),  -- 20 MB
  constraint assistant_files_path_owned check (storage_path like user_id::text || '/%')
);

comment on table public.assistant_files is
  'PDFs and photos dropped into the assistant (F1, F2…); message_id is set when the question carrying them is sent.';

create index assistant_files_message_idx on public.assistant_files (message_id) where message_id is not null;
create index assistant_files_user_idx on public.assistant_files (user_id, created_at desc);

-- Size and type are what storage measured, not what the device said; a
-- student keeps at most twenty unsent files.
create or replace function public.assistant_files_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_size bigint;
  v_mime text;
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id
       or new.storage_path is distinct from old.storage_path
       or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes
       or new.created_at is distinct from old.created_at
       or (old.message_id is not null and new.message_id is distinct from old.message_id) then
      raise exception 'A file is attached to one question, once.' using errcode = '23514';
    end if;
    return new;
  end if;

  -- Another student's folder is not looked into, not even to say what is there.
  if new.storage_path not like new.user_id::text || '/%' then
    raise exception 'A file lives in its owner''s folder.' using errcode = '23514';
  end if;
  select (o.metadata ->> 'size')::bigint, split_part(o.metadata ->> 'mimetype', ';', 1)
    into v_size, v_mime
    from storage.objects o
   where o.bucket_id = 'assistant-files' and o.name = new.storage_path;
  if not found then
    raise exception 'Dosya henüz yüklenmemiş.' using errcode = '23503';
  end if;
  if v_size is not null then
    new.size_bytes := least(v_size, 2147483647)::integer;
  end if;
  if nullif(v_mime, '') is not null then
    new.mime_type := lower(v_mime);
  end if;
  new.original_filename := btrim(regexp_replace(new.original_filename, '[[:space:]]+', ' ', 'g'));

  if new.message_id is null
     and (select count(*) from public.assistant_files f
           where f.user_id = new.user_id and f.message_id is null) >= 20 then
    raise exception 'Gönderilmemiş en fazla 20 dosya tutulabilir.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.assistant_files_prepare() from public, anon, authenticated;

create trigger assistant_files_prepare
  before insert or update on public.assistant_files
  for each row execute function public.assistant_files_prepare();

-- Storage cannot be emptied from SQL: a deleted row leaves its path in
-- storage_trash, which the app already clears bucket by bucket.
create or replace function public.assistant_files_trash_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.storage_trash (user_id, bucket, path)
  values (old.user_id, 'assistant-files', old.storage_path)
  on conflict (bucket, path) do nothing;
  return old;
end;
$$;

revoke execute on function public.assistant_files_trash_file() from public, anon, authenticated;

create trigger assistant_files_trash_file
  after delete on public.assistant_files
  for each row execute function public.assistant_files_trash_file();

-- The bucket: private, one folder per user, 20 MB a file, 100 MB a student.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'assistant-files', 'assistant-files', false, 20971520,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Bytes the caller's chat folder holds right now, as storage measured them.
create or replace function public.assistant_file_space_used()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
    from storage.objects o
   where o.bucket_id = 'assistant-files'
     and o.name like (select auth.uid())::text || '/%'
$$;

revoke execute on function public.assistant_file_space_used() from public, anon;
grant execute on function public.assistant_file_space_used() to authenticated;

create policy "assistant_files_storage_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'assistant-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- A full folder takes no new file; the one that crosses the line still fits.
create policy "assistant_files_storage_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'assistant-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.assistant_file_space_used() < 104857600  -- 100 MB
  );

create policy "assistant_files_storage_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'assistant-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ----------------------------------------------------------------------------
-- 4. What the assistant remembers about the student.
--
--    Study preferences and teaching notes it picked up in conversation ("örnekle
--    daha iyi anlıyor", "cumartesileri çalışıyor"). Every one is shown in the
--    memory drawer, and the student may add, rewrite or delete any of them;
--    the assistant reads them at the start of every answer.
-- ----------------------------------------------------------------------------
create table public.assistant_memories (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  kind               text not null default 'preference'
                       check (kind in ('preference', 'pedagogy', 'context', 'goal')),
  body               text not null,
  -- Who wrote it down: the assistant in a conversation, or the student in the drawer.
  source             text not null default 'student' check (source in ('assistant', 'student')),
  -- The answer that wrote it, while that answer exists.
  source_message_id  uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint assistant_memories_id_user_key unique (id, user_id),
  constraint assistant_memories_body_length check (char_length(btrim(body)) between 2 and 500),
  constraint assistant_memories_message_fk
    foreign key (source_message_id, user_id) references public.assistant_messages (id, user_id)
    on delete set null (source_message_id)
);

comment on table public.assistant_memories is
  'Study preferences and teaching notes the assistant keeps about the student; theirs to read, edit and delete.';

-- The same note twice says nothing new.
create unique index assistant_memories_body_key on public.assistant_memories (user_id, lower(body));
create index assistant_memories_message_idx on public.assistant_memories (source_message_id)
  where source_message_id is not null;

create trigger assistant_memories_set_updated_at
  before update on public.assistant_memories
  for each row execute function public.set_updated_at();

create or replace function public.assistant_memories_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and (select count(*) from public.assistant_memories m where m.user_id = new.user_id) >= 200 then
    raise exception 'Hafızada en fazla 200 not tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
  end if;
  new.body := btrim(regexp_replace(new.body, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

create trigger assistant_memories_prepare
  before insert or update of body on public.assistant_memories
  for each row execute function public.assistant_memories_prepare();

-- ----------------------------------------------------------------------------
-- 5. Outside tools over MCP.
--
--    The student names a server ("notion"), gives its address and, when it
--    needs one, a token. The token goes into Vault and is read back by the
--    Edge Function only; the row keeps its last four characters. A token is
--    sent only to the address it was given for: changing the address drops it.
-- ----------------------------------------------------------------------------
create table public.assistant_mcp_servers (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  -- What the assistant calls it by: "notion" in notion.search.
  name             text not null,
  label            text not null,
  url              text not null,
  transport        text not null default 'streamable_http' check (transport in ('streamable_http', 'sse')),
  enabled          boolean not null default true,
  -- Tools the student allows; null allows every tool the server offers.
  allowed_tools    text[],
  -- What the server said it offers the last time it was asked. Written by the Edge Function.
  tool_catalog     jsonb not null default '[]'::jsonb,
  token_hint       text,
  token_set_at     timestamptz,
  last_checked_at  timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint assistant_mcp_servers_id_user_key unique (id, user_id),
  constraint assistant_mcp_servers_name_key unique (user_id, name),
  constraint assistant_mcp_servers_name_shape check (name ~ '^[a-z][a-z0-9_]{1,31}$'),
  constraint assistant_mcp_servers_label_length check (char_length(btrim(label)) between 1 and 60),
  constraint assistant_mcp_servers_url_https check (
    char_length(url) <= 2048 and url ~* '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$'
  ),
  constraint assistant_mcp_servers_tools_count check (allowed_tools is null or cardinality(allowed_tools) <= 100),
  constraint assistant_mcp_servers_catalog_shape check (
    jsonb_typeof(tool_catalog) = 'array' and octet_length(tool_catalog::text) <= 131072
  ),
  constraint assistant_mcp_servers_hint_length check (char_length(token_hint) <= 8),
  constraint assistant_mcp_servers_error_length check (char_length(last_error) <= 500)
);

comment on table public.assistant_mcp_servers is
  'MCP servers the student connected to the assistant. Tokens live in Vault (read_mcp_server_token).';

create trigger assistant_mcp_servers_set_updated_at
  before update on public.assistant_mcp_servers
  for each row execute function public.set_updated_at();

-- Name of a server's vault secret. Deterministic, so there is at most one.
create or replace function public.mcp_token_secret_name(p_server_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$ select 'mcp_token_' || p_server_id::text $$;

create or replace function public.assistant_mcp_servers_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.assistant_mcp_servers s where s.user_id = new.user_id) >= 10 then
      raise exception 'En fazla 10 MCP bağlantısı eklenebilir.' using errcode = '23514';
    end if;
  elsif new.url is distinct from old.url or new.transport is distinct from old.transport then
    -- A new address starts without the old one's token and tool list.
    delete from vault.secrets where name = public.mcp_token_secret_name(old.id);
    new.token_hint      := null;
    new.token_set_at    := null;
    new.tool_catalog    := '[]'::jsonb;
    new.last_checked_at := null;
    new.last_error      := null;
  end if;
  new.label := btrim(regexp_replace(new.label, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

revoke execute on function public.assistant_mcp_servers_prepare() from public, anon, authenticated;

create trigger assistant_mcp_servers_prepare
  before insert or update on public.assistant_mcp_servers
  for each row execute function public.assistant_mcp_servers_prepare();

create or replace function public.assistant_mcp_servers_forget_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = public.mcp_token_secret_name(old.id);
  return old;
end;
$$;

revoke execute on function public.assistant_mcp_servers_forget_token() from public, anon, authenticated;

create trigger assistant_mcp_servers_forget_token
  after delete on public.assistant_mcp_servers
  for each row execute function public.assistant_mcp_servers_forget_token();

-- Store / replace a server's token. Called by the student; never returns it.
create or replace function public.set_mcp_server_token(p_server_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_token text := btrim(coalesce(p_token, ''));
  v_name  text := public.mcp_token_secret_name(p_server_id);
  v_hint  text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from public.assistant_mcp_servers where id = p_server_id and user_id = v_user for update;
  if not found then
    raise exception 'mcp server % not found', p_server_id using errcode = 'P0002';
  end if;
  if char_length(v_token) < 8 or char_length(v_token) > 4096 then
    raise exception 'token looks invalid' using errcode = '22023';
  end if;
  -- "Bearer …" is added by the server; a pasted header is not a token.
  if v_token ~ '\s' then
    raise exception 'token must not contain whitespace' using errcode = '22023';
  end if;

  v_hint := right(v_token, 4);
  delete from vault.secrets where name = v_name;
  perform vault.create_secret(v_token, v_name, 'per-user MCP server token');

  update public.assistant_mcp_servers
     set token_hint = v_hint, token_set_at = now()
   where id = p_server_id and user_id = v_user;

  return jsonb_build_object('hint', v_hint, 'set_at', now());
end;
$$;

revoke execute on function public.set_mcp_server_token(uuid, text) from public, anon;
grant execute on function public.set_mcp_server_token(uuid, text) to authenticated;

create or replace function public.clear_mcp_server_token(p_server_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from public.assistant_mcp_servers where id = p_server_id and user_id = v_user for update;
  if not found then
    raise exception 'mcp server % not found', p_server_id using errcode = 'P0002';
  end if;

  delete from vault.secrets where name = public.mcp_token_secret_name(p_server_id);
  update public.assistant_mcp_servers
     set token_hint = null, token_set_at = null
   where id = p_server_id and user_id = v_user;
end;
$$;

revoke execute on function public.clear_mcp_server_token(uuid) from public, anon;
grant execute on function public.clear_mcp_server_token(uuid) to authenticated;

-- Read it. Server side only, and only for the student who owns the server.
create or replace function public.read_mcp_server_token(p_user_id uuid, p_server_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  select s.decrypted_secret into v_token
    from vault.decrypted_secrets s
   where s.name = public.mcp_token_secret_name(p_server_id)
     and exists (
       select 1 from public.assistant_mcp_servers m where m.id = p_server_id and m.user_id = p_user_id
     );
  return v_token;
end;
$$;

revoke execute on function public.read_mcp_server_token(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_mcp_server_token(uuid, uuid) to service_role;

-- ----------------------------------------------------------------------------
-- 6. A standing directive remembers the conversation it was asked for in, the
--    way it remembers the weekly plan run that created it.
-- ----------------------------------------------------------------------------
alter table public.plan_standing_directives
  add column source_message_id uuid,
  add constraint plan_standing_directives_message_fk
    foreign key (source_message_id, user_id) references public.assistant_messages (id, user_id)
    on delete set null (source_message_id);

comment on column public.plan_standing_directives.source_message_id is
  'The assistant answer that added this directive, while that answer exists.';

create index plan_standing_directives_message_idx on public.plan_standing_directives (source_message_id)
  where source_message_id is not null;

-- ----------------------------------------------------------------------------
-- 7. Who may do what.
-- ----------------------------------------------------------------------------
alter table public.assistant_threads     enable row level security;
alter table public.assistant_messages    enable row level security;
alter table public.assistant_files       enable row level security;
alter table public.assistant_memories    enable row level security;
alter table public.assistant_mcp_servers enable row level security;

revoke all on table public.assistant_threads, public.assistant_messages, public.assistant_files,
  public.assistant_memories, public.assistant_mcp_servers from anon;

-- Writes the app may make, column by column. Everything else — new threads,
-- messages, handles, traces, a server's tool list — is the Edge Function's.
revoke insert, update on table public.assistant_threads, public.assistant_messages, public.assistant_files,
  public.assistant_memories, public.assistant_mcp_servers from authenticated;

grant update (title, active_leaf_id, capabilities, llm_model, archived_at)
  on public.assistant_threads to authenticated;
grant insert (id, user_id, storage_path, original_filename, mime_type, size_bytes)
  on public.assistant_files to authenticated;
grant insert (id, user_id, kind, body) on public.assistant_memories to authenticated;
grant update (kind, body) on public.assistant_memories to authenticated;
grant insert (id, user_id, name, label, url, transport, enabled, allowed_tools)
  on public.assistant_mcp_servers to authenticated;
grant update (name, label, url, transport, enabled, allowed_tools)
  on public.assistant_mcp_servers to authenticated;

-- threads: read, rename, switch branch, archive, delete.
create policy "assistant_threads_select_own" on public.assistant_threads
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "assistant_threads_update_own" on public.assistant_threads
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "assistant_threads_delete_own" on public.assistant_threads
  for delete to authenticated using ((select auth.uid()) = user_id);

-- messages: read, and delete a branch.
create policy "assistant_messages_select_own" on public.assistant_messages
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "assistant_messages_delete_own" on public.assistant_messages
  for delete to authenticated using ((select auth.uid()) = user_id);

-- files: upload into the composer, take back before sending; a sent file goes with its message.
create policy "assistant_files_select_own" on public.assistant_files
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "assistant_files_insert_own" on public.assistant_files
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "assistant_files_delete_unsent" on public.assistant_files
  for delete to authenticated using ((select auth.uid()) = user_id and message_id is null);

-- memories: everything, on their own.
create policy "assistant_memories_select_own" on public.assistant_memories
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "assistant_memories_insert_own" on public.assistant_memories
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "assistant_memories_update_own" on public.assistant_memories
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "assistant_memories_delete_own" on public.assistant_memories
  for delete to authenticated using ((select auth.uid()) = user_id);

-- MCP servers: everything, on their own; the token through its functions.
create policy "assistant_mcp_servers_select_own" on public.assistant_mcp_servers
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "assistant_mcp_servers_insert_own" on public.assistant_mcp_servers
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "assistant_mcp_servers_update_own" on public.assistant_mcp_servers
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "assistant_mcp_servers_delete_own" on public.assistant_mcp_servers
  for delete to authenticated using ((select auth.uid()) = user_id);
