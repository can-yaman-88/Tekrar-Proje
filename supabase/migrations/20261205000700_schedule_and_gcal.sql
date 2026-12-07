-- Faz 4a · 5.1 Sabit Ders Programı + Gün Penceresi & 5.2 Google Takvim Eşitlemesi
-- (SARTNAME 5.1, 5.2; TASARIM Bölüm C & D Faz 4a; KARARLAR #6)
--
-- 1. 5.1 class_sessions: nullable course_id, title, kind, valid_from, valid_until,
--    attend, is_lab sync trigger, permanent code B<8hex> tombstone trigger
-- 2. 5.1 class_session_exceptions: per-date cancellation / override rows with RLS
-- 3. 5.1 profiles.day_window_start / day_window_end (default 08:00–22:00, supports overnight)
--    + column-level UPDATE grant to authenticated
-- 4. 5.2 google_calendar_links & google_calendar_events (separate "Tekrar" calendar,
--    calendar.app.created scope, zero tokens in tables)
-- 5. 5.2 Vault RPCs (service_role only): set_gcal_credentials, read_gcal_credentials
--    (reads shared gmail_client_<uid> + gcal_refresh_<uid> without touching mas_* tables),
--    clear_gcal_credentials + cleanup trigger
-- 6. 5.2 Dirty-marking triggers on exams, homework tasks, class_sessions,
--    class_session_exceptions, and sync_schedule toggle
-- 7. 5.2 pg_cron / pg_net 5-minute sync job (kick_off_calendar_sync + configure_calendar_sync_cron)

-- ===========================================================================
-- 1. 5.1 Fixed class schedule extensions (class_sessions, permanent code B…)
-- ===========================================================================
alter table public.class_sessions
  alter column course_id drop not null;

alter table public.class_sessions
  drop constraint if exists class_sessions_slot_key;

alter table public.class_sessions
  add column if not exists title       text,
  add column if not exists kind        text not null default 'lecture',
  add column if not exists valid_from  date,
  add column if not exists valid_until date,
  add column if not exists attend      boolean not null default true;

-- The same lesson may return in another validity period (a new timetable mid-term), but never twice in
-- one: the old slot guard, period-aware. Course-less blocks (course_id null) never collide. Still a
-- unique violation (23505), so the phone's "Bu ders bu gün ve saatte zaten ekli." keeps working.
create unique index class_sessions_slot_period_key
  on public.class_sessions (course_id, weekday, start_time, coalesce(valid_from, '-infinity'::date));

update public.class_sessions
   set kind = 'lab'
 where is_lab = true
   and kind = 'lecture';

alter table public.class_sessions
  drop constraint if exists class_sessions_kind_check,
  add constraint class_sessions_kind_check check (
    kind in ('lecture', 'recitation', 'lab', 'training', 'work', 'other')
  ),
  drop constraint if exists class_sessions_title_length,
  add constraint class_sessions_title_length check (
    title is null or char_length(btrim(title)) between 1 and 120
  ),
  drop constraint if exists class_sessions_course_or_title,
  add constraint class_sessions_course_or_title check (
    course_id is not null or (title is not null and char_length(btrim(title)) >= 1)
  ),
  drop constraint if exists class_sessions_valid_range,
  add constraint class_sessions_valid_range check (
    valid_from is null or valid_until is null or valid_until >= valid_from
  );

-- Composite unique key so class_session_exceptions can enforce (session_id, user_id) ownership FK.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.class_sessions'::regclass
       and conname = 'class_sessions_id_user_key'
  ) then
    alter table public.class_sessions
      add constraint class_sessions_id_user_key unique (id, user_id);
  end if;
end
$$;

comment on column public.class_sessions.title is
  'Label for course-less schedule blocks (training, work, other) or optional custom label on a class block.';
comment on column public.class_sessions.kind is
  'Block kind: lecture | recitation | lab | training | work | other.';
comment on column public.class_sessions.valid_from is
  'Optional first date (inclusive) the recurring block applies.';
comment on column public.class_sessions.valid_until is
  'Optional last date (inclusive) the recurring block applies.';
comment on column public.class_sessions.attend is
  'false: the student skips this session, so it does not consume daily capacity or mas_get_day free windows.';

