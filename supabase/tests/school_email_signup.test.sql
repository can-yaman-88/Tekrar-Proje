-- Okul e-postasıyla kayıt: only school addresses open new accounts.
-- Run with: npx supabase test db
--
-- Proves that a school address (or one of its subdomains) may sign up and any
-- other may not; that a listed single address is let in; that an empty domain
-- list opens sign-up to everyone; that the lists take only clean values and no
-- student can read or change them; that the form's hint sees the domains
-- only; and that an account an administrator makes by hand is not checked.
--
-- Supabase Auth writes new accounts as supabase_auth_admin; here the rule is
-- switched on for the transaction with tekrar.enforce_signup instead, which
-- applies the very same check.
begin;
select plan(16);

create extension if not exists pgtap with schema extensions;

-- The migration's own domains, as shipped.
select is(
  (select array_agg(domain order by domain) from public.signup_email_domains),
  array['ozu.edu.tr', 'ozyegin.edu.tr'],
  'the ÖzÜ domains are listed'
);

select ok(public.email_may_sign_up('Ali.Veli@OZU.edu.tr'), 'a school address may sign up, whatever its case');
select ok(public.email_may_sign_up('ogr@std.ozu.edu.tr'), 'a subdomain of a school domain counts');
select ok(not public.email_may_sign_up('kim@gmail.com'), 'any other address may not');
select ok(not public.email_may_sign_up('kim@notozu.edu.tr'), 'a look-alike domain does not count');
select ok(not public.email_may_sign_up(''), 'an account without an email may not');

-- An administrator's hand-made account is not checked.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('c1400000-0000-4000-8000-000000000a01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'owner@gmail.com', 'x', now(), now(), now());
select ok(exists (select 1 from auth.users where email = 'owner@gmail.com'), 'an account made by hand goes through');

-- From here on the rule applies to this transaction's inserts, as it does to Supabase Auth's.
set local tekrar.enforce_signup = 'on';

select throws_ok(
  $$ insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
     values ('c1400000-0000-4000-8000-000000000a02', '00000000-0000-0000-0000-000000000000', 'authenticated',
             'authenticated', 'kim@gmail.com', 'x', now(), now()) $$,
  'P0001',
  'signup_domain_not_allowed',
  'a sign-up with another address is refused'
);

select lives_ok(
  $$ insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
     values ('c1400000-0000-4000-8000-000000000a03', '00000000-0000-0000-0000-000000000000', 'authenticated',
             'authenticated', 'ogrenci@ozu.edu.tr', 'x', now(), now()) $$,
  'a sign-up with a school address goes through'
);
select ok(exists (select 1 from public.profiles where id = 'c1400000-0000-4000-8000-000000000a03'),
  'and gets its profile as before');

insert into public.signup_allowed_emails (email, note) values ('mentor@gmail.com', 'Mentor');
select lives_ok(
  $$ insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
     values ('c1400000-0000-4000-8000-000000000a04', '00000000-0000-0000-0000-000000000000', 'authenticated',
             'authenticated', 'Mentor@gmail.com', 'x', now(), now()) $$,
  'a single listed address goes through'
);

select throws_ok(
  $$ insert into public.signup_email_domains (domain) values ('Bad Domain') $$,
  '23514',
  null,
  'a domain must be a clean lower-case name'
);

-- The sign-up form's hint: anyone may read the domains, and nothing else.
set local role anon;
select is(public.signup_domains(), array['ozu.edu.tr', 'ozyegin.edu.tr'], 'the sign-up form reads the domains');
select throws_ok(
  $$ select * from public.signup_allowed_emails $$,
  '42501',
  null,
  'nobody signed out reads the single addresses'
);
reset role;

set local role authenticated;
select throws_ok(
  $$ insert into public.signup_email_domains (domain) values ('gmail.com') $$,
  '42501',
  null,
  'a student cannot add a domain'
);
reset role;

-- An empty list opens sign-up to everyone, as before the migration.
delete from public.signup_email_domains;
select lives_ok(
  $$ insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
     values ('c1400000-0000-4000-8000-000000000a05', '00000000-0000-0000-0000-000000000000', 'authenticated',
             'authenticated', 'herkes@gmail.com', 'x', now(), now()) $$,
  'with no domains listed, any address may sign up'
);

select * from finish();
rollback;
