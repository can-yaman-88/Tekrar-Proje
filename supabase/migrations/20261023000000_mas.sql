-- =============================================================================
-- MAS (Merkezi Asistan Sistemi): side projects, everyday jobs and a read-only
-- Gmail radar, on their own page next to the study planner.
--
-- The two sides see each other through glass:
--   · the study side (weekly plan, check-in, assistant) reads mas_tasks only to
--     know how much of a day a side project already holds, and never writes a
--     MAS row;
--   · the MAS side (mas-manage, mas-gmail-radar) reads tasks / exams only to
--     show the day's study load and what is coming, and never writes one.
-- Nothing here touches an academic table, and no academic RPC touches these.
--
-- A MAS task that `consumes_capacity` (deep work on a project) comes off the
-- day's study budget; a routine one (answer a mail, buy groceries) does not
-- touch it at all. Finished deep work also counts as productive time in the
-- learned capacity, so a week spent on a project does not read as a lazy one.
--
-- Gmail is read with the `gmail.readonly` scope only. The OAuth client and the
-- student's refresh token live in Vault, one way in: the app can store them,
-- only the server can read them back (as with set_llm_api_key).
-- =============================================================================

-- ----------------------------------------------------------------------------
-- Projects
-- ----------------------------------------------------------------------------
create table public.mas_projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  status      text not null default 'active' check (status in ('active', 'paused', 'completed')),
  color       text check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint mas_projects_id_user_key unique (id, user_id)
);

comment on table public.mas_projects is
  'MAS side projects (P1, P2… to a model). Never written by a study-side function.';

create index mas_projects_user_idx on public.mas_projects (user_id, status, created_at);

create trigger mas_projects_set_updated_at
  before update on public.mas_projects
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Gmail radar (created before mas_tasks: a task remembers the alert it came from)
-- ----------------------------------------------------------------------------
create table public.mas_inbox_radar (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  gmail_thread_id    text not null check (char_length(gmail_thread_id) between 1 and 64),
  gmail_message_id   text not null check (char_length(gmail_message_id) between 1 and 64),
  sender             text not null check (char_length(sender) <= 320),
  subject            text not null check (char_length(subject) <= 500),
  snippet            text not null check (char_length(snippet) <= 500),
  received_at        timestamptz not null,
  category           text not null check (category in ('needs_reply', 'important_unread')),
  /** One sentence: why it matters, or what reply it waits for. */
  ai_summary         text not null check (char_length(ai_summary) between 1 and 300),
  triage_status      text not null default 'pending' check (triage_status in ('pending', 'converted', 'dismissed')),
  converted_task_id  uuid,
  triaged_at         timestamptz,
  created_at         timestamptz not null default now(),

  constraint mas_inbox_radar_id_user_key unique (id, user_id),
  -- The same thread never comes back as a second alert.
  constraint mas_inbox_radar_thread_key unique (user_id, gmail_thread_id),
  constraint mas_inbox_radar_converted_has_status
    check (converted_task_id is null or triage_status = 'converted')
);

comment on table public.mas_inbox_radar is
  'Read-only Gmail alerts (E1, E2… to a model). Written by mas-gmail-radar; triaged through convert_radar_to_mas_task / dismiss_radar_alert.';

create index mas_inbox_radar_pending_idx on public.mas_inbox_radar (user_id, triage_status, received_at desc);

-- ----------------------------------------------------------------------------
-- Tasks
-- ----------------------------------------------------------------------------
create table public.mas_tasks (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  /** Empty: an everyday personal job. */
  project_id         uuid,
  title              text not null check (char_length(btrim(title)) between 1 and 200),
  note               text check (note is null or char_length(note) <= 2000),
  scheduled_date     date,
  due_date           date,
  estimated_minutes  integer not null default 15 check (estimated_minutes between 5 and 480),
  /**
   * Whether the task comes off the day's deep-focus (study) budget. Left out
   * on insert, it follows the project: project work yes, an everyday job no.
   */
  consumes_capacity  boolean not null,
  status             text not null default 'todo' check (status in ('todo', 'done', 'skipped')),
  completed_at       timestamptz,
  source_kind        text not null default 'manual' check (source_kind in ('manual', 'gmail')),
  source_radar_id    uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint mas_tasks_id_user_key unique (id, user_id),
  constraint mas_tasks_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (project_id),
  constraint mas_tasks_source_radar_fk
    foreign key (source_radar_id, user_id) references public.mas_inbox_radar (id, user_id)
    on delete set null (source_radar_id),
  constraint mas_tasks_completed_at_iff_done
    check ((status = 'done') = (completed_at is not null))
);

