-- =============================================================================
-- Tekrar as an MCP server (web): outside AIs — Claude, ChatGPT, Gemini CLI,
-- Claude Code, Cursor — reach the study assistant's tools with the student's
-- own sign-in, and what they do shows live in the open Tekrar tab.
--
-- Sign-in is Supabase Auth's OAuth 2.1 server: the outside AI registers
-- itself, the student approves it on /oauth/consent, and every request
-- carries an ordinary access token of theirs (plus a client_id claim). Row
-- level security and every planner and RPC therefore work exactly as for the
-- web app; nothing here hands out a key of its own.
--
--   mcp_connections   one outside AI the student approved (one OAuth client):
--                     the name it gives itself, the student's own name for it,
--                     whether it may change plans and tasks, when it was last
--                     seen. Written by the mcp-server function; the student
--                     renames it, turns writing off, or removes it.
--   mcp_sessions      one conversation of that AI (the MCP session), and the
--                     assistant thread its tool calls are written into — the
--                     "live canvas" the Tekrar tab watches. A short lock keeps
--                     two of its calls from minting handles at once.
--   assistant_threads.mcp_connection_id / outside_client
--                     a thread an outside AI writes: shown with its name.
--   mcp_handoffs      "Dış yapay zekâyla çalış": a question from a Tekrar
--                     screen, with the rows it points at, waiting under a short
--                     code until the outside AI opens it (open_handoff). Its
--                     thread exists from the start, so the tab can show it.
--   mcp_live_events   one line per tool call, sent to the open tab over
--                     Realtime: what happened, in which thread, which screens
--                     to refresh. Kept for a day.
--
-- The mobile app reads none of this.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Connections: one outside AI the student approved.
-- ----------------------------------------------------------------------------
create table public.mcp_connections (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  -- The OAuth client the access token was issued to (its client_id claim);
  -- 'direct' for a plain session token pasted into a tool by hand.
  client_id       text not null,
  -- What the AI calls itself in MCP's initialize (clientInfo.name), and its version.
  client_name     text not null default 'Dış yapay zekâ',
  client_version  text,
  -- Which family it is, read from that name: decides how Tekrar opens it.
  kind            text not null default 'other',
  -- The student's own name for it; null shows the family's name.
  label           text,
  -- Off: the AI reads and advises, and every change it asks for is refused.
  can_write       boolean not null default true,
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint mcp_connections_id_user_key unique (id, user_id),
  constraint mcp_connections_client_key unique (user_id, client_id),
  constraint mcp_connections_client_id_length check (char_length(client_id) between 1 and 200),
  constraint mcp_connections_client_name_length check (char_length(btrim(client_name)) between 1 and 120),
  constraint mcp_connections_client_version_length check (client_version is null or char_length(client_version) <= 60),
  constraint mcp_connections_kind_check check (kind in ('claude', 'claude_code', 'chatgpt', 'gemini', 'cursor', 'codex', 'other')),
  constraint mcp_connections_label_length check (label is null or char_length(btrim(label)) between 1 and 60)
);

comment on table public.mcp_connections is
  'Outside AIs (MCP clients) the student approved through Supabase Auth''s OAuth server. Written by mcp-server.';
comment on column public.mcp_connections.can_write is
  'Whether this AI may change plans, tasks and the mistake book (always through the assistant''s own tools).';

create index mcp_connections_user_idx on public.mcp_connections (user_id, last_seen_at desc);

create trigger mcp_connections_set_updated_at
  before update on public.mcp_connections
  for each row execute function public.set_updated_at();

-- A student keeps at most twenty; a name reads as one line.
create or replace function public.mcp_connections_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id
       or new.client_id is distinct from old.client_id
       or new.created_at is distinct from old.created_at then
      raise exception 'Bir bağlantının sahibi ve kimliği değişmez.' using errcode = '23514';
    end if;
  elsif (select count(*) from public.mcp_connections c where c.user_id = new.user_id) >= 20 then
    raise exception 'En fazla 20 yapay zekâ bağlanabilir; Ayarlar''dan birini kaldır.' using errcode = '23514';
  end if;
  if new.label is not null then
    new.label := nullif(btrim(regexp_replace(new.label, '[[:space:]]+', ' ', 'g')), '');
  end if;
  return new;