-- Keep legacy is_lab column synchronized with kind for mobile and older callers.
create or replace function public.class_sessions_sync_kind_lab()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.title is not null then
    new.title := nullif(btrim(new.title), '');
  end if;
  if tg_op = 'INSERT' then
    if new.kind = 'lab' then
      new.is_lab := true;
    elsif new.is_lab = true and new.kind = 'lecture' then
      new.kind := 'lab';
    else
      new.is_lab := (new.kind = 'lab');
    end if;
  else
    if new.kind is distinct from old.kind then
      new.is_lab := (new.kind = 'lab');
    elsif new.is_lab is distinct from old.is_lab then
      if new.is_lab then
        new.kind := 'lab';
      elsif new.kind = 'lab' then
        new.kind := 'lecture';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists class_sessions_sync_kind_lab on public.class_sessions;
create trigger class_sessions_sync_kind_lab
  before insert or update on public.class_sessions
  for each row execute function public.class_sessions_sync_kind_lab();

-- Permanent-handle tombstone on delete (B<8hex>).
create or replace function public.class_sessions_record_tombstone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deleted_code_tombstones (user_id, kind, hex8, deleted_at)
  values (old.user_id, 'B', left(replace(old.id::text, '-', ''), 8), now())
  on conflict (user_id, kind, hex8) do update
    set deleted_at = excluded.deleted_at;
  return old;
exception when others then
  return old;
end;
$$;

drop trigger if exists class_sessions_record_tombstone on public.class_sessions;
create trigger class_sessions_record_tombstone
  after delete on public.class_sessions
  for each row execute function public.class_sessions_record_tombstone();

revoke all on function public.class_sessions_record_tombstone() from public, anon, authenticated;

-- ===========================================================================
-- 2. 5.1 Per-date schedule exceptions (class_session_exceptions)
-- ===========================================================================
create table public.class_session_exceptions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  session_id     uuid not null,
  exception_date date not null,
  cancelled      boolean not null default true,
  note           text,
  created_at     timestamptz not null default now(),

  constraint class_session_exceptions_unique unique (session_id, exception_date),
  constraint class_session_exceptions_note_length check (
    note is null or char_length(btrim(note)) <= 200
  ),
  constraint class_session_exceptions_session_fk foreign key (session_id, user_id)
    references public.class_sessions (id, user_id) on delete cascade
);

comment on table public.class_session_exceptions is
  'Single-date exceptions for recurring class_sessions blocks (e.g. cancelled holiday or exam week).';

create index class_session_exceptions_user_date_idx
  on public.class_session_exceptions (user_id, exception_date);

alter table public.class_session_exceptions enable row level security;
revoke all on table public.class_session_exceptions from anon, authenticated;
grant select, insert, update, delete on public.class_session_exceptions to authenticated;

create policy "class_session_exceptions_select_own" on public.class_session_exceptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "class_session_exceptions_insert_own" on public.class_session_exceptions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "class_session_exceptions_update_own" on public.class_session_exceptions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "class_session_exceptions_delete_own" on public.class_session_exceptions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ===========================================================================
-- 3. 5.1 Day window preference on profiles (default 08:00–22:00; overnight OK)
-- ===========================================================================
alter table public.profiles
  add column if not exists day_window_start text not null default '08:00',
  add column if not exists day_window_end   text not null default '22:00';

alter table public.profiles
  drop constraint if exists profiles_day_window_start_check,
  add constraint profiles_day_window_start_check check (
    day_window_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ),
  drop constraint if exists profiles_day_window_end_check,
  add constraint profiles_day_window_end_check check (
    day_window_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  );

comment on column public.profiles.day_window_start is
  'Start of the student''s active day window (HH:MM, default 08:00), used by mas_get_day freeWindows.';
comment on column public.profiles.day_window_end is
  'End of the student''s active day window (HH:MM, default 22:00; values <= day_window_start wrap past midnight, e.g. 02:30).';

-- Column-level grant only (preserves column-level profile guards).
grant update (day_window_start, day_window_end) on public.profiles to authenticated;

