-- =============================================================================
-- Okul radarı through the calendar link: Moodle's own "Takvimi dışa aktar"
-- subscription address (calendar/export_execute.php?userid=…&authtoken=…),
-- the one Moodle hands out for Google or Outlook calendars. For schools that
-- refuse the mobile app's key from outside servers (Özyeğin answers its web
-- service with "LMS hesap anahtarlarının üçüncü taraf sunucular üzerinden
-- kullanılmasına izin verilmemektedir").
--
--   lms_links.source      'app' (the Moodle app's key) | 'calendar' (the
--                         calendar link): what the radar reads with.
--   Vault lms_token_<user> {"site_url", "calendar_url"} for a calendar link —
--                         the same secret, so "Bağlantıyı kes" and a deleted
--                         account clear it as before. In from the server only
--                         (set_lms_calendar), after it read the calendar once.
--   courses.lms_course_id for a calendar link: a number lms-sync makes from the
--                         course's short name (a calendar names courses by
--                         nothing else). The two ways number courses
--                         differently, so switching between them unmatches
--                         every course.
-- =============================================================================

alter table public.lms_links
  add column source text not null default 'app' check (source in ('app', 'calendar'));

comment on column public.lms_links.source is
  'app = the Moodle app''s key (web service) | calendar = Moodle''s calendar export link. Set by set_lms_credentials / set_lms_calendar.';
comment on column public.lms_links.token_hint is
  'The last characters of the key or of the calendar link''s authtoken, so the student can recognise it. Never the secret.';

/**
 * Server only: the calendar export link lms-sync was given and has read once.
 * Only the site's own export address is kept, so the radar never fetches
 * anything else with it.
 */
create or replace function public.set_lms_calendar(
  p_user_id      uuid,
  p_site_url     text,
  p_calendar_url text,
  p_lms_user_id  bigint default null,
  p_site_name    text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site  text := btrim(coalesce(p_site_url, ''));
  v_url   text := btrim(coalesce(p_calendar_url, ''));
  v_token text;
  v_prev  text;
begin
  if v_site !~* '^https?://[^[:space:]/?#]+(/[^[:space:]?#]*)?$' or char_length(v_site) > 300 then
    raise exception 'site url looks invalid' using errcode = '22023';
  end if;
  if char_length(v_url) > 2048
     or not starts_with(v_url, v_site || '/calendar/export_execute.php?')
     or v_url ~ '[[:space:]#]' then
    raise exception 'calendar url looks invalid' using errcode = '22023';
  end if;
  v_token := substring(v_url from '[?&]authtoken=([0-9A-Za-z]{16,128})(&|$)');
  if v_token is null then
    raise exception 'calendar url has no authtoken' using errcode = '22023';
  end if;
  if p_lms_user_id is not null and p_lms_user_id <= 0 then
    raise exception 'lms user id looks invalid' using errcode = '22023';
  end if;

  -- Courses matched through the key carry Moodle's ids; the calendar's are not those.
  select l.source into v_prev from public.lms_links l where l.user_id = p_user_id;
  if v_prev is distinct from 'calendar' then
    update public.courses set lms_course_id = null where user_id = p_user_id and lms_course_id is not null;
  end if;

  delete from vault.secrets where name = public.lms_secret_name(p_user_id);
  perform vault.create_secret(
    jsonb_build_object('site_url', v_site, 'calendar_url', v_url)::text,
    public.lms_secret_name(p_user_id),
    'per-user Moodle calendar export link (Okul radarı)'
  );

  insert into public.lms_links (user_id, site_url, site_name, source, login_type, lms_user_id, token_hint, connected_at, last_sync_error)
  values (
    p_user_id,
    v_site,
    left(nullif(btrim(coalesce(p_site_name, '')), ''), 200),
    'calendar',
    null,
    p_lms_user_id,
    right(v_token, 4),
    now(),
    null
  )
  on conflict (user_id) do update
     set site_url = excluded.site_url,
         site_name = coalesce(excluded.site_name, public.lms_links.site_name),
         source = 'calendar',
         lms_user_id = excluded.lms_user_id,
         lms_fullname = case when public.lms_links.site_url = excluded.site_url then public.lms_links.lms_fullname end,
         token_hint = excluded.token_hint,
         connected_at = excluded.connected_at,
         last_sync_error = null,
         -- The calendar's own course list of this site stays; any other goes.
         courses = case
                     when public.lms_links.site_url = excluded.site_url and public.lms_links.source = 'calendar'
                       then public.lms_links.courses
                     else '[]'::jsonb
                   end;
end;
$$;

revoke execute on function public.set_lms_calendar(uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.set_lms_calendar(uuid, text, text, bigint, text) to service_role;

/**
 * As 20261030000000_lms_radar left it, now marking the connection as the
 * app's key — and, coming from a calendar link, unmatching its courses.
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
  v_prev    text;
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

  select l.source into v_prev from public.lms_links l where l.user_id = p_user_id;
  if v_prev = 'calendar' then
    update public.courses set lms_course_id = null where user_id = p_user_id and lms_course_id is not null;
  end if;

  delete from vault.secrets where name = public.lms_secret_name(p_user_id);
  perform vault.create_secret(
    jsonb_build_object('site_url', v_site, 'token', v_token, 'private_token', v_private)::text,
    public.lms_secret_name(p_user_id),
    'per-user Moodle mobile web service key (Okul radarı)'
  );

  insert into public.lms_links (user_id, site_url, site_name, source, login_type, lms_user_id, lms_fullname, token_hint, connected_at, last_sync_error)
  values (
    p_user_id,
    v_site,
    left(nullif(btrim(coalesce(p_site_name, '')), ''), 200),
    'app',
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
         source = 'app',
         login_type = coalesce(excluded.login_type, public.lms_links.login_type),
         lms_user_id = excluded.lms_user_id,
         lms_fullname = excluded.lms_fullname,
         token_hint = excluded.token_hint,
         connected_at = excluded.connected_at,
         last_sync_error = null,
         -- Another site's courses, or the calendar's, are not this key's.
         courses = case
                     when public.lms_links.site_url = excluded.site_url and public.lms_links.source = 'app'
                       then public.lms_links.courses
                     else '[]'::jsonb
                   end;
end;
$$;

revoke execute on function public.set_lms_credentials(uuid, text, text, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.set_lms_credentials(uuid, text, text, text, text, text, bigint, text) to service_role;

/** Server only: the site and its key or calendar link, or nulls. */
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
    'private_token', v_secret ->> 'private_token',
    'calendar_url', v_secret ->> 'calendar_url'
  );
end;
$$;

revoke execute on function public.read_lms_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_lms_credentials(uuid) to service_role;
