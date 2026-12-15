-- =============================================================================
-- Security R-13: the Gmail consent uses PKCE. The verifier waits here between
-- "connect" and "exchange" (written and spent by the Edge Function with the
-- service role; a student cannot write this table) and is cleared with the
-- state, in the same statement that spends the state.
-- =============================================================================

alter table public.mas_gmail_links
  add column oauth_code_verifier text
    check (oauth_code_verifier is null or oauth_code_verifier ~ '^[A-Za-z0-9_-]{43,128}$');

-- The student's own row is readable for its status; the verifier is not part of it.
revoke select on public.mas_gmail_links from authenticated;
grant select (user_id, email, client_hint, client_set_at, connected_at, last_scan_at, last_scan_found,
              last_scan_error, oauth_state_hash, oauth_state_expires_at, updated_at)
  on public.mas_gmail_links to authenticated;