end;
$$;

create trigger mcp_connections_prepare
  before insert or update on public.mcp_connections
  for each row execute function public.mcp_connections_prepare();

revoke execute on function public.mcp_connections_prepare() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Threads an outside AI writes.
-- ----------------------------------------------------------------------------
alter table public.assistant_threads
  add column mcp_connection_id uuid,
  add column outside_client text;

alter table public.assistant_threads
  add constraint assistant_threads_mcp_connection_fk
    foreign key (mcp_connection_id, user_id) references public.mcp_connections (id, user_id)
    on delete set null (mcp_connection_id),
  add constraint assistant_threads_outside_client_length
    check (outside_client is null or char_length(btrim(outside_client)) between 1 and 60);

comment on column public.assistant_threads.outside_client is
  'The outside AI (MCP) that writes this thread, by name; null = Tekrar''s own assistant.';

create index assistant_threads_mcp_connection_idx on public.assistant_threads (mcp_connection_id)
  where mcp_connection_id is not null;

-- ----------------------------------------------------------------------------
-- 3. Sessions: one conversation of an outside AI, and the thread it writes.
-- ----------------------------------------------------------------------------
create table public.mcp_sessions (
  -- What the server hands back as Mcp-Session-Id.
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  connection_id     uuid not null,
  thread_id         uuid,
  protocol_version  text not null,
  -- While a tool call runs: the next one waits, so two never mint the same handle.
  lock_until        timestamptz,
  created_at        timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),

  constraint mcp_sessions_id_user_key unique (id, user_id),
  constraint mcp_sessions_connection_fk
    foreign key (connection_id, user_id) references public.mcp_connections (id, user_id) on delete cascade,
  constraint mcp_sessions_thread_fk
    foreign key (thread_id, user_id) references public.assistant_threads (id, user_id) on delete set null (thread_id),
  constraint mcp_sessions_protocol_length check (char_length(protocol_version) between 4 and 20)
);

comment on table public.mcp_sessions is
  'MCP sessions of outside AIs and the assistant thread each writes (the live canvas). Service role only.';

create index mcp_sessions_connection_idx on public.mcp_sessions (connection_id, last_seen_at desc);
create index mcp_sessions_thread_idx on public.mcp_sessions (thread_id) where thread_id is not null;

-- Sessions a client never came back to are gone after a month.
create or replace function public.mcp_sessions_prune()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.mcp_sessions s
   where s.user_id = new.user_id and s.last_seen_at < now() - interval '30 days';
  return null;
end;
$$;

create trigger mcp_sessions_prune
  after insert on public.mcp_sessions
  for each row execute function public.mcp_sessions_prune();

revoke execute on function public.mcp_sessions_prune() from public, anon, authenticated;