-- ===========================================================================
-- 4. 5.2 Google Calendar sync tables (separate "Tekrar" calendar, no tokens here)
-- ===========================================================================
create table public.google_calendar_links (
  user_id                uuid primary key references public.profiles (id) on delete cascade,
  calendar_id            text,
  calendar_name          text not null default 'Tekrar',
  sync_schedule          boolean not null default false,
  connected_at           timestamptz,
  dirty_at               timestamptz,
  last_sync_at           timestamptz,
  last_error             text,
  oauth_state_hash       text,
  oauth_state_expires_at timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint google_calendar_links_name_length check (
    char_length(btrim(calendar_name)) between 1 and 80
  ),
  constraint google_calendar_links_calendar_id_length check (
    calendar_id is null or char_length(btrim(calendar_id)) between 1 and 256
  ),
  constraint google_calendar_links_error_length check (
    last_error is null or char_length(last_error) <= 1000
  )
);

comment on table public.google_calendar_links is
  'Per-user Google Calendar sync state (separate "Tekrar" calendar, calendar.app.created scope). Refresh token stays in Vault.';

create index google_calendar_links_dirty_idx
  on public.google_calendar_links (dirty_at)
  where connected_at is not null and dirty_at is not null;

create trigger google_calendar_links_set_updated_at
  before update on public.google_calendar_links
  for each row execute function public.set_updated_at();

alter table public.google_calendar_links enable row level security;
revoke all on table public.google_calendar_links from anon, authenticated;
grant select, update (sync_schedule) on public.google_calendar_links to authenticated;

create policy "google_calendar_links_select_own" on public.google_calendar_links
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "google_calendar_links_update_own" on public.google_calendar_links
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table public.google_calendar_events (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  tekrar_key      text not null,
  google_event_id text not null,
  payload_hash    text not null,
  updated_at      timestamptz not null default now(),

  constraint google_calendar_events_user_key unique (user_id, tekrar_key),
  constraint google_calendar_events_key_length check (
    char_length(btrim(tekrar_key)) between 1 and 160
  ),
  constraint google_calendar_events_gid_length check (
    char_length(btrim(google_event_id)) between 1 and 256
  ),
  constraint google_calendar_events_hash_length check (
    char_length(btrim(payload_hash)) between 1 and 128
  )
);

comment on table public.google_calendar_events is
  'Mapping between Tekrar item keys (exam:<uuid>, task:<uuid>, class:<uuid>) and Google Calendar event ids + content hashes.';

create index google_calendar_events_user_idx
  on public.google_calendar_events (user_id);

create trigger google_calendar_events_set_updated_at
  before update on public.google_calendar_events
  for each row execute function public.set_updated_at();

alter table public.google_calendar_events enable row level security;
revoke all on table public.google_calendar_events from anon, authenticated;
grant select on public.google_calendar_events to authenticated;

create policy "google_calendar_events_select_own" on public.google_calendar_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- ===========================================================================
-- 5. 5.2 Google Calendar Vault RPCs (service_role only, zero MAS table access)
-- ===========================================================================
create or replace function public.gcal_secret_name(p_user_id uuid)
returns text
language sql
immutable
as $$
  select 'gcal_refresh_' || p_user_id::text;
$$;

revoke execute on function public.gcal_secret_name(uuid) from public, anon, authenticated;

