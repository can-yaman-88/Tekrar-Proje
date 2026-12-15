-- Security report R-07: every bucket's upload policy counts storage's own
-- measured sizes under a per-student lock, and the check-in and syllabus
-- buckets now have a total too.
-- Run with: npx supabase test db
begin;
select plan(9);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000007a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kota-a@tekrar.test', 'x', now(), now(), now()),
  ('aaaaaaaa-0000-4000-8000-0000000007b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'kota-b@tekrar.test', 'x', now(), now(), now());

-- A's check-in and syllabus folders are full; B's are empty.
insert into storage.objects (bucket_id, name, metadata) values
  ('checkin-attachments', 'aaaaaaaa-0000-4000-8000-0000000007a1/dolu.pdf', '{"size": 209715200, "mimetype": "application/pdf"}'),
  ('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007a1/dolu.pdf', '{"size": 209715200, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000007a1/dolu.pdf', '{"size": 1073741824, "mimetype": "application/pdf"}');

select is(public.storage_bytes_used('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007a1'), 209715200::bigint,
  'storage_bytes_used sums measured sizes');
select is(public.storage_bytes_used('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007b2'), 0::bigint,
  'another student''s files are not counted');

select is(
  (select provolatile from pg_proc where oid = 'public.storage_quota_ok(text, bigint)'::regprocedure),
  'v'::"char", 'the quota check is volatile, so it reads again after waiting for the lock');

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007a1","role":"authenticated"}';

select throws_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('checkin-attachments', 'aaaaaaaa-0000-4000-8000-0000000007a1/yeni.png', '{"size": 10, "mimetype": "image/png"}')$$,
  '42501', null, 'a full check-in folder takes no new file');
select throws_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007a1/yeni.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  '42501', null, 'a full syllabus folder takes no new file');
select throws_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('attachments', 'aaaaaaaa-0000-4000-8000-0000000007a1/yeni.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  '42501', null, 'the library still stops at 1 GB');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000007b2","role":"authenticated"}';

select lives_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('checkin-attachments', 'aaaaaaaa-0000-4000-8000-0000000007b2/odev.png', '{"size": 10, "mimetype": "image/png"}')$$,
  'an empty check-in folder takes a file');
select lives_ok(
  $$insert into storage.objects (bucket_id, name, metadata) values
    ('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007b2/izlence.pdf', '{"size": 10, "mimetype": "application/pdf"}')$$,
  'an empty syllabus folder takes a file');
select throws_ok(
  $$select public.storage_bytes_used('syllabi', 'aaaaaaaa-0000-4000-8000-0000000007a1')$$,
  '42501', null, 'a student cannot read another folder''s size');

reset role;
select * from finish();
rollback;