-- The lock a tool call holds on its session for at most p_seconds; false while another holds it.
create or replace function public.mcp_session_lock(p_session_id uuid, p_user_id uuid, p_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.mcp_sessions s
     set lock_until = now() + make_interval(secs => greatest(1, least(p_seconds, 600))),
         last_seen_at = now()
   where s.id = p_session_id
     and s.user_id = p_user_id
     and (s.lock_until is null or s.lock_until < now());
  return found;
end;
$$;

create or replace function public.mcp_session_unlock(p_session_id uuid, p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.mcp_sessions s set lock_until = null where s.id = p_session_id and s.user_id = p_user_id;
$$;

revoke execute on function public.mcp_session_lock(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.mcp_session_unlock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.mcp_session_lock(uuid, uuid, integer) to service_role;
grant execute on function public.mcp_session_unlock(uuid, uuid) to service_role;

-- ----------------------------------------------------------------------------
-- 4. Hand-offs: a question from a Tekrar screen, waiting for the outside AI.
-- ----------------------------------------------------------------------------
create table public.mcp_handoffs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  -- Six Crockford base32 letters: what the student's prompt carries ("Tekrar devri K7M2QX").
  code           text not null,
  request        text not null,
  -- What the question points at, as the assistant's context refs ({kind, id, tag?}).
  refs           jsonb not null default '[]'::jsonb,
  -- The assistant toggle the question needs ("files" for a quiz, "write" for a plan).
  needs          text,
  -- The AI the student picked; null = whichever opens it first.
  connection_id  uuid,
  thread_id      uuid not null,
  session_id     uuid,
  claimed_at     timestamptz,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '1 day',

  constraint mcp_handoffs_code_key unique (user_id, code),
  constraint mcp_handoffs_code_shape check (code ~ '^[0-9A-HJKMNP-TV-Z]{6}$'),
  constraint mcp_handoffs_request_length check (char_length(btrim(request)) between 1 and 4000),
  constraint mcp_handoffs_refs_shape check (jsonb_typeof(refs) = 'array' and octet_length(refs::text) <= 16384),
  constraint mcp_handoffs_needs_check check (needs is null or needs in ('write', 'files', 'web')),
  constraint mcp_handoffs_connection_fk
    foreign key (connection_id, user_id) references public.mcp_connections (id, user_id) on delete set null (connection_id),
  constraint mcp_handoffs_thread_fk
    foreign key (thread_id, user_id) references public.assistant_threads (id, user_id) on delete cascade,
  constraint mcp_handoffs_session_fk
    foreign key (session_id, user_id) references public.mcp_sessions (id, user_id) on delete set null (session_id)
);

comment on table public.mcp_handoffs is
  'Questions handed from a Tekrar screen to an outside AI ("Dış yapay zekâyla çalış"), opened with open_handoff.';

create index mcp_handoffs_user_idx on public.mcp_handoffs (user_id, created_at desc);

/**
 * "Dış yapay zekâyla çalış": the question and its rows kept under a fresh
 * code, with the thread the outside AI will write into already open — the
 * tab shows it while the student switches over. Old hand-offs go.
 */
create or replace function public.create_mcp_handoff(
  p_request text,
  p_refs jsonb default '[]'::jsonb,
  p_needs text default null,
  p_connection_id uuid default null
)
returns table (handoff_id uuid, code text, thread_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_client text := 'Dış yapay zekâ';
  v_write boolean := true;
  v_code text;
  v_bytes bytea;
  v_thread uuid;
  v_handoff uuid;
  v_request text := btrim(coalesce(p_request, ''));
  v_title text;
  i integer;
begin
  if v_user is null then
    raise exception 'Oturum gerekli.' using errcode = '42501';
  end if;
  if char_length(v_request) = 0 then
    raise exception 'Devredilecek bir soru yok.' using errcode = '22023';
  end if;
  if p_refs is null or jsonb_typeof(p_refs) <> 'array' then
    raise exception 'Etiketler bir liste olmalı.' using errcode = '22023';
  end if;
  if p_connection_id is not null then
    select coalesce(c.label, case c.kind
             when 'claude' then 'Claude' when 'claude_code' then 'Claude Code' when 'chatgpt' then 'ChatGPT'
             when 'gemini' then 'Gemini' when 'cursor' then 'Cursor' when 'codex' then 'Codex'
             else c.client_name end),
           c.can_write
      into v_client, v_write
      from public.mcp_connections c
     where c.id = p_connection_id and c.user_id = v_user;
    if not found then
      raise exception 'Bu yapay zekâ bağlantısı bulunamadı.' using errcode = 'P0002';
    end if;
  end if;

  delete from public.mcp_handoffs h where h.user_id = v_user and h.expires_at < now();
  if (select count(*) from public.mcp_handoffs h where h.user_id = v_user and h.claimed_at is null) >= 50 then
    raise exception 'Açılmamış çok fazla devir var; biraz sonra tekrar dene.' using errcode = '23514';
  end if;

  v_title := left(btrim(regexp_replace(v_request, '[[:space:]]+', ' ', 'g')), 100);
  insert into public.assistant_threads (user_id, title, capabilities, mcp_connection_id, outside_client)
  values (
    v_user,
    v_title,
    jsonb_build_object('write', v_write, 'web', false, 'files', true, 'mcp', false),
    p_connection_id,
    left(v_client, 60)
  )
  returning id into v_thread;

  for attempt in 1..8 loop
    -- The first six bytes of a v4 UUID are all random (as the Focus Timer's codes).
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    begin
      insert into public.mcp_handoffs (user_id, code, request, refs, needs, connection_id, thread_id)
      values (v_user, v_code, left(v_request, 4000), p_refs, p_needs, p_connection_id, v_thread)
      returning id into v_handoff;
      exit;
    exception when unique_violation then
      v_handoff := null;
    end;
  end loop;
  if v_handoff is null then
    raise exception 'Devir kodu üretilemedi; tekrar dene.' using errcode = '40001';
  end if;

  return query select v_handoff, v_code, v_thread;
end;
$$;

revoke execute on function public.create_mcp_handoff(text, jsonb, text, uuid) from public, anon;
grant execute on function public.create_mcp_handoff(text, jsonb, text, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Live events: one line per tool call, pushed to the open tab.
-- ----------------------------------------------------------------------------
create table public.mcp_live_events (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  thread_id    uuid not null,
  message_id   uuid,
  connection_id uuid,
  client       text not null,
  label        text not null,
  status       text not null default 'done',
  -- The query families the call changed, as the assistant's answers name them.
  invalidate   text[] not null default '{}',
  -- What the call opened on the canvas, when it opened something: the tab may switch to it.
  canvas       text,
  created_at   timestamptz not null default now(),

  constraint mcp_live_events_thread_fk
    foreign key (thread_id, user_id) references public.assistant_threads (id, user_id) on delete cascade,
  constraint mcp_live_events_client_length check (char_length(client) between 1 and 60),
  constraint mcp_live_events_label_length check (char_length(label) between 1 and 300),
  constraint mcp_live_events_status_check check (status in ('running', 'done', 'failed')),
  constraint mcp_live_events_invalidate_count check (cardinality(invalidate) <= 20),
  constraint mcp_live_events_canvas_check check (canvas is null or canvas in ('material', 'quiz', 'feynman_review', 'research_report'))
);

comment on table public.mcp_live_events is
  'What outside AIs did, one row per tool call, for the open Tekrar tab (Realtime). Kept for a day.';

create index mcp_live_events_user_idx on public.mcp_live_events (user_id, created_at desc);

create or replace function public.mcp_live_events_prune()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.mcp_live_events e
   where e.user_id = new.user_id and e.created_at < now() - interval '1 day';
  return null;
end;
$$;

create trigger mcp_live_events_prune
  after insert on public.mcp_live_events
  for each row execute function public.mcp_live_events_prune();

revoke execute on function public.mcp_live_events_prune() from public, anon, authenticated;

-- The open tab hears of them as they are written.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.mcp_live_events;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Who may do what.
--
--    The function writes connections, sessions and events with the service
--    role. The student reads their connections and events, renames a
--    connection, turns its writing off, removes it; reads their hand-offs and
--    makes new ones only through create_mcp_handoff.
-- ----------------------------------------------------------------------------
alter table public.mcp_connections enable row level security;
alter table public.mcp_sessions    enable row level security;
alter table public.mcp_handoffs    enable row level security;
alter table public.mcp_live_events enable row level security;

revoke all on table public.mcp_connections, public.mcp_sessions, public.mcp_handoffs, public.mcp_live_events from anon;
revoke all on table public.mcp_connections, public.mcp_sessions, public.mcp_handoffs, public.mcp_live_events from authenticated;

grant select, delete on public.mcp_connections to authenticated;
grant update (label, can_write) on public.mcp_connections to authenticated;
grant select, delete on public.mcp_handoffs to authenticated;
grant select on public.mcp_live_events to authenticated;

create policy "mcp_connections_select_own" on public.mcp_connections
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mcp_connections_update_own" on public.mcp_connections
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mcp_connections_delete_own" on public.mcp_connections
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mcp_handoffs_select_own" on public.mcp_handoffs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mcp_handoffs_delete_own" on public.mcp_handoffs
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mcp_live_events_select_own" on public.mcp_live_events
  for select to authenticated using ((select auth.uid()) = user_id);

-- mcp_sessions: no policy for the student at all — the service role only.