-- Service role only: stores the separate calendar refresh token in Vault and marks connected.
create or replace function public.set_gcal_credentials(
  p_user_id       uuid,
  p_refresh_token text,
  p_calendar_id   text default null,
  p_calendar_name text default 'Tekrar'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := btrim(coalesce(p_refresh_token, ''));
  v_name  text := coalesce(nullif(btrim(coalesce(p_calendar_name, '')), ''), 'Tekrar');
begin
  if char_length(v_token) < 10 or char_length(v_token) > 2000 or v_token ~ '\s' then
    raise exception 'refresh token looks invalid' using errcode = '22023';
  end if;

  delete from vault.secrets where name = public.gcal_secret_name(p_user_id);
  perform vault.create_secret(
    v_token,
    public.gcal_secret_name(p_user_id),
    'per-user Google Calendar refresh token (calendar.app.created)'
  );

  insert into public.google_calendar_links (
    user_id, calendar_id, calendar_name, connected_at, dirty_at, last_error,
    oauth_state_hash, oauth_state_expires_at
  )
  values (
    p_user_id,
    nullif(btrim(coalesce(p_calendar_id, '')), ''),
    left(v_name, 80),
    now(),
    now(),
    null,
    null,
    null
  )
  on conflict (user_id) do update
     set calendar_id            = coalesce(excluded.calendar_id, public.google_calendar_links.calendar_id),
         calendar_name          = excluded.calendar_name,
         connected_at           = excluded.connected_at,
         dirty_at               = excluded.dirty_at,
         last_error             = null,
         oauth_state_hash       = null,
         oauth_state_expires_at = null;
end;
$$;

revoke execute on function public.set_gcal_credentials(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.set_gcal_credentials(uuid, text, text, text) to service_role;

-- Service role only: reads the shared Google OAuth client (stored under gmail_client_<uid>)
-- alongside this user's separate calendar refresh token (gcal_refresh_<uid>).
-- Never touches any mas_* table (glass wall).
create or replace function public.read_gcal_credentials(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client  jsonb;
  v_refresh text;
begin
  select decrypted_secret::jsonb into v_client
    from vault.decrypted_secrets
   where name = 'gmail_client_' || p_user_id::text;

  select decrypted_secret into v_refresh
    from vault.decrypted_secrets
   where name = public.gcal_secret_name(p_user_id);

  return jsonb_build_object(
    'client_id', v_client ->> 'client_id',
    'client_secret', v_client ->> 'client_secret',
    'refresh_token', v_refresh
  );
end;
$$;

revoke execute on function public.read_gcal_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_gcal_credentials(uuid) to service_role;

-- Service role only: clears the calendar refresh token and event mapping (never deletes shared OAuth client).
create or replace function public.clear_gcal_credentials(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = public.gcal_secret_name(p_user_id);
  delete from public.google_calendar_events where user_id = p_user_id;

  update public.google_calendar_links
     set calendar_id            = null,
         connected_at           = null,
         dirty_at               = null,
         last_error             = null,
         oauth_state_hash       = null,
         oauth_state_expires_at = null
   where user_id = p_user_id;
end;
$$;

revoke execute on function public.clear_gcal_credentials(uuid) from public, anon, authenticated;
grant execute on function public.clear_gcal_credentials(uuid) to service_role;

-- A deleted link or account leaves no Google Calendar Vault secret behind.
create or replace function public.gcal_forget_secrets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = public.gcal_secret_name(old.user_id);
  return old;
exception when others then
  return old;
end;
$$;

revoke execute on function public.gcal_forget_secrets() from public, anon, authenticated;

create trigger google_calendar_links_forget_secrets
  after delete on public.google_calendar_links
  for each row execute function public.gcal_forget_secrets();

-- ===========================================================================
-- 6. 5.2 Dirty-marking triggers so every write syncs within <= 5 minutes
-- ===========================================================================
create or replace function public.mark_gcal_dirty_for_user(p_user_id uuid, p_schedule_only boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    return;
  end if;
  update public.google_calendar_links
     set dirty_at = now()
   where user_id = p_user_id
     and connected_at is not null
     and (not p_schedule_only or sync_schedule = true);
exception when others then
  -- Never block a study write because of calendar dirty-marking.
  return;
end;
$$;

revoke all on function public.mark_gcal_dirty_for_user(uuid, boolean) from public, anon, authenticated;
grant execute on function public.mark_gcal_dirty_for_user(uuid, boolean) to service_role;

create or replace function public.gcal_dirty_on_exams()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.mark_gcal_dirty_for_user(coalesce(new.user_id, old.user_id), false);
  return null;
end;
$$;

revoke all on function public.gcal_dirty_on_exams() from public, anon, authenticated;

drop trigger if exists gcal_dirty_on_exams on public.exams;
create trigger gcal_dirty_on_exams
  after insert or update or delete on public.exams
  for each row execute function public.gcal_dirty_on_exams();

create or replace function public.gcal_dirty_on_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_hw boolean := tg_op <> 'DELETE' and new.source in ('homework', 'ai_attachment');
  v_old_hw boolean := tg_op <> 'INSERT' and old.source in ('homework', 'ai_attachment');
begin
  if v_new_hw or v_old_hw then
    perform public.mark_gcal_dirty_for_user(coalesce(new.user_id, old.user_id), false);
  end if;
  return null;
end;
$$;

revoke all on function public.gcal_dirty_on_tasks() from public, anon, authenticated;

drop trigger if exists gcal_dirty_on_tasks on public.tasks;
create trigger gcal_dirty_on_tasks
  after insert or update or delete on public.tasks
  for each row execute function public.gcal_dirty_on_tasks();

create or replace function public.gcal_dirty_on_schedule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.mark_gcal_dirty_for_user(coalesce(new.user_id, old.user_id), true);
  return null;
end;
$$;

revoke all on function public.gcal_dirty_on_schedule() from public, anon, authenticated;

drop trigger if exists gcal_dirty_on_class_sessions on public.class_sessions;
create trigger gcal_dirty_on_class_sessions
  after insert or update or delete on public.class_sessions
  for each row execute function public.gcal_dirty_on_schedule();

drop trigger if exists gcal_dirty_on_class_session_exceptions on public.class_session_exceptions;
create trigger gcal_dirty_on_class_session_exceptions
  after insert or update or delete on public.class_session_exceptions
  for each row execute function public.gcal_dirty_on_schedule();

create or replace function public.gcal_dirty_on_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.connected_at is not null and new.sync_schedule is distinct from old.sync_schedule then
    new.dirty_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists gcal_dirty_on_settings on public.google_calendar_links;
create trigger gcal_dirty_on_settings
  before update of sync_schedule on public.google_calendar_links
  for each row execute function public.gcal_dirty_on_settings();

-- ===========================================================================
-- 7. 5.2 pg_cron / pg_net 5-minute sync trigger
-- ===========================================================================
create or replace function public.kick_off_calendar_sync()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url   text;
  v_key   text;
  v_row   record;
  v_count integer := 0;
  v_use_net boolean := to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'gcal_sync_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'gcal_sync_key';
  if v_url is null or v_key is null then
    return 0;
  end if;

  for v_row in
    select user_id
      from public.google_calendar_links
     where connected_at is not null
       and dirty_at is not null
       and (last_sync_at is null or dirty_at > last_sync_at)
     order by dirty_at asc
     limit 50
  loop
    if v_use_net then
      perform net.http_post(
        url     := v_url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
        body    := jsonb_build_object('action', 'cron', 'userId', v_row.user_id),
        timeout_milliseconds := 30000
      );
    else
      perform extensions.net_http_post(
        url     := v_url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
        body    := jsonb_build_object('action', 'cron', 'userId', v_row.user_id),
        timeout_milliseconds := 30000
      );
    end if;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.kick_off_calendar_sync() from public, anon, authenticated;
grant execute on function public.kick_off_calendar_sync() to service_role;

create or replace function public.configure_calendar_sync_cron(p_function_url text, p_service_key text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule text := '*/5 * * * *';
begin
  if p_function_url is null or btrim(p_function_url) = '' or p_service_key is null or btrim(p_service_key) = '' then
    raise exception 'function url and service key are required' using errcode = '22023';
  end if;

  delete from vault.secrets where name in ('gcal_sync_url', 'gcal_sync_key');
  perform vault.create_secret(btrim(p_function_url), 'gcal_sync_url', 'google-calendar-sync endpoint');
  perform vault.create_secret(btrim(p_service_key), 'gcal_sync_key', 'service role key for google-calendar-sync cron');

  perform cron.unschedule('google-calendar-sync')
    where exists (select 1 from cron.job where jobname = 'google-calendar-sync');
  perform cron.schedule('google-calendar-sync', v_schedule, 'select public.kick_off_calendar_sync()');

  return format('google-calendar-sync scheduled at %s', v_schedule);
end;
$$;

revoke execute on function public.configure_calendar_sync_cron(text, text) from public, anon, authenticated;
grant execute on function public.configure_calendar_sync_cron(text, text) to service_role;

-- Register the 5-minute cron schedule immediately if pg_cron is available (kick_off_calendar_sync
-- safely returns 0 until configure_calendar_sync_cron stores the environment URL and service key).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule('google-calendar-sync')
      where exists (select 1 from cron.job where jobname = 'google-calendar-sync');
    perform cron.schedule('google-calendar-sync', '*/5 * * * *', 'select public.kick_off_calendar_sync()');
  end if;
exception
  when others then
    raise notice 'google-calendar-sync cron kaydedilemedi: %', sqlerrm;
end
$$;
