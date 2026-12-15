-- Security report R-22: one device holds one live Focus Timer link.
-- Run with: npx supabase test db
begin;
select plan(2);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('aaaaaaaa-0000-4000-8000-0000000022a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'odak-a@tekrar.test', 'x', now(), now(), now());

create temp table r22_status (n integer, status text) on commit drop;
grant all on r22_status to authenticated;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000022a1","role":"authenticated"}';
create temp table r22_code_1 on commit drop as select public.issue_focus_timer_code() ->> 'code' as code;
reset role;
insert into r22_status
  select 1, public.claim_focus_timer_code(code, 'src-r22', 'dddddddd-0000-4000-8000-0000000022d1', 'Tablet') ->> 'status' from r22_code_1;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000022a1","role":"authenticated"}';
create temp table r22_code_2 on commit drop as select public.issue_focus_timer_code() ->> 'code' as code;
reset role;
insert into r22_status
  select 2, public.claim_focus_timer_code(code, 'src-r22', 'dddddddd-0000-4000-8000-0000000022d1', 'Tablet') ->> 'status' from r22_code_2;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000022a1","role":"authenticated"}';
create temp table r22_code_3 on commit drop as select public.issue_focus_timer_code() ->> 'code' as code;
reset role;
insert into r22_status
  select 3, public.claim_focus_timer_code(code, 'src-r22', 'dddddddd-0000-4000-8000-0000000022d1', 'Tablet') ->> 'status' from r22_code_3;

select is(
  (select array_agg(status order by n) from r22_status),
  array['linked', 'linked', 'linked'],
  'the same device can pair again and again');
select is(
  (select count(*)::int from public.focus_timer_links
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000022a1' and device_id = 'dddddddd-0000-4000-8000-0000000022d1'
      and revoked_at is null),
  1,
  'but only its newest link stays live');

select * from finish();
rollback;
