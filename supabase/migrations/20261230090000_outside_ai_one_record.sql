-- ============================================================================
-- One record per connected AI, instead of one per chat (28 Aralık 2026)
--
-- An outside AI (MCP) writes what it does into an assistant thread, so its
-- cards, quizzes and documents have a place. Until now every new chat of that
-- AI opened a thread of its own, even one that only read: the student's
-- conversations filled with them, and at a thousand threads both the student's
-- own new chats and every call of the AI were refused.
--
--   1. A connection remembers the thread it writes into (its record). A new
--      chat goes on in it; a fresh one is opened only when it is full
--      (200 messages), archived or deleted.
--   2. An answer says which kind of outside session wrote it (a chat or a
--      scheduled job): the thread alone no longer tells.
--   3. mcp_call_thread hands a call its thread; mcp_append_call writes the
--      question and its answer at the end of it. Both lock what they read, so
--      two chats working at once still leave one straight conversation.
--   4. The limit of a thousand conversations counts the student's own and the
--      outside AIs' separately.
--
-- Threads already there stay as they are, and a hand-off keeps its own. The
-- log (mcp_live_events) still tells chats apart by session_id. Nothing the
-- phone app reads changes.
-- ============================================================================

-- 1. The record a connection writes into ----------------------------------------
alter table public.mcp_connections add column record_thread_id uuid;
alter table public.mcp_connections
  add constraint mcp_connections_record_thread_fk
    foreign key (record_thread_id, user_id) references public.assistant_threads (id, user_id)
    on delete set null (record_thread_id);

create index mcp_connections_record_thread_idx on public.mcp_connections (record_thread_id)
  where record_thread_id is not null;

comment on column public.mcp_connections.record_thread_id is
  'The assistant thread this AI''s chats are written into, one after another; null until its first call.';

-- 2. Who wrote an answer ----------------------------------------------------------
alter table public.assistant_messages add column outside_actor text;
alter table public.assistant_messages
  add constraint assistant_messages_outside_actor_check
    check (outside_actor is null or (role = 'assistant' and outside_actor in ('claude_chat', 'claude_scheduled')));

comment on column public.assistant_messages.outside_actor is
  'An outside AI''s answer: written in a chat or by a scheduled job. Null for Tekrar''s own assistant and older rows.';

-- 3. The thread of a call ---------------------------------------------------------
/**
 * The thread this session's next call writes into. The session keeps the one
 * it has (a hand-off's, or its connection's record) while there is room in it;
 * otherwise it moves to the connection's record, which is opened when there is
 * none to go on with. p_client is the AI's name as Tekrar shows it.
 */
create or replace function public.mcp_call_thread(
  p_user_id uuid,
  p_connection_id uuid,
  p_session_id uuid,
  p_client text,
  p_capabilities jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_full constant integer := 200;
  v_client text := left(coalesce(nullif(btrim(regexp_replace(coalesce(p_client, ''), '[[:space:]]+', ' ', 'g')), ''), 'Dış yapay zekâ'), 60);
  v_record uuid;
  v_bound uuid;
  v_thread uuid;
begin
  -- Two chats of one AI that start together wait here and get the same record.
  select c.record_thread_id into v_record
    from public.mcp_connections c
   where c.id = p_connection_id and c.user_id = p_user_id
     for update;
  if not found then
    raise exception 'Bu yapay zekâ bağlantısı bulunamadı.' using errcode = 'P0002';
  end if;
  select s.thread_id into v_bound
    from public.mcp_sessions s
   where s.id = p_session_id and s.user_id = p_user_id and s.connection_id = p_connection_id;
  if not found then
    raise exception 'Bu yapay zekâ oturumu bulunamadı.' using errcode = 'P0002';
  end if;

  select t.id into v_thread
    from public.assistant_threads t
   where t.user_id = p_user_id
     and t.id in (v_bound, v_record)
     and t.archived_at is null
     and (select count(*) from public.assistant_messages m where m.thread_id = t.id) < c_full
   order by (t.id = v_bound) desc nulls last
   limit 1;

  if v_thread is null then
    insert into public.assistant_threads (user_id, title, capabilities, mcp_connection_id, outside_client)
    values (
      p_user_id,
      v_client || ' ile konuşmalar · ' || to_char(public.user_today(p_user_id), 'DD.MM.YYYY'),
      p_capabilities,
      p_connection_id,
      v_client
    )
    returning id into v_thread;
    update public.mcp_connections c set record_thread_id = v_thread
     where c.id = p_connection_id and c.user_id = p_user_id;
  elsif v_thread = v_record then
    -- The student gave the AI another name since.
    update public.assistant_threads t set outside_client = v_client
     where t.id = v_thread and t.outside_client is distinct from v_client;
  end if;

  if v_bound is distinct from v_thread then
    update public.mcp_sessions s set thread_id = v_thread
     where s.id = p_session_id and s.user_id = p_user_id;
  end if;
  return v_thread;
end;
$$;

/**
 * One call written at the end of its thread: the question ("🔌 Claude · Plan
 * önizlemesi") and the answer that fills while the tool runs. The thread is
 * held for the two inserts, and their times are taken after that, so calls of
 * two chats never fork the conversation or change places in it.
 */
create or replace function public.mcp_append_call(
  p_user_id uuid,
  p_thread_id uuid,
  p_text text,
  p_refs jsonb,
  p_capabilities jsonb,
  p_actor text
)
returns table (question_id uuid, answer_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent uuid;
  v_last timestamptz;
  v_at timestamptz;
  v_question uuid;
  v_answer uuid;
begin
  perform 1 from public.assistant_threads t where t.id = p_thread_id and t.user_id = p_user_id for update;
  if not found then
    raise exception 'Bu oturumun sohbeti silinmiş; aracı yeniden çağır.' using errcode = 'P0002';
  end if;
  select m.id into v_parent
    from public.assistant_messages m
   where m.thread_id = p_thread_id and m.user_id = p_user_id and m.role = 'assistant'
   order by m.created_at desc, m.id desc
   limit 1;
  select max(m.created_at) into v_last from public.assistant_messages m where m.thread_id = p_thread_id;
  v_at := greatest(clock_timestamp(), coalesce(v_last, '-infinity'::timestamptz) + interval '1 microsecond');

  insert into public.assistant_messages (user_id, thread_id, parent_id, role, status, content, intent, context_refs, capabilities, created_at)
  values (p_user_id, p_thread_id, v_parent, 'user', 'complete', p_text, 'chat', p_refs, p_capabilities, v_at)
  returning id into v_question;
  insert into public.assistant_messages (user_id, thread_id, parent_id, role, status, intent, outside_actor, created_at)
  values (p_user_id, p_thread_id, v_question, 'assistant', 'pending', 'chat', p_actor, v_at + interval '1 microsecond')
  returning id into v_answer;
  return query select v_question, v_answer;
end;
$$;

revoke execute on function public.mcp_call_thread(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.mcp_append_call(uuid, uuid, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.mcp_call_thread(uuid, uuid, uuid, text, jsonb) to service_role;
grant execute on function public.mcp_append_call(uuid, uuid, text, jsonb, jsonb, text) to service_role;

-- 4. A thousand of the student's own, and a thousand of the outside AIs' ----------
create or replace function public.assistant_threads_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and (select count(*) from public.assistant_threads t
           where t.user_id = new.user_id
             and (t.outside_client is null) = (new.outside_client is null)) >= 1000 then
    raise exception 'En fazla 1000 sohbet tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
  end if;
  new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;
