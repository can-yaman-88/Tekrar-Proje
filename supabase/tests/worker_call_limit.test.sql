-- Security report R-16: a worker token cannot call ping/log without limit.
-- Run with: npx supabase test db
begin;
select plan(4);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('aaaaaaaa-0000-4000-8000-0000000016a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'isci-a@tekrar.test', 'x', now(), now(), now());

insert into public.automation_workers (user_id, token_hash)
values ('aaaaaaaa-0000-4000-8000-0000000016a1',
        encode(sha256(convert_to(repeat('ab', 32), 'UTF8')), 'hex'));

set local role anon;

select lives_ok(
  $$select public.automation_worker_ping(repeat('ab', 32))$$,
  'a worker pings as usual');
select lives_ok(
  $outer$do $d$ begin
      for i in 1..149 loop perform public.automation_worker_ping(repeat('ab', 32)); end loop;
      for i in 1..150 loop perform public.automation_worker_log(repeat('ab', 32), '[]'::jsonb); end loop;
    end $d$$outer$,
  '300 calls in a minute still go through');
select throws_ok(
  $$select public.automation_worker_log(repeat('ab', 32), '[]'::jsonb)$$,
  '54000', null, 'the 301st call in the same minute is refused');

reset role;
update public.automation_workers
   set call_window_started_at = now() - interval '2 minutes'
 where user_id = 'aaaaaaaa-0000-4000-8000-0000000016a1';
set local role anon;
select lives_ok(
  $$select public.automation_worker_ping(repeat('ab', 32))$$,
  'a new minute starts a new count');

reset role;
select * from finish();
rollback;
