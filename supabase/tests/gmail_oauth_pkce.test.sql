-- Security report R-13: the PKCE verifier waits server-side; a student reads
-- their Gmail status but never the verifier.
-- Run with: npx supabase test db
begin;
select plan(3);

create extension if not exists pgtap with schema extensions;

select has_column('public', 'mas_gmail_links', 'oauth_code_verifier', 'the verifier has a column');
select ok(
  not has_column_privilege('authenticated', 'public.mas_gmail_links', 'oauth_code_verifier', 'SELECT'),
  'a student cannot read the verifier');
select ok(
  has_column_privilege('authenticated', 'public.mas_gmail_links', 'last_scan_error', 'SELECT'),
  'the status columns stay readable');

select * from finish();
rollback;
