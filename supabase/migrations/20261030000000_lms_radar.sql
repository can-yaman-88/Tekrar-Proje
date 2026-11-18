-- =============================================================================
-- Okul radarı: the student's Moodle, read through the mobile app's own web
-- service (moodle_mobile_app) — the key the official app gets at login.
--
--   lms_links             what is safe to show back about the connection: the
--                         site, the name Moodle knows the student by, the
--                         courses they are enrolled in (to match), the last
--                         sync. Written by the lms-sync function only.
--   Vault lms_token_<user> {"site_url", "token", "private_token"}: in from the
--                         server only, after it checked the key against the
--                         site (set_lms_credentials); out to the service role
--                         only (read_lms_credentials). Never back to the app.
--   courses.lms_course_id which Moodle course a Tekrar course is
--                         ("PHYS 102.01" → Fizik II), set with set_course_lms_link.
--   lms_events            every assignment, announcement and course event the
--                         radar has seen, by Moodle's id and Moodle's last
--                         change: seen and unchanged is skipped before any
--                         model is asked. pending → applied (as one "/okul"
--                         check-in, undone in Geçmiş like any other) or
--                         dismissed.
--   attachments.origin    'lms': a teacher's PDF, downloaded once into the
--                         library under its course, and given to the homework
--                         task once that task exists.
--
-- The radar is on the study side of the glass wall: it never reads or writes
-- a MAS table.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. The connection.
-- ----------------------------------------------------------------------------
create table public.lms_links (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  /** The site's own address (its wwwroot), no trailing slash. */
  site_url         text not null check (char_length(site_url) between 8 and 300 and site_url ~* '^https?://[^[:space:]/?#]+(/[^[:space:]?#]*)?$'),
  site_name        text check (site_name is null or char_length(site_name) <= 200),
  /** How the site wants its users to log in: app (username + password), browser / embedded (SSO). */
  login_type       text check (login_type is null or login_type in ('app', 'browser', 'embedded')),
  lms_user_id      bigint check (lms_user_id is null or lms_user_id > 0),
  lms_fullname     text check (lms_fullname is null or char_length(lms_fullname) <= 200),
  /** The last characters of the key, so the student can recognise it. Never the key. */
  token_hint       text check (token_hint is null or char_length(token_hint) <= 8),
  /** The courses Moodle lists for the student: [{id, shortname, fullname}], to match against Tekrar's. */
  courses          jsonb not null default '[]'::jsonb check (jsonb_typeof(courses) = 'array'),
  connected_at     timestamptz,
  last_sync_at     timestamptz,
  last_sync_found  integer check (last_sync_found is null or last_sync_found >= 0),
  last_sync_error  text check (last_sync_error is null or char_length(last_sync_error) <= 300),
  updated_at       timestamptz not null default now()
);

comment on table public.lms_links is
  'Okul radarı: per-student Moodle connection status. The key itself is in Vault (lms_token_<user>).';

create trigger lms_links_set_updated_at
  before update on public.lms_links
  for each row execute function public.set_updated_at();

alter table public.lms_links enable row level security;
revoke all on table public.lms_links from anon;
create policy "lms_links_select_own" on public.lms_links
  for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.lms_links from authenticated;

