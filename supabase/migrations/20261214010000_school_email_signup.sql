-- Okul e-postasıyla kayıt: new accounts only with a school address.
--
-- Tekrar opens to ÖzÜ students first. A new account made through Supabase
-- Auth (the sign-up form, a magic link, an OAuth sign-in) is accepted only
-- when its email is on one of the listed school domains (or a subdomain of
-- one), or is listed one by one as an exception (a mentor, a tester).
--
-- - Existing accounts are untouched: the check runs only when an account is
--   created.
-- - An empty domain list means sign-up is open to everyone, as before.
-- - Accounts an administrator makes by hand (SQL, the dashboard's "Add user")
--   are not checked: the rule guards the public sign-up, not the owner.
-- - Both lists are edited in the dashboard's Table Editor or with SQL; no
--   student can read or change them.

-- -----------------------------------------------------------------------------
-- The lists
-- -----------------------------------------------------------------------------
create table public.signup_email_domains (
  domain     text primary key
             check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  note       text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);

comment on table public.signup_email_domains is
  'School email domains a new account may sign up with (a subdomain counts too). Empty: sign-up open to everyone.';

create table public.signup_allowed_emails (
  email      text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  note       text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);

comment on table public.signup_allowed_emails is
  'Single addresses that may sign up outside the school domains (a mentor, a tester).';

-- Row level security on, no policies: only the owner (SQL, dashboard) reads or writes them.
alter table public.signup_email_domains enable row level security;
alter table public.signup_allowed_emails enable row level security;
revoke all on public.signup_email_domains from anon, authenticated;
revoke all on public.signup_allowed_emails from anon, authenticated;

-- ÖzÜ's addresses. Check them before opening sign-up; add or remove rows as needed.
insert into public.signup_email_domains (domain, note) values
  ('ozu.edu.tr', 'Özyeğin Üniversitesi öğrenci adresleri'),
  ('ozyegin.edu.tr', 'Özyeğin Üniversitesi personel adresleri')
on conflict (domain) do nothing;

-- -----------------------------------------------------------------------------
-- The rule
-- -----------------------------------------------------------------------------

/** Whether this email may open a new account under the current lists. */
create or replace function public.email_may_sign_up(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    not exists (select 1 from public.signup_email_domains)
    or exists (select 1 from public.signup_allowed_emails a where a.email = lower(trim(p_email)))
    or exists (
      select 1
      from public.signup_email_domains d
      where lower(split_part(trim(p_email), '@', 2)) = d.domain
         or lower(split_part(trim(p_email), '@', 2)) like '%.' || d.domain
    );
$$;

revoke execute on function public.email_may_sign_up(text) from public, anon, authenticated;
-- Supabase Auth calls it from the trigger below, as itself.
grant usage on schema public to supabase_auth_admin;
grant execute on function public.email_may_sign_up(text) to supabase_auth_admin;

/**
 * The school domains, for the sign-up form's hint. Only the domains: the
 * single exceptions stay private.
 */
create or replace function public.signup_domains()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(domain order by domain), '{}') from public.signup_email_domains;
$$;

revoke execute on function public.signup_domains() from public;
grant execute on function public.signup_domains() to anon, authenticated;

/**
 * Refuses a new account that the lists do not allow. Only Supabase Auth's own
 * inserts are checked (it writes as supabase_auth_admin, so the function runs
 * as the caller, not as its owner); an administrator's hand-made account goes
 * through. Setting tekrar.enforce_signup to 'on' for a transaction applies the
 * rule to that transaction's own inserts too, so a test or an administrator
 * can check it from SQL; it only ever makes the rule stricter.
 */
create or replace function public.enforce_signup_policy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (current_user = 'supabase_auth_admin' or current_setting('tekrar.enforce_signup', true) = 'on')
     and not public.email_may_sign_up(coalesce(new.email, '')) then
    raise exception 'signup_domain_not_allowed'
      using errcode = 'P0001',
            hint = 'Kayıt şimdilik yalnızca okul e-postasıyla açık.';
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_signup_policy() from public, anon, authenticated;

create trigger enforce_signup_policy
  before insert on auth.users
  for each row execute function public.enforce_signup_policy();
