-- =============================================================================
-- Faz 2a: Permanent MCP handle tombstones (1.5), attachment roles & text/TeX
-- MIME support (1.4), and agent workspace files + local sync tokens/state (1.6).
--
--   deleted_code_tombstones  generic AFTER DELETE trigger (KARARLAR #10) so a
--                            deleted permanent code (e.g. Tb3f91a2c) answers
--                            "silinmiş." instead of "bulunamadı.".
--   attachments              adds file_role (FileRole), optional exam_id link,
--                            origin = 'mcp', and text/TeX/CSV/JSON MIME types
--                            (bucket + check constraint).
--   agent_files              per-student markdown/text/TeX/CSV/JSON workspace
--                            files (<= 512 KB, relative paths only, archive
--                            only — no delete for authenticated).
--   agent_file_versions      automatic snapshot of every previous version on
--                            content update (BEFORE UPDATE trigger).
--   agent_sync_tokens        SHA-256 hashes only; readable/writable exclusively
--                            by service_role (never returned to clients).
--   agent_sync_state         lastLocalSyncAt & recent conflict copies per user.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deleted-code tombstones (1.5, KARARLAR #10)
-- ----------------------------------------------------------------------------
create table public.deleted_code_tombstones (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in (
    'D', 'K', 'T', 'S', 'H', 'P', 'M', 'F', 'E', 'Q', 'C', 'N', 'Z', 'G', 'A', 'O', 'B', 'Y'
  )),
  hex8       text not null check (hex8 ~ '^[0-9a-f]{8}$'),
  deleted_at timestamptz not null default now(),
  primary key (user_id, kind, hex8)
);

comment on table public.deleted_code_tombstones is
  'Permanent MCP handle tombstones (user_id, kind, hex8): distinguishes deleted rows ("silinmiş.") from unknown codes ("bulunamadı.").';

create index deleted_code_tombstones_user_deleted_idx
  on public.deleted_code_tombstones (user_id, deleted_at desc);

alter table public.deleted_code_tombstones enable row level security;
revoke all on table public.deleted_code_tombstones from public, anon, authenticated;
grant select, insert, update, delete on table public.deleted_code_tombstones to service_role;

/**
 * Generic AFTER DELETE trigger function: TG_ARGV[0] carries the single-letter
 * handle prefix (e.g. 'T', 'K', 'N'). Skips silently when the owning profile
 * is already gone (account deletion cascade).
 */
create or replace function public.record_deleted_code_tombstone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := tg_argv[0];
  v_hex8 text;
begin
  if old.user_id is null or old.id is null or v_kind is null then
    return old;
  end if;
  if not exists (select 1 from public.profiles p where p.id = old.user_id) then
    return old;
  end if;
  v_hex8 := lower(left(replace(old.id::text, '-', ''), 8));
  begin
    insert into public.deleted_code_tombstones (user_id, kind, hex8, deleted_at)
    values (old.user_id, v_kind, v_hex8, now())
    on conflict (user_id, kind, hex8) do update
       set deleted_at = excluded.deleted_at;
  exception when foreign_key_violation then
    -- Profile removed concurrently during user deletion cascade.
    return old;
  end;
  return old;
end;
$$;

revoke execute on function public.record_deleted_code_tombstone() from public, anon, authenticated;

create trigger courses_tombstone_after_delete
  after delete on public.courses
  for each row execute function public.record_deleted_code_tombstone('D');

create trigger topics_tombstone_after_delete
  after delete on public.topics
  for each row execute function public.record_deleted_code_tombstone('K');

create trigger tasks_tombstone_after_delete
  after delete on public.tasks
  for each row execute function public.record_deleted_code_tombstone('T');

create trigger exams_tombstone_after_delete
  after delete on public.exams
  for each row execute function public.record_deleted_code_tombstone('S');

create trigger topic_mistakes_tombstone_after_delete
  after delete on public.topic_mistakes
  for each row execute function public.record_deleted_code_tombstone('H');

create trigger plan_standing_directives_tombstone_after_delete
  after delete on public.plan_standing_directives
  for each row execute function public.record_deleted_code_tombstone('P');

create trigger assistant_memories_tombstone_after_delete
  after delete on public.assistant_memories
  for each row execute function public.record_deleted_code_tombstone('M');

create trigger assistant_files_tombstone_after_delete
  after delete on public.assistant_files
  for each row execute function public.record_deleted_code_tombstone('F');

create trigger attachments_tombstone_after_delete
  after delete on public.attachments
  for each row execute function public.record_deleted_code_tombstone('E');

create trigger past_exam_questions_tombstone_after_delete
  after delete on public.past_exam_questions
  for each row execute function public.record_deleted_code_tombstone('Q');

create trigger cards_tombstone_after_delete
  after delete on public.cards
  for each row execute function public.record_deleted_code_tombstone('C');

create trigger notes_tombstone_after_delete
  after delete on public.notes
  for each row execute function public.record_deleted_code_tombstone('N');

create trigger assistant_messages_tombstone_after_delete
  after delete on public.assistant_messages
  for each row execute function public.record_deleted_code_tombstone('Z');

create trigger mas_tasks_tombstone_after_delete
  after delete on public.mas_tasks
  for each row execute function public.record_deleted_code_tombstone('G');

create trigger class_sessions_tombstone_after_delete
  after delete on public.class_sessions
  for each row execute function public.record_deleted_code_tombstone('B');

-- ----------------------------------------------------------------------------
-- 2. Attachments: file_role, optional exam_id, origin 'mcp', text/TeX MIMEs (1.4)
-- ----------------------------------------------------------------------------
alter table public.attachments
  add column file_role text not null default 'other',
  add column exam_id uuid;

alter table public.attachments
  add constraint attachments_file_role_check
    check (file_role in (
      'past_exam',
      'answer_key',
      'recitation',
      'homework',
      'lecture',
      'study_material',
      'student_work',
      'other'
    )),
  add constraint attachments_exam_fk
    foreign key (exam_id, user_id) references public.exams (id, user_id)
    on delete set null (exam_id);

create index attachments_exam_idx on public.attachments (exam_id) where exam_id is not null;

comment on column public.attachments.file_role is
  'Semantic role in the student library: past_exam | answer_key | recitation | homework | lecture | study_material | student_work | other.';
comment on column public.attachments.exam_id is
  'Optional exam this library file is tied to (e.g. render_document / upload_file with exam handle); cleared if the exam is deleted.';

alter table public.attachments drop constraint attachments_project_apart;
alter table public.attachments
  add constraint attachments_project_apart
    check (
      mas_project_id is null
      or (course_id is null and topic_id is null and task_id is null and mistake_id is null and exam_id is null)
    );

-- Runs before attachments_prepare (by name). Starting verbatim from 20261029000000_mas_project_workshop.sql
-- with exam_id cleared alongside course/topic/task/mistake when placed in a project.
create or replace function public.attachments_mas_place()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project uuid;
  v_page_set boolean;
begin
  if new.mas_page_id is not null then
    v_page_set := tg_op = 'INSERT' or new.mas_page_id is distinct from old.mas_page_id;
    select p.project_id into v_project
      from public.mas_project_pages p
     where p.id = new.mas_page_id and p.user_id = new.user_id;
    if not found then
      if v_page_set then
        raise exception 'page % not found', new.mas_page_id using errcode = '23503';
      end if;
      new.mas_page_id := null;
    elsif v_page_set then
      new.mas_project_id := v_project;
    elsif new.mas_project_id is distinct from v_project then
      new.mas_page_id := null;
    end if;
  end if;
  if new.mas_project_id is not null then
    new.course_id := null;
    new.topic_id := null;
    new.task_id := null;
    new.mistake_id := null;
    new.exam_id := null;
  end if;
  return new;
end;
$$;

alter table public.attachments drop constraint attachments_origin_check;
alter table public.attachments
  add constraint attachments_origin_check
    check (origin in ('upload', 'checkin', 'assistant_file', 'assistant_doc', 'automation', 'lms', 'mcp'));

comment on column public.attachments.origin is
  'upload | checkin | assistant_file | assistant_doc | automation | lms | mcp (created or uploaded via MCP tools).';

alter table public.attachments drop constraint attachments_mime;
alter table public.attachments
  add constraint attachments_mime
    check (
      mime_type is null
      or mime_type in (
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/webp',
        'text/markdown',
        'text/plain',
        'text/csv',
        'application/json',
        'text/x-tex',
        'application/x-tex'
      )
    );

update storage.buckets
   set allowed_mime_types = array[
     'application/pdf',
     'image/jpeg',
     'image/png',
     'image/webp',
     'text/markdown',
     'text/plain',
     'text/csv',
     'application/json',
     'text/x-tex',
     'application/x-tex'
   ]
 where id = 'attachments';

-- The row's rules, starting verbatim from 20261030000000_lms_radar.sql — plus
-- validating exam_id and deriving its course_id when no topic or course was set.
create or replace function public.attachments_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic  uuid;
  v_course uuid;
  v_size   bigint;
  v_mime   text;
begin
  if tg_op = 'UPDATE' then
    -- The file itself and where it came from are facts; its name, place,
    -- kind and marks are the student's.
    if new.user_id is distinct from old.user_id
       or new.kind is distinct from old.kind
       or new.storage_path is distinct from old.storage_path
       or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes
       or new.created_at is distinct from old.created_at
       or new.origin is distinct from old.origin
       -- A school file waits in the library until its homework exists, then
       -- joins that task once (Okul radarı, lms_events).
       or (new.task_id is distinct from old.task_id and new.task_id is not null
           and not (old.task_id is null and old.origin = 'lms'))
       or (new.mistake_id is distinct from old.mistake_id and new.mistake_id is not null)
       or (new.checkin_attachment_id is distinct from old.checkin_attachment_id
           and new.checkin_attachment_id is not null) then
      raise exception 'Bir ekin dosyası değiştirilemez; adı, yeri, türü ve işaretleri değiştirilebilir.' using errcode = '23514';
    end if;
    new.updated_at := now();
    -- Moved by hand off the entry's topic: it is no longer the entry's. (A
    -- topic that changes course takes its files along; that keeps them.)
    if new.mistake_id is not null and new.topic_id is distinct from old.topic_id then
      new.mistake_id := null;
    end if;
  end if;

  -- An entry's file sits on the entry's topic, whatever the client sent.
  if tg_op = 'INSERT' and new.mistake_id is not null then
    select m.topic_id into v_topic
      from public.topic_mistakes m
     where m.id = new.mistake_id and m.user_id = new.user_id;
    if not found then
      raise exception 'mistake % not found', new.mistake_id using errcode = '23503';
    end if;
    new.topic_id := v_topic;
    new.task_id := null;
  end if;

  -- A task's attachment sits on that task's topic — unless the student moved
  -- it somewhere else by hand: then it lets go of the task.
  if new.task_id is not null then
    select t.topic_id into v_topic
      from public.tasks t
     where t.id = new.task_id and t.user_id = new.user_id;
    if not found then
      raise exception 'task % not found', new.task_id using errcode = '23503';
    end if;
    if tg_op = 'UPDATE'
       and new.topic_id is distinct from old.topic_id
       and new.topic_id is distinct from v_topic then
      new.task_id := null;
    else
      new.topic_id := v_topic;
    end if;
  end if;

  -- An exam's file belongs to the same student and carries the exam's course
  -- when neither topic nor course was specified.
  if new.exam_id is not null then
    select e.course_id into v_course
      from public.exams e
     where e.id = new.exam_id and e.user_id = new.user_id;
    if not found then
      raise exception 'exam % not found', new.exam_id using errcode = '23503';
    end if;
    if new.topic_id is null and new.course_id is null then
      new.course_id := v_course;
    end if;
  end if;

  -- A topic's file carries the topic's course, whatever the client sent.
  if new.topic_id is not null then
    select t.course_id into v_course
      from public.topics t
     where t.id = new.topic_id and t.user_id = new.user_id;
    if not found then
      raise exception 'topic % not found', new.topic_id using errcode = '23503';
    end if;
    new.course_id := v_course;
  end if;

  if new.category = 'auto' then
    new.category := public.guess_attachment_category(new.title, new.mime_type, new.url);
  end if;

  if tg_op = 'INSERT' then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
    if new.checkin_attachment_id is not null then
      new.origin := 'checkin';
    end if;

    if new.kind = 'file' then
      select (o.metadata ->> 'size')::bigint, split_part(o.metadata ->> 'mimetype', ';', 1)
        into v_size, v_mime
        from storage.objects o
       where o.bucket_id = 'attachments' and o.name = new.storage_path;
      if not found then
        raise exception 'Dosya henüz yüklenmemiş.' using errcode = '23503';
      end if;
      -- What storage measured wins over what the device said.
      if v_size is not null then
        new.size_bytes := least(v_size, 2147483647)::integer;
      end if;
      if nullif(v_mime, '') is not null then
        new.mime_type := lower(v_mime);
      end if;
    end if;

    if new.mistake_id is not null
       and (select count(*) from public.attachments a
             where a.mistake_id = new.mistake_id and a.user_id = new.user_id) >= 20 then
      raise exception 'Bir hata maddesine en fazla 20 ek eklenebilir.' using errcode = '23514';
    end if;
    if new.task_id is not null
       and (select count(*) from public.attachments a
             where a.task_id = new.task_id and a.user_id = new.user_id) >= 30 then
      raise exception 'Bir göreve en fazla 30 ek eklenebilir.' using errcode = '23514';
    end if;
    if new.topic_id is not null
       and (select count(*) from public.attachments a
             where a.topic_id = new.topic_id and a.user_id = new.user_id) >= 200 then
      raise exception 'Bir konuya en fazla 200 ek eklenebilir.' using errcode = '23514';
    end if;
    if (select count(*) from public.attachments a where a.user_id = new.user_id) >= 3000 then
      raise exception 'En fazla 3000 dosya tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
    end if;
  elsif new.title is distinct from old.title then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  end if;

  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Agent workspace files & version history (1.6)
-- ----------------------------------------------------------------------------
create table public.agent_files (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  path        text not null,
  content     text not null default '',
  sha256      text not null default repeat('0', 64) check (sha256 ~ '^[0-9a-f]{64}$'),
  version     integer not null default 1 check (version >= 1),
  size_bytes  integer not null default 0 check (size_bytes between 0 and 524288),
  actor       text not null default 'claude_chat'
                check (actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'local_sync', 'system')),
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint agent_files_user_path_key unique (user_id, path),
  constraint agent_files_path_valid check (
    char_length(path) between 3 and 240
    and btrim(path) = path
    and left(path, 1) <> '/'
    and right(path, 1) <> '/'
    and strpos(path, chr(92)) = 0
    and strpos(path, '//') = 0
    and path !~ '(^|/)\.\.(/|$)'
    and path !~ '(^|/)\.(/|$)'
    and path !~ '[[:cntrl:]]'
    and path ~* '\.(md|tex|csv|json|txt)$'
  )
);