comment on table public.mas_tasks is
  'MAS tasks (G1, G2… to a model). The study side reads consumes_capacity minutes off a day; it never writes here.';
comment on column public.mas_tasks.consumes_capacity is
  'True: deep work that comes off the day''s study budget (and counts as productive time). False: a routine job that never touches it.';

create index mas_tasks_day_idx on public.mas_tasks (user_id, scheduled_date) where scheduled_date is not null;
create index mas_tasks_done_idx on public.mas_tasks (user_id, completed_at) where status = 'done';
create index mas_tasks_project_idx on public.mas_tasks (project_id) where project_id is not null;
create index mas_tasks_radar_idx on public.mas_tasks (source_radar_id) where source_radar_id is not null;

create trigger mas_tasks_set_updated_at
  before update on public.mas_tasks
  for each row execute function public.set_updated_at();

/**
 * consumes_capacity left out: project work takes from the study budget, an
 * everyday job does not. A task marked done gets its time (the app may send
 * its own, from an offline tick); one taken back loses it.
 */
create or replace function public.mas_tasks_fill_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.consumes_capacity is null then
    new.consumes_capacity := new.project_id is not null;
  end if;
  if new.status = 'done' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;

create trigger mas_tasks_fill_defaults
  before insert or update on public.mas_tasks
  for each row execute function public.mas_tasks_fill_defaults();

alter table public.mas_inbox_radar
  add constraint mas_inbox_radar_converted_task_fk
    foreign key (converted_task_id, user_id) references public.mas_tasks (id, user_id)
    on delete set null (converted_task_id);

create index mas_inbox_radar_task_idx on public.mas_inbox_radar (converted_task_id) where converted_task_id is not null;

-- ----------------------------------------------------------------------------
-- The Gmail connection: what is safe to show back, never a secret.
-- ----------------------------------------------------------------------------
create table public.mas_gmail_links (
  user_id                 uuid primary key references public.profiles (id) on delete cascade,
  /** The address the token reads; shown as "bağlı: …". */
  email                   text check (email is null or char_length(email) <= 320),
  /** The start of the OAuth client id, so the student can recognise it. Never the secret. */
  client_hint             text check (client_hint is null or char_length(client_hint) <= 24),
  client_set_at           timestamptz,
  connected_at            timestamptz,
  last_scan_at            timestamptz,
  last_scan_found         integer check (last_scan_found is null or last_scan_found >= 0),
  last_scan_error         text check (last_scan_error is null or char_length(last_scan_error) <= 300),
  /** sha256 of the state of the consent screen in flight, and when it stops counting. */
  oauth_state_hash        text check (oauth_state_hash is null or oauth_state_hash ~ '^[0-9a-f]{64}$'),
  oauth_state_expires_at  timestamptz,
  updated_at              timestamptz not null default now()
);

comment on table public.mas_gmail_links is
  'Per-student Gmail radar status. The OAuth client and refresh token themselves are in Vault.';

create trigger mas_gmail_links_set_updated_at
  before update on public.mas_gmail_links
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Row level security
-- ----------------------------------------------------------------------------
alter table public.mas_projects enable row level security;
revoke all on table public.mas_projects, public.mas_tasks, public.mas_inbox_radar, public.mas_gmail_links from anon;
alter table public.mas_tasks enable row level security;
alter table public.mas_inbox_radar enable row level security;
alter table public.mas_gmail_links enable row level security;

create policy "mas_projects_select_own" on public.mas_projects
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_projects_insert_own" on public.mas_projects
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_projects_update_own" on public.mas_projects
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_projects_delete_own" on public.mas_projects
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mas_tasks_select_own" on public.mas_tasks
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_tasks_insert_own" on public.mas_tasks
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_tasks_update_own" on public.mas_tasks
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_tasks_delete_own" on public.mas_tasks
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Alerts are read by the student and written by the radar function (service
-- role); a triage goes through the two RPCs below.
create policy "mas_inbox_radar_select_own" on public.mas_inbox_radar
  for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.mas_inbox_radar from authenticated;

create policy "mas_gmail_links_select_own" on public.mas_gmail_links
  for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.mas_gmail_links from authenticated;

