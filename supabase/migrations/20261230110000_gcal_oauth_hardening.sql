-- =============================================================================
-- Google Calendar's connection, held to the same rules as Gmail's (R-13), and
-- what the review of 2026-12-28 found on the way:
--
--   · the consent uses PKCE; its verifier waits here between "connect" and
--     "exchange" and is spent with the state, in one statement;
--   · a student reads the status of their own link, not its OAuth state;
--   · the client is shared with the Gmail radar, and Google takes back a
--     project's whole permission at once: the function has to know whether
--     Gmail lives on it before it gives the calendar's back;
--   · a permission Google ended (seven days in "Testing", or taken back) ends
--     the link instead of failing every five minutes for ever;
--   · the calendar's id outlives the connection, so connecting again writes
--     into the same "Tekrar" calendar instead of making a second one;
--   · one sync at a time: the five-minute job and a write's own sync used to be
--     able to create the same event twice.
-- =============================================================================

alter table public.google_calendar_links
  add column oauth_code_verifier text
    check (oauth_code_verifier is null or oauth_code_verifier ~ '^[A-Za-z0-9_-]{43,128}$'),
  add column syncing_until timestamptz;

comment on column public.google_calendar_links.syncing_until is
  'A sync holds the link until then; released when it ends. Past = free (a sync that died does not block the next).';

revoke select on public.google_calendar_links from authenticated;
grant select (user_id, calendar_id, calendar_name, sync_schedule, connected_at, dirty_at,
              last_sync_at, last_error, created_at, updated_at)
  on public.google_calendar_links to authenticated;

-- A new calendar (another Google account, or the old one deleted there) starts
-- with no events of ours: what was known about the old one's is dropped.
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
  v_token    text := btrim(coalesce(p_refresh_token, ''));
  v_name     text := coalesce(nullif(btrim(coalesce(p_calendar_name, '')), ''), 'Tekrar');
  v_calendar text := nullif(btrim(coalesce(p_calendar_id, '')), '');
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

  if v_calendar is not null then
    delete from public.google_calendar_events e
     using public.google_calendar_links l
     where e.user_id = p_user_id
       and l.user_id = p_user_id
       and l.calendar_id is distinct from v_calendar;
  end if;

  insert into public.google_calendar_links (
    user_id, calendar_id, calendar_name, connected_at, dirty_at, last_error
  )
  values (p_user_id, v_calendar, left(v_name, 80), now(), now(), null)
  on conflict (user_id) do update
     set calendar_id            = coalesce(excluded.calendar_id, public.google_calendar_links.calendar_id),
         calendar_name          = excluded.calendar_name,
         connected_at           = excluded.connected_at,
         dirty_at               = excluded.dirty_at,
         last_error             = null,
         oauth_state_hash       = null,
         oauth_state_expires_at = null,
         oauth_code_verifier    = null;
end;
$$;

revoke execute on function public.set_gcal_credentials(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.set_gcal_credentials(uuid, text, text, text) to service_role;

-- `gmail_connected`: whether the same client's permission also carries the Gmail
-- radar. Read from the Vault, where both tokens are; no mas_* table (glass wall).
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
    'refresh_token', v_refresh,
    'gmail_connected', exists (
      select 1 from vault.secrets where name = 'gmail_refresh_' || p_user_id::text
    )
  );
end;
$$;

revoke execute on function public.read_gcal_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_gcal_credentials(uuid) to service_role;

-- Disconnected by the student: the token and the event list go, the calendar's id
-- stays (the calendar itself stays at Google too).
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
     set connected_at           = null,
         dirty_at               = null,
         last_error             = null,
         syncing_until          = null,
         oauth_state_hash       = null,
         oauth_state_expires_at = null,
         oauth_code_verifier    = null
   where user_id = p_user_id;
end;
$$;

revoke execute on function public.clear_gcal_credentials(uuid) from public, anon, authenticated;
grant execute on function public.clear_gcal_credentials(uuid) to service_role;

-- Ended by Google: the dead token goes, the reason stays on the card, and the
-- event list stays for the day the student connects again. Only the token that
-- was refused: one the student connected meanwhile is left alone.
create or replace function public.lose_gcal_connection(p_user_id uuid, p_refresh_token text, p_error text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current text;
begin
  perform 1 from public.google_calendar_links where user_id = p_user_id for update;

  select decrypted_secret into v_current
    from vault.decrypted_secrets
   where name = public.gcal_secret_name(p_user_id);
  if v_current is distinct from p_refresh_token then
    return false;
  end if;

  delete from vault.secrets where name = public.gcal_secret_name(p_user_id);
  update public.google_calendar_links
     set connected_at = null,
         dirty_at     = null,
         last_error   = left(p_error, 1000)
   where user_id = p_user_id;
  return true;
end;
$$;

revoke execute on function public.lose_gcal_connection(uuid, text, text) from public, anon, authenticated;
grant execute on function public.lose_gcal_connection(uuid, text, text) to service_role;