comment on table public.agent_files is
  'Agent workspace files (memory/**, _Genel/**, etc.): relative paths, <=512 KB, versioned on every content write, archive-only (no delete).';

create index agent_files_user_active_idx
  on public.agent_files (user_id, path) where archived_at is null;
create index agent_files_user_updated_idx
  on public.agent_files (user_id, updated_at desc);

create table public.agent_file_versions (
  id         uuid primary key default gen_random_uuid(),
  file_id    uuid not null references public.agent_files (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  path       text not null,
  version    integer not null check (version >= 1),
  content    text not null,
  sha256     text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  actor      text not null,
  created_at timestamptz not null default now(),

  constraint agent_file_versions_file_version_key unique (file_id, version)
);

comment on table public.agent_file_versions is
  'Immutable previous versions of agent_files, recorded automatically by agent_files_prepare before any content update.';

create index agent_file_versions_user_path_idx
  on public.agent_file_versions (user_id, path, version desc);

create or replace function public.agent_files_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bytes integer;
begin
  if tg_op = 'INSERT' then
    v_bytes := octet_length(coalesce(new.content, ''));
    if v_bytes > 524288 then
      raise exception 'Dosya 512 KB sınırını aşıyor.' using errcode = '23514';
    end if;
    new.size_bytes := v_bytes;
    new.sha256 := encode(sha256(convert_to(coalesce(new.content, ''), 'UTF8')), 'hex');
    new.version := 1;
    return new;
  end if;

  -- UPDATE
  if new.user_id is distinct from old.user_id or new.path is distinct from old.path then
    raise exception 'Ajan dosyasının sahibi veya yolu değiştirilemez.' using errcode = '23514';
  end if;

  new.updated_at := now();

  if new.content is distinct from old.content then
    v_bytes := octet_length(coalesce(new.content, ''));
    if v_bytes > 524288 then
      raise exception 'Dosya 512 KB sınırını aşıyor.' using errcode = '23514';
    end if;
    insert into public.agent_file_versions (file_id, user_id, path, version, content, sha256, actor)
    values (old.id, old.user_id, old.path, old.version, old.content, old.sha256, old.actor)
    on conflict (file_id, version) do nothing;

    new.size_bytes := v_bytes;
    new.sha256 := encode(sha256(convert_to(coalesce(new.content, ''), 'UTF8')), 'hex');
    new.version := old.version + 1;
  else
    new.size_bytes := old.size_bytes;
    new.sha256 := old.sha256;
    new.version := old.version;
  end if;

  return new;
end;
$$;

revoke execute on function public.agent_files_prepare() from public, anon, authenticated;

create trigger agent_files_prepare
  before insert or update on public.agent_files
  for each row execute function public.agent_files_prepare();

alter table public.agent_files enable row level security;
revoke all on table public.agent_files from public, anon;
-- No delete for authenticated: files are archived via archived_at, never deleted.
revoke delete on table public.agent_files from authenticated;
grant select, insert, update on table public.agent_files to authenticated;
grant select, insert, update, delete on table public.agent_files to service_role;

create policy "agent_files_select_own" on public.agent_files
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "agent_files_insert_own" on public.agent_files
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "agent_files_update_own" on public.agent_files
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

alter table public.agent_file_versions enable row level security;
revoke all on table public.agent_file_versions from public, anon;
revoke insert, update, delete on table public.agent_file_versions from authenticated;
grant select on table public.agent_file_versions to authenticated;
grant select, insert, delete on table public.agent_file_versions to service_role;

create policy "agent_file_versions_select_own" on public.agent_file_versions
  for select to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. Local sync tokens (hash-only, service_role-only) & sync state (1.6)
-- ----------------------------------------------------------------------------
create table public.agent_sync_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label        text not null default 'Yerel bilgisayar' check (char_length(btrim(label)) between 1 and 80),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

comment on table public.agent_sync_tokens is
  'Local Notes sync tokens (tekrar-sync): stores SHA-256 hex hashes only; readable/writable solely by service_role.';

create index agent_sync_tokens_user_idx
  on public.agent_sync_tokens (user_id, created_at desc);

alter table public.agent_sync_tokens enable row level security;
revoke all on table public.agent_sync_tokens from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_sync_tokens to service_role;

create table public.agent_sync_state (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  last_local_sync_at timestamptz,
  last_conflicts     jsonb not null default '[]'::jsonb check (jsonb_typeof(last_conflicts) = 'array'),
  updated_at         timestamptz not null default now()
);

comment on table public.agent_sync_state is
  'Per-user local sync heartbeat: last_local_sync_at and recent conflict copies reported by tekrar-sync.';

alter table public.agent_sync_state enable row level security;
revoke all on table public.agent_sync_state from public, anon;
revoke insert, update, delete on table public.agent_sync_state from authenticated;
grant select on table public.agent_sync_state to authenticated;
grant select, insert, update, delete on table public.agent_sync_state to service_role;

create policy "agent_sync_state_select_own" on public.agent_sync_state
  for select to authenticated using ((select auth.uid()) = user_id);

/**
 * Issues a new local-sync token for the authenticated student. The plaintext
 * token (tsync_<64hex>) is returned ONCE and never stored; only its SHA-256
 * hex digest is kept in agent_sync_tokens.
 */
create or replace function public.issue_agent_sync_token(p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_label text := coalesce(nullif(left(btrim(regexp_replace(coalesce(p_label, ''), '[[:space:]]+', ' ', 'g')), 80), ''), 'Yerel bilgisayar');
  v_token text;
  v_id    uuid;
  v_now   timestamptz := now();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- Only the student's own session issues a key: an outside AI's token (it
  -- carries client_id) must not hand itself a second, longer-lived key.
  if (select auth.jwt() ->> 'client_id') is not null then
    raise exception 'Eşitleme jetonunu yalnızca öğrenci Tekrar''dan oluşturabilir.' using errcode = '42501';
  end if;
  if (select count(*) from public.agent_sync_tokens where user_id = v_user and revoked_at is null) >= 10 then
    raise exception 'En fazla 10 etkin eşitleme jetonu tutulabilir. Önce eski bir jetonu iptal et.' using errcode = '23514';
  end if;

  -- 244 random bits from two v4 UUIDs with an explicit non-JWT prefix.
  v_token := 'tsync_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.agent_sync_tokens (user_id, token_hash, label, created_at)
  values (v_user, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_label, v_now)
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'token', v_token,
    'label', v_label,
    'createdAt', v_now
  );
end;
$$;

revoke execute on function public.issue_agent_sync_token(text) from public, anon;
grant execute on function public.issue_agent_sync_token(text) to authenticated;

/** Revokes an active local-sync token owned by the authenticated student. */
create or replace function public.revoke_agent_sync_token(p_id uuid)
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
  if (select auth.jwt() ->> 'client_id') is not null then
    raise exception 'Eşitleme jetonunu yalnızca öğrenci Tekrar''dan iptal edebilir.' using errcode = '42501';
  end if;
  update public.agent_sync_tokens
     set revoked_at = now()
   where id = p_id and user_id = v_user and revoked_at is null;
  if not found then
    raise exception 'Eşitleme jetonu bulunamadı.' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.revoke_agent_sync_token(uuid) from public, anon;
grant execute on function public.revoke_agent_sync_token(uuid) to authenticated;

/** Web Settings overview for "Notlar eşitlemesi": active token metadata (never hashes) and lastLocalSyncAt. */
create or replace function public.agent_sync_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_last_sync timestamptz;
  v_conflicts jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select s.last_local_sync_at, s.last_conflicts
    into v_last_sync, v_conflicts
    from public.agent_sync_state s
   where s.user_id = v_user;

  return jsonb_build_object(
    'lastLocalSyncAt', v_last_sync,
    'lastConflicts', coalesce(v_conflicts, '[]'::jsonb),
    'tokens', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'label', t.label,
          'createdAt', t.created_at,
          'lastUsedAt', t.last_used_at
        )
        order by t.created_at desc
      )
      from public.agent_sync_tokens t
     where t.user_id = v_user and t.revoked_at is null
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.agent_sync_overview() from public, anon;
grant execute on function public.agent_sync_overview() to authenticated;
