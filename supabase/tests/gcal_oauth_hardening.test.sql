-- Google Calendar's connection (20261230110000): what a student may read of it, what
-- the server learns before it gives a permission back, and what survives a lost one.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(13);

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-4000-8000-0000000011a1', 'gcal-a@example.com'),
  ('bbbbbbbb-0000-4000-8000-0000000011b2', 'gcal-b@example.com');

insert into public.google_calendar_links (user_id, oauth_state_hash, oauth_state_expires_at, oauth_code_verifier)
values ('aaaaaaaa-0000-4000-8000-0000000011a1', repeat('a', 64), now() + interval '15 minutes', repeat('v', 64));

-- ---------------------------------------------------------------------------
-- The student reads the status of the link, not its OAuth state
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub": "aaaaaaaa-0000-4000-8000-0000000011a1", "role": "authenticated"}';

select lives_ok(
  $$ select user_id, calendar_id, calendar_name, sync_schedule, connected_at, dirty_at, last_sync_at, last_error, created_at, updated_at
       from public.google_calendar_links $$,
  'the student reads the status of their own link');
select throws_ok($$ select oauth_state_hash from public.google_calendar_links $$, '42501', null, 'not the state');
select throws_ok($$ select oauth_code_verifier from public.google_calendar_links $$, '42501', null, 'not the PKCE verifier');
select lives_ok($$ update public.google_calendar_links set sync_schedule = true $$, 'the schedule switch still works');
select throws_ok(
  $$ update public.google_calendar_links set connected_at = now() $$, '42501', null, 'nothing else of it is theirs to write');
select throws_ok(
  $$ select public.lose_gcal_connection('aaaaaaaa-0000-4000-8000-0000000011a1', 'x', 'y') $$, '42501', null,
  'ending a connection is the server''s');

reset role;
reset request.jwt.claims;

select throws_ok(
  $$ update public.google_calendar_links set oauth_code_verifier = 'kisa' $$, '23514', null, 'a verifier has PKCE''s shape');

-- ---------------------------------------------------------------------------
-- Connected, with events; the shared client's other permission
-- ---------------------------------------------------------------------------
select public.set_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000011a1', 'refresh-token-first-1', 'cal_1', 'Tekrar');
insert into public.google_calendar_events (user_id, tekrar_key, google_event_id, payload_hash) values
  ('aaaaaaaa-0000-4000-8000-0000000011a1', 'exam:1', 'evt-1', 'h1'),
  ('bbbbbbbb-0000-4000-8000-0000000011b2', 'exam:2', 'evt-2', 'h2');

select is(
  (select array[l.oauth_state_hash is null, l.oauth_code_verifier is null] from public.google_calendar_links l
    where l.user_id = 'aaaaaaaa-0000-4000-8000-0000000011a1'),
  array[true, true], 'a finished connection leaves no state and no verifier behind');

select vault.create_secret('gmail-refresh-token-1', public.gmail_secret_name('refresh', 'bbbbbbbb-0000-4000-8000-0000000011b2'));
select is(
  array[
    (public.read_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000011a1') ->> 'gmail_connected')::boolean,
    (public.read_gcal_credentials('bbbbbbbb-0000-4000-8000-0000000011b2') ->> 'gmail_connected')::boolean],
  array[false, true], 'the server knows whether Gmail lives on the same permission');

-- ---------------------------------------------------------------------------
-- A permission Google ended
-- ---------------------------------------------------------------------------
select is(public.lose_gcal_connection('aaaaaaaa-0000-4000-8000-0000000011a1', 'another-token', 'neden'), false,
  'a token replaced meanwhile is left alone');

select public.lose_gcal_connection('aaaaaaaa-0000-4000-8000-0000000011a1', 'refresh-token-first-1', 'izin bitti');
select is(
  (select array[l.connected_at is null, l.dirty_at is null, l.last_error = 'izin bitti', l.calendar_id = 'cal_1',
                public.read_gcal_credentials(l.user_id) ->> 'refresh_token' is null,
                exists (select 1 from public.google_calendar_events e where e.user_id = l.user_id)]
     from public.google_calendar_links l where l.user_id = 'aaaaaaaa-0000-4000-8000-0000000011a1'),
  array[true, true, true, true, true, true],
  'a lost permission: the token goes, the reason, the calendar and its event list stay');

-- ---------------------------------------------------------------------------
-- Connected again
-- ---------------------------------------------------------------------------
select public.set_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000011a1', 'refresh-token-second', 'cal_1', 'Tekrar');
select is((select count(*)::int from public.google_calendar_events where user_id = 'aaaaaaaa-0000-4000-8000-0000000011a1'), 1,
  'the same calendar keeps its event list');

select public.set_gcal_credentials('aaaaaaaa-0000-4000-8000-0000000011a1', 'refresh-token-third-1', 'cal_2', 'Tekrar');
select is(
  array[(select count(*)::int from public.google_calendar_events where user_id = 'aaaaaaaa-0000-4000-8000-0000000011a1'),
        (select count(*)::int from public.google_calendar_events where user_id = 'bbbbbbbb-0000-4000-8000-0000000011b2')],
  array[0, 1], 'another calendar (another Google account) starts empty, and nobody else''s list is touched');

select * from finish();
rollback;