-- ----------------------------------------------------------------------------
-- 2. The key in Vault.
-- ----------------------------------------------------------------------------
create or replace function public.lms_secret_name(p_user_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$ select 'lms_token_' || p_user_id::text $$;

/**
 * Server only: the key lms-sync got from the site (password login) or was
 * given (SSO link, a key pasted), already checked against the site. The site
 * travels inside the secret, so a key is only ever sent to its own site.
 */
create or replace function public.set_lms_credentials(
  p_user_id        uuid,
  p_site_url       text,
  p_token          text,
  p_private_token  text default null,
  p_site_name      text default null,
  p_login_type     text default null,
  p_lms_user_id    bigint default null,
  p_fullname       text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site    text := btrim(coalesce(p_site_url, ''));
  v_token   text := btrim(coalesce(p_token, ''));
  v_private text := nullif(btrim(coalesce(p_private_token, '')), '');
begin
  if v_site !~* '^https?://[^[:space:]/?#]+(/[^[:space:]?#]*)?$' or char_length(v_site) > 300 then
    raise exception 'site url looks invalid' using errcode = '22023';
  end if;
  if v_token !~ '^[0-9A-Za-z]{16,128}$' then
    raise exception 'token looks invalid' using errcode = '22023';
  end if;
  if v_private is not null and v_private !~ '^[0-9A-Za-z]{8,128}$' then
    raise exception 'private token looks invalid' using errcode = '22023';
  end if;
  if p_login_type is not null and p_login_type not in ('app', 'browser', 'embedded') then
    raise exception 'login type looks invalid' using errcode = '22023';
  end if;

  delete from vault.secrets where name = public.lms_secret_name(p_user_id);
  perform vault.create_secret(
    jsonb_build_object('site_url', v_site, 'token', v_token, 'private_token', v_private)::text,
    public.lms_secret_name(p_user_id),
    'per-user Moodle mobile web service key (Okul radarı)'
  );

  insert into public.lms_links (user_id, site_url, site_name, login_type, lms_user_id, lms_fullname, token_hint, connected_at, last_sync_error)
  values (
    p_user_id,
    v_site,
    left(nullif(btrim(coalesce(p_site_name, '')), ''), 200),
    p_login_type,
    p_lms_user_id,
    left(nullif(btrim(coalesce(p_fullname, '')), ''), 200),
    right(v_token, 4),
    now(),
    null
  )
  on conflict (user_id) do update
     set site_url = excluded.site_url,
         site_name = excluded.site_name,
         login_type = coalesce(excluded.login_type, public.lms_links.login_type),
         lms_user_id = excluded.lms_user_id,
         lms_fullname = excluded.lms_fullname,
         token_hint = excluded.token_hint,
         connected_at = excluded.connected_at,
         last_sync_error = null,
         -- Another site's courses are not this site's.
         courses = case when public.lms_links.site_url = excluded.site_url then public.lms_links.courses else '[]'::jsonb end;
end;
$$;

revoke execute on function public.set_lms_credentials(uuid, text, text, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.set_lms_credentials(uuid, text, text, text, text, text, bigint, text) to service_role;

/** Server only: the site and its key, or nulls. */
create or replace function public.read_lms_credentials(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret jsonb;
begin
  select decrypted_secret::jsonb into v_secret
    from vault.decrypted_secrets where name = public.lms_secret_name(p_user_id);
  return jsonb_build_object(
    'site_url', v_secret ->> 'site_url',
    'token', v_secret ->> 'token',
    'private_token', v_secret ->> 'private_token'
  );
end;
$$;

revoke execute on function public.read_lms_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_lms_credentials(uuid) to service_role;

/**
 * "Bağlantıyı kes": the key leaves Vault. What the radar already found and
 * the course matches stay; p_forget takes the connection row (and its course
 * list) with it.
 */
create or replace function public.clear_lms_credentials(p_forget boolean default false)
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

  delete from vault.secrets where name = public.lms_secret_name(v_user);
  if p_forget then
    delete from public.lms_links where user_id = v_user;
  else
    update public.lms_links
       set connected_at = null, token_hint = null, last_sync_error = null
     where user_id = v_user;
  end if;
end;
$$;

revoke execute on function public.clear_lms_credentials(boolean) from public, anon;
grant execute on function public.clear_lms_credentials(boolean) to authenticated;

-- A deleted account (or a forgotten connection) leaves no key behind.
create or replace function public.lms_forget_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = public.lms_secret_name(old.user_id);
  return old;
end;
$$;

revoke execute on function public.lms_forget_secret() from public, anon, authenticated;

create trigger lms_links_forget_secret
  after delete on public.lms_links
  for each row execute function public.lms_forget_secret();

-- ----------------------------------------------------------------------------
-- 3. Which Moodle course a Tekrar course is.
-- ----------------------------------------------------------------------------
alter table public.courses
  add column lms_course_id bigint check (lms_course_id is null or lms_course_id > 0);

create unique index courses_user_lms_course_key on public.courses (user_id, lms_course_id) where lms_course_id is not null;

comment on column public.courses.lms_course_id is
  'The Moodle course this course is (Okul radarı reads its assignments and announcements); null = not matched.';

/**
 * Match a course to a Moodle course, or (null) unmatch it. A Moodle course is
 * one Tekrar course: matching it again moves it here from wherever it was.
 */
create or replace function public.set_course_lms_link(p_course_id uuid, p_lms_course_id bigint default null)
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
  if p_lms_course_id is not null and p_lms_course_id <= 0 then
    raise exception 'lms course id looks invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from public.courses c where c.id = p_course_id and c.user_id = v_user) then
    raise exception 'course % not found', p_course_id using errcode = 'P0002';
  end if;

  if p_lms_course_id is not null then
    update public.courses
       set lms_course_id = null
     where user_id = v_user and lms_course_id = p_lms_course_id and id <> p_course_id;
  end if;
  update public.courses
     set lms_course_id = p_lms_course_id
   where id = p_course_id and user_id = v_user;
end;
$$;

revoke execute on function public.set_course_lms_link(uuid, bigint) from public, anon;
grant execute on function public.set_course_lms_link(uuid, bigint) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. What the radar has seen.
-- ----------------------------------------------------------------------------
create table public.lms_events (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  /** The Tekrar course it was read for; null once that course is gone. */
  course_id         uuid,
  lms_course_id     bigint not null check (lms_course_id > 0),
  kind              text not null check (kind in ('assignment', 'announcement', 'event')),
  /** Moodle's own id: assign:<assignment id>, post:<discussion id>, event:<calendar event id>. */
  external_id       text not null check (external_id ~ '^(assign|post|event):[0-9]{1,18}$'),
  title             text not null check (char_length(title) between 1 and 300),
  /** Its text, tags stripped and cut short. */
  body              text not null default '' check (char_length(body) <= 6000),
  /** Where it opens in Moodle. */
  url               text check (url is null or (char_length(url) <= 2048 and url ~* '^https?://')),
  due_at            timestamptz,
  posted_at         timestamptz,
  /** Moodle's "last modified": an item seen again with the same value is skipped. */
  updated_at_lms    timestamptz not null,
  status            text not null default 'pending' check (status in ('pending', 'applied', 'dismissed')),
  /** What the radar suggests: {summary, lines[], changes{plannedWork, examChanges, examScopes, taskNotes}}, real ids. */
  proposal          jsonb not null default '{}'::jsonb check (jsonb_typeof(proposal) = 'object'),
  /** Its files as Moodle lists them: [{name, mime, size, url, attachmentId}] — attachmentId once kept in the library. */
  files             jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array'),
  attachment_ids    uuid[] not null default '{}' check (cardinality(attachment_ids) <= 5),
  /** 1, then +1 each time Moodle changed it after it was seen: "güncellendi". */
  revision          integer not null default 1 check (revision >= 1),
  /** The "/okul" check-in that applied it; its undo is the check-in's. */
  daily_log_id      uuid references public.daily_logs (id) on delete set null,
  /** The homework tasks it created, so a later change to it becomes a note on them, not a twin. */
  applied_task_ids  uuid[] not null default '{}' check (cardinality(applied_task_ids) <= 10),
  triaged_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint lms_events_external_key unique (user_id, external_id),
  constraint lms_events_course_fk
    foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id)
);

comment on table public.lms_events is
  'Okul radarı: assignments, announcements and course events read from Moodle (L1… to a model), triaged by the student.';

create index lms_events_inbox_idx on public.lms_events (user_id, status, updated_at desc);
create index lms_events_log_idx on public.lms_events (daily_log_id) where daily_log_id is not null;

create trigger lms_events_set_updated_at
  before update on public.lms_events
  for each row execute function public.set_updated_at();

alter table public.lms_events enable row level security;
revoke all on table public.lms_events from anon;
create policy "lms_events_select_own" on public.lms_events
  for select to authenticated using ((select auth.uid()) = user_id);
-- Written by lms-sync (service role); the student triages through the RPC below.
revoke insert, update, delete on public.lms_events from authenticated;

/**
 * "Yoksay" on one or more updates — or, with p_undo, back to the inbox. Only
 * pending updates are dismissed; only dismissed ones come back. Returns how
 * many changed.
 */
create or replace function public.dismiss_lms_events(p_ids uuid[], p_undo boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_ids) > 200 then
    raise exception 'too many updates at once' using errcode = '22023';
  end if;

  if p_undo then
    update public.lms_events
       set status = 'pending', triaged_at = null
     where user_id = v_user and id = any (p_ids) and status = 'dismissed';
  else
    update public.lms_events
       set status = 'dismissed', triaged_at = now()
     where user_id = v_user and id = any (p_ids) and status = 'pending';
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.dismiss_lms_events(uuid[], boolean) from public, anon;
grant execute on function public.dismiss_lms_events(uuid[], boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. A teacher's file in the library.
-- ----------------------------------------------------------------------------
alter table public.attachments drop constraint attachments_origin_check;
alter table public.attachments
  add constraint attachments_origin_check
    check (origin in ('upload', 'checkin', 'assistant_file', 'assistant_doc', 'automation', 'lms'));

comment on column public.attachments.origin is
  'upload | checkin | assistant_file | assistant_doc | automation | lms (downloaded from Moodle by Okul radarı).';

-- The row's rules, as 20261018000200_mistake_attachments left them — except
-- that a school file may be given to its homework task once.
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
