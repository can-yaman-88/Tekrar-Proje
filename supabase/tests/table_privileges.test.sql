-- Security report R-17: no TRUNCATE/TRIGGER/REFERENCES for app roles, and
-- a new table gives anon nothing by default.
-- Run with: npx supabase test db
begin;
select plan(5);

create extension if not exists pgtap with schema extensions;

select ok(
  not exists (
    select 1
      from pg_tables t, unnest(array['anon', 'authenticated']) r(role), unnest(array['TRUNCATE', 'TRIGGER', 'REFERENCES']) p(priv)
     where t.schemaname = 'public' and has_table_privilege(r.role, format('public.%I', t.tablename), p.priv)),
  'no public table grants TRUNCATE, TRIGGER or REFERENCES to anon or authenticated');
select ok(has_table_privilege('authenticated', 'public.tasks', 'SELECT'), 'ordinary rights are untouched');

create table public.r17_probe (id integer);
select ok(not has_table_privilege('anon', 'public.r17_probe', 'SELECT'), 'a new table gives anon no SELECT');
select ok(not has_table_privilege('anon', 'public.r17_probe', 'INSERT'), 'nor INSERT');
select ok(not has_table_privilege('authenticated', 'public.r17_probe', 'TRUNCATE'), 'nor authenticated TRUNCATE');

select * from finish();
rollback;