-- ----------------------------------------------------------------------------
-- Göreve dönüştür: an alert becomes a routine MAS task.
--
-- The app chooses the task id, so a write replayed after a lost answer lands
-- once. Converting twice returns the first task; a dismissed alert can still
-- be converted (the student changed their mind).
-- ----------------------------------------------------------------------------
create or replace function public.convert_radar_to_mas_task(
  p_radar_id        uuid,
  p_task_id         uuid default null,
  p_scheduled_date  date default null,
  p_title           text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_alert  public.mas_inbox_radar%rowtype;
  v_title  text;
  v_task   uuid := coalesce(p_task_id, gen_random_uuid());
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_alert
    from public.mas_inbox_radar
   where id = p_radar_id and user_id = v_user
   for update;
  if not found then
    raise exception 'radar alert not found' using errcode = 'P0002';
  end if;

  if v_alert.triage_status = 'converted' and v_alert.converted_task_id is not null then
    return v_alert.converted_task_id;
  end if;

  v_title := btrim(coalesce(nullif(btrim(p_title), ''),
    case when v_alert.category = 'needs_reply' then 'Yanıtla: ' else 'Oku: ' end
      || coalesce(nullif(btrim(v_alert.subject), ''), v_alert.sender)));
  v_title := left(v_title, 200);

  insert into public.mas_tasks (
    id, user_id, project_id, title, note, scheduled_date, estimated_minutes,
    consumes_capacity, source_kind, source_radar_id
  ) values (
    v_task, v_user, null, v_title, left(v_alert.ai_summary, 2000), p_scheduled_date, 15,
    false, 'gmail', v_alert.id
  )
  on conflict (id) do nothing;

  -- An id that already belongs to someone else's row is not this task.
  if not exists (select 1 from public.mas_tasks where id = v_task and user_id = v_user) then
    raise exception 'task id already taken' using errcode = '23505';
  end if;

  update public.mas_inbox_radar
     set triage_status = 'converted', converted_task_id = v_task, triaged_at = now()
   where id = v_alert.id;

  return v_task;
end;
$$;

revoke execute on function public.convert_radar_to_mas_task(uuid, uuid, date, text) from public, anon;
grant execute on function public.convert_radar_to_mas_task(uuid, uuid, date, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Yoksay: the alert leaves the list for good; p_undo puts it back.
-- ----------------------------------------------------------------------------
create or replace function public.dismiss_radar_alert(p_radar_id uuid, p_undo boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_status  text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select triage_status into v_status
    from public.mas_inbox_radar
   where id = p_radar_id and user_id = v_user
   for update;
  if not found then
    raise exception 'radar alert not found' using errcode = 'P0002';
  end if;

  if p_undo then
    if v_status = 'dismissed' then
      update public.mas_inbox_radar set triage_status = 'pending', triaged_at = null where id = p_radar_id;
      return 'pending';
    end if;
    return v_status;
  end if;

  if v_status = 'pending' then
    update public.mas_inbox_radar set triage_status = 'dismissed', triaged_at = now() where id = p_radar_id;
    return 'dismissed';
  end if;
  return v_status;
end;
$$;

revoke execute on function public.dismiss_radar_alert(uuid, boolean) from public, anon;
grant execute on function public.dismiss_radar_alert(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- Gmail credentials in Vault.
--
--   gmail_client_<user>   {"client_id": …, "client_secret": …}  — the student's OAuth client
--   gmail_refresh_<user>  the refresh token from the consent screen
--
-- The client goes in from the app; the refresh token only from the server,
-- after it traded the consent screen's code for it. Neither comes back out
-- except to the service role.
-- ----------------------------------------------------------------------------
create or replace function public.gmail_secret_name(p_kind text, p_user_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$ select 'gmail_' || p_kind || '_' || p_user_id::text $$;

create or replace function public.set_gmail_client(p_client_id text, p_client_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_id      text := btrim(coalesce(p_client_id, ''));
  v_secret  text := btrim(coalesce(p_client_secret, ''));
  v_hint    text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_id !~ '^[0-9A-Za-z._-]{6,200}\.apps\.googleusercontent\.com$' then
    raise exception 'client id looks invalid' using errcode = '22023';
  end if;
  if char_length(v_secret) < 10 or char_length(v_secret) > 200 or v_secret ~ '\s' then
    raise exception 'client secret looks invalid' using errcode = '22023';
  end if;

  v_hint := left(v_id, 12);

  delete from vault.secrets where name = public.gmail_secret_name('client', v_user);
  perform vault.create_secret(
    jsonb_build_object('client_id', v_id, 'client_secret', v_secret)::text,
    public.gmail_secret_name('client', v_user),
    'per-user Gmail OAuth client (gmail.readonly)'
  );
  -- A token was issued to the old client; it does not work with the new one.
  delete from vault.secrets where name = public.gmail_secret_name('refresh', v_user);

  insert into public.mas_gmail_links (user_id, client_hint, client_set_at, email, connected_at)
  values (v_user, v_hint, now(), null, null)
  on conflict (user_id) do update
     set client_hint = excluded.client_hint,
         client_set_at = excluded.client_set_at,
         email = null,
         connected_at = null,
         oauth_state_hash = null,
         oauth_state_expires_at = null;

  return jsonb_build_object('hint', v_hint, 'set_at', now());
end;
$$;

revoke execute on function public.set_gmail_client(text, text) from public, anon;
grant execute on function public.set_gmail_client(text, text) to authenticated;

/** Server only: the refresh token the consent screen's code was traded for. */
create or replace function public.set_gmail_credentials(p_user_id uuid, p_refresh_token text, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := btrim(coalesce(p_refresh_token, ''));
begin
  if char_length(v_token) < 10 or char_length(v_token) > 2000 or v_token ~ '\s' then
    raise exception 'refresh token looks invalid' using errcode = '22023';
  end if;

  delete from vault.secrets where name = public.gmail_secret_name('refresh', p_user_id);
  perform vault.create_secret(v_token, public.gmail_secret_name('refresh', p_user_id), 'per-user Gmail refresh token (gmail.readonly)');

  insert into public.mas_gmail_links (user_id, email, connected_at)
  values (p_user_id, left(nullif(btrim(coalesce(p_email, '')), ''), 320), now())
  on conflict (user_id) do update
     set email = excluded.email,
         connected_at = excluded.connected_at,
         last_scan_error = null,
         oauth_state_hash = null,
         oauth_state_expires_at = null;
end;
$$;

revoke execute on function public.set_gmail_credentials(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_gmail_credentials(uuid, text, text) to service_role;

/** Server only: the client and the token, or nulls where there are none. */
create or replace function public.read_gmail_credentials(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client   jsonb;
  v_refresh  text;
begin
  select decrypted_secret::jsonb into v_client
    from vault.decrypted_secrets where name = public.gmail_secret_name('client', p_user_id);
  select decrypted_secret into v_refresh
    from vault.decrypted_secrets where name = public.gmail_secret_name('refresh', p_user_id);
  return jsonb_build_object(
    'client_id', v_client ->> 'client_id',
    'client_secret', v_client ->> 'client_secret',
    'refresh_token', v_refresh
  );
end;
$$;

revoke execute on function public.read_gmail_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_gmail_credentials(uuid) to service_role;

/** "Bağlantıyı kes": the token goes; p_forget_client takes the OAuth client with it. Alerts stay. */
create or replace function public.clear_gmail_credentials(p_forget_client boolean default false)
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

  delete from vault.secrets where name = public.gmail_secret_name('refresh', v_user);
  if p_forget_client then
    delete from vault.secrets where name = public.gmail_secret_name('client', v_user);
  end if;

  update public.mas_gmail_links
     set email = null,
         connected_at = null,
         oauth_state_hash = null,
         oauth_state_expires_at = null,
         client_hint = case when p_forget_client then null else client_hint end,
         client_set_at = case when p_forget_client then null else client_set_at end
   where user_id = v_user;
end;
$$;

revoke execute on function public.clear_gmail_credentials(boolean) from public, anon;
grant execute on function public.clear_gmail_credentials(boolean) to authenticated;

-- A deleted account leaves no Gmail secret behind.
create or replace function public.mas_forget_gmail_secrets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets
   where name in (public.gmail_secret_name('client', old.user_id), public.gmail_secret_name('refresh', old.user_id));
  return old;
end;
$$;

revoke execute on function public.mas_forget_gmail_secrets() from public, anon, authenticated;

create trigger mas_gmail_links_forget_secrets
  after delete on public.mas_gmail_links
  for each row execute function public.mas_forget_gmail_secrets();
