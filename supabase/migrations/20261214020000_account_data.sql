-- =============================================================================
-- A student's own data: take all of it with you, or close the account.
--
-- Opening Tekrar to other students means each of them must be able to see
-- what is kept about them and to have it erased (KVKK md. 11). Two pieces:
--
--   1. export_my_data(p_table): the student's rows, table by table, read as
--      the student (RLS decides what is theirs). Table by table, because one
--      call for everything would run past the API's statement timeout for a
--      student with a full term of notes.
--   2. Closing the account: the delete-account Edge Function empties the
--      student's storage folders (account_storage_objects tells it which
--      files), then deletes the auth user. Every table hangs off profiles
--      with on delete cascade, and the trigger below takes the Vault secrets
--      keyed by the student's id (their AI key, school, Gmail and Google
--      Calendar tokens) along with the profile — whoever deletes the user,
--      the function or the dashboard.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Export
-- -----------------------------------------------------------------------------

/**
 * Without a table: the names of the tables the student can export, sorted.
 * With one: that table's rows the student can read, as a JSON array. Search
 * indexes and raw binary columns are left out; they are derived data.
 */
create or replace function public.export_my_data(p_table text default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_oid  oid;
  v_cols text;
  v_rows jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  if p_table is null then
    return coalesce((
      select jsonb_agg(c.relname order by c.relname)
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not c.relispartition
        and c.relrowsecurity
        and pg_catalog.has_table_privilege(c.oid, 'SELECT')
    ), '[]'::jsonb);
  end if;

  select c.oid into v_oid
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = p_table
    and c.relkind in ('r', 'p')
    and not c.relispartition
    and c.relrowsecurity
    and pg_catalog.has_table_privilege(c.oid, 'SELECT');
  if v_oid is null then
    raise exception 'unknown table' using errcode = '22023';
  end if;

  select string_agg(pg_catalog.format('%I', a.attname), ', ' order by a.attnum) into v_cols
  from pg_catalog.pg_attribute a
  where a.attrelid = v_oid
    and a.attnum > 0
    and not a.attisdropped
    and pg_catalog.has_column_privilege(v_oid, a.attnum, 'SELECT')
    and pg_catalog.format_type(a.atttypid, a.atttypmod) not in ('tsvector', 'bytea')
    and pg_catalog.format_type(a.atttypid, a.atttypmod) not like 'vector%'
    and pg_catalog.format_type(a.atttypid, a.atttypmod) not like '%.vector%';
  if v_cols is null then
    return '[]'::jsonb;
  end if;

  execute pg_catalog.format(
    'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select %s from public.%I) x',
    v_cols, p_table
  ) into v_rows;
  return v_rows;
end;
$$;

revoke execute on function public.export_my_data(text) from public, anon;
grant execute on function public.export_my_data(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Closing the account
-- -----------------------------------------------------------------------------

/** Server only: every stored file in the student's folders, bucket by bucket. */
create or replace function public.account_storage_objects(p_user_id uuid)
returns table (bucket text, path text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id::text, o.name::text
  from storage.objects o
  where (storage.foldername(o.name))[1] = p_user_id::text
  order by o.bucket_id, o.name;
$$;

revoke execute on function public.account_storage_objects(uuid) from public, anon, authenticated;
grant execute on function public.account_storage_objects(uuid) to service_role;

/** The Vault secrets named after the student go with their profile. */
create or replace function public.profiles_forget_secrets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets
  where name in (
    public.llm_key_secret_name(old.id),
    public.lms_secret_name(old.id),
    public.gcal_secret_name(old.id),
    public.gmail_secret_name('client', old.id),
    public.gmail_secret_name('refresh', old.id)
  );
  return old;
end;
$$;

revoke execute on function public.profiles_forget_secrets() from public, anon, authenticated;

drop trigger if exists profiles_forget_secrets on public.profiles;
create trigger profiles_forget_secrets
  after delete on public.profiles
  for each row execute function public.profiles_forget_secrets();
