-- Not otomasyonu: workers, jobs, logs and settings.
-- Run with: npx supabase test db
--
-- Proves that a worker is paired by a token shown once and known by its hash
-- only, that its token is checked on every call and stops working when it is
-- unpaired; that a job reads only what is really there and is the student's
-- (another student's files, jobs and paths are refused); that a worker claims
-- its own student's oldest job of the kinds it runs, logs into that student's
-- console only and moves the job's progress; that a job is canceled, retried
-- and reaped as the scripts would expect; that a deleted job leaves its files
-- in storage_trash; and that the library takes the result.
begin;
select plan(53);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'auto-a@tekrar.test', 'x', now(), now(), now()),
  ('bbbbbbbb-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'auto-b@tekrar.test', 'x', now(), now(), now());

insert into public.courses (id, user_id, name) values
  ('c0a10000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Termodinamik'),
  ('c0a10000-0000-4000-8000-0000000000bb', 'bbbbbbbb-0000-4000-8000-0000000000b2', 'B dersi');
insert into public.topics (id, user_id, course_id, title, week_number, position) values
  ('d0a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'c0a10000-0000-4000-8000-00000000000a', 'Carnot çevrimi', 1, 0);

-- What the web would have uploaded, and a library file of each student.
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('automation', 'aaaaaaaa-0000-4000-8000-0000000000a1/inputs/el-yazisi.pdf', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '{"size": 4000, "mimetype": "application/pdf"}'),
  ('automation', 'aaaaaaaa-0000-4000-8000-0000000000a1/inputs/ozet.md', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '{"size": 300, "mimetype": "text/markdown"}'),
  ('automation', 'bbbbbbbb-0000-4000-8000-0000000000b2/inputs/b.pdf', 'bbbbbbbb-0000-4000-8000-0000000000b2',
   '{"size": 100, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000000a1/kitap.pdf', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '{"size": 9000, "mimetype": "application/pdf"}'),
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000000a1/foto.png', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '{"size": 900, "mimetype": "image/png"}'),
  ('attachments', 'bbbbbbbb-0000-4000-8000-0000000000b2/b-kitap.pdf', 'bbbbbbbb-0000-4000-8000-0000000000b2',
   '{"size": 900, "mimetype": "application/pdf"}');
insert into public.attachments (id, user_id, course_id, kind, title, storage_path, mime_type, size_bytes) values
  ('a0a10000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'c0a10000-0000-4000-8000-00000000000a',
   'file', 'Termo kitabı', 'aaaaaaaa-0000-4000-8000-0000000000a1/kitap.pdf', 'application/pdf', 9000),
  ('a0a10000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', null,
   'file', 'Tahta', 'aaaaaaaa-0000-4000-8000-0000000000a1/foto.png', 'image/png', 900),
  ('a0a10000-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000000b2', null,
   'file', 'B kitabı', 'bbbbbbbb-0000-4000-8000-0000000000b2/b-kitap.pdf', 'application/pdf', 900);

create temporary table pairing (who text primary key, worker uuid, token text) on commit drop;
grant all on pairing to authenticated, anon;
create temporary table queued (name text primary key, job uuid) on commit drop;
grant all on queued to authenticated, anon;

-- ---------------------------------------------------------------------------
-- 1. Pairing
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';

insert into pairing
select 'a', (r ->> 'id')::uuid, r ->> 'token' from (select public.issue_automation_worker('  Ev   bilgisayarı ') as r) s;
select matches((select token from pairing where who = 'a'), '^[0-9a-f]{64}$', 'a worker is paired with a long random token');
select throws_ok(
  $$select count(*) from public.automation_workers$$,
  '42501', null,
  'the workers table (and its token hashes) is not the web''s to read'
);
select is(
  (select public.automation_overview() -> 'workers' -> 0 ->> 'label'),
  'Ev bilgisayarı',
  'the overview lists the worker under its tidied name'
);
select is(
  (select (public.automation_overview() -> 'workers' -> 0 ->> 'secondsAgo') is null)::text,
  'true',
  'a worker never heard from has no last-seen time'
);

-- ---------------------------------------------------------------------------
-- 2. The worker's own calls check its token
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select throws_ok(
  $$select public.automation_worker_ping('0000000000000000000000000000000000000000000000000000000000000000')$$,
  '28000', null,
  'an unknown token gets nothing'
);
select throws_ok(
  $$select public.automation_worker_ping('not-a-token')$$,
  '28000', null,
  'a malformed token gets nothing'
);
select is(
  (select public.automation_worker_ping((select token from pairing where who = 'a'),
     '{"latex": "lualatex", "kinds": ["note", "exam", "prompt"]}', '{"examPrompt": "DEFAULT PROMPT"}', 'laptop', true, 'proc-1')
     ->> 'account'),
  'auto-a@tekrar.test',
  'a paired worker''s ping answers whose machine it is'
);
select throws_ok(
  $$select public.automation_worker_ping((select token from pairing where who = 'a'), null, null, null, true, 'proc-2')$$,
  '55006', null,
  'a second sync.py cannot start on a token another one is using'
);
select lives_ok(
  $$select public.automation_worker_ping((select token from pairing where who = 'a'))$$,
  'a check without a process only looks'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';
select is(
  (select (o -> 'workers' -> 0 ->> 'host') || ' · ' || (o -> 'defaults' ->> 'examPrompt') || ' · ' || ((o -> 'workers' -> 0 ->> 'secondsAgo')::int < 5)::text
     from (select public.automation_overview() as o) s),
  'laptop · DEFAULT PROMPT · true',
  'what the worker reported reaches the overview, with its default prompt'
);

-- ---------------------------------------------------------------------------
-- 3. Asking for work reads only what is really there
-- ---------------------------------------------------------------------------
insert into queued values ('note-upload', public.queue_automation_note(
  '{"type": "upload", "path": "aaaaaaaa-0000-4000-8000-0000000000a1/inputs/el-yazisi.pdf", "name": "Hafta 3 notları.pdf"}',
  null, null, 'd0a10000-0000-4000-8000-000000000001', '{"validate": true, "repair": "x"}'));
select is(
  (select title || ' · ' || status || ' · ' || kind || ' · ' || course_id::text || ' · ' || options::text
     from public.automation_jobs where id = (select job from queued where name = 'note-upload')),
  'Hafta 3 notları · queued · note · c0a10000-0000-4000-8000-00000000000a · {"repair": true, "validate": true}',
  'a note job is named after its file, carries its topic''s course and has clean options'
);
select is(
  (select (input ->> 'bytes')::int from public.automation_jobs where id = (select job from queued where name = 'note-upload')),
  4000,
  'its size is what storage measured'
);
select throws_ok(
  $$select public.queue_automation_note('{"type": "upload", "path": "aaaaaaaa-0000-4000-8000-0000000000a1/inputs/yok.pdf", "name": "x.pdf"}')$$,
  '23503', null,
  'a file that was never uploaded cannot be cleaned'
);
select throws_ok(
  $$select public.queue_automation_note('{"type": "upload", "path": "bbbbbbbb-0000-4000-8000-0000000000b2/inputs/b.pdf", "name": "b.pdf"}')$$,
  '22023', null,
  'another student''s upload cannot be cleaned'
);
select throws_ok(
  $$select public.queue_automation_note('{"type": "upload", "path": "aaaaaaaa-0000-4000-8000-0000000000a1/inputs/ozet.md", "name": "ozet.md"}')$$,
  '22023', null,
  'only a PDF is a handwritten note'
);
select throws_ok(
  $$select public.queue_automation_note('{"type": "attachment", "id": "a0a10000-0000-4000-8000-0000000000b1"}')$$,
  'P0002', null,
  'another student''s library file cannot be cleaned'
);
select throws_ok(
  $$select public.queue_automation_note('{"type": "attachment", "id": "a0a10000-0000-4000-8000-000000000002"}')$$,
  '22023', null,
  'a photo is not a PDF to clean'
);
insert into queued values ('note-library', public.queue_automation_note(
  '{"type": "attachment", "id": "a0a10000-0000-4000-8000-000000000001"}', 'Kitaptan', 'c0a10000-0000-4000-8000-00000000000a'));
select is(
  (select input ->> 'name' from public.automation_jobs where id = (select job from queued where name = 'note-library')),
  'Termo kitabı.pdf',
  'a library PDF is read under its library name'
);

insert into public.automation_settings (user_id, exam_prompt)
values ('aaaaaaaa-0000-4000-8000-0000000000a1', 'MY PROMPT');
select is(
  (select exam_enabled from public.automation_settings where user_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'),
  true,
  'the exam maker is on until the student switches it off'
);
insert into public.automation_settings (user_id, exam_enabled)
values ('aaaaaaaa-0000-4000-8000-0000000000a1', false)
on conflict (user_id) do update set exam_enabled = excluded.exam_enabled;
select is(
  (select exam_enabled::text || ' · ' || exam_prompt from public.automation_settings where user_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'),
  'false · MY PROMPT',
  'switched off (by the web''s upsert), the prompt stays'
);
select throws_ok(
  $$insert into public.automation_settings (user_id, exam_prompt) values ('bbbbbbbb-0000-4000-8000-0000000000b2', 'x')$$,
  '42501', null,
  'a student''s settings are their own'
);
select throws_ok(
  $$select public.queue_automation_exam(jsonb_build_array(jsonb_build_object('type', 'job', 'id', (select job from queued where name = 'note-upload'))))$$,
  'P0002', null,
  'a note that is not clean yet is no exam source'
);
select throws_ok(
  $$select public.queue_automation_exam('[{"type": "attachment", "id": "a0a10000-0000-4000-8000-000000000001", "pages": "1-3; rm -rf"}]')$$,
  '22023', null,
  'a page range is numbers, commas and dashes'
);
select throws_ok(
  $$select public.queue_automation_exam('[]')$$,
  '22023', null,
  'an exam needs a source'
);
insert into queued values ('exam', public.queue_automation_exam(
  '[{"type": "attachment", "id": "a0a10000-0000-4000-8000-000000000001", "pages": " 51-80, 95 "},
    {"type": "upload", "path": "aaaaaaaa-0000-4000-8000-0000000000a1/inputs/ozet.md", "name": "ozet", "pages": "4"}]',
  '  2 kolay 3 zor  ', null, null, null, '{}'));
select is(
  (select title || ' · ' || (input ->> 'extra') || ' · ' || (input ->> 'systemPrompt') || ' · ' ||
          (input -> 'sources' -> 0 ->> 'pages') || ' · ' || (input -> 'sources' -> 1 ->> 'name') || ' · [' ||
          (input -> 'sources' -> 1 ->> 'pages') || ']'
     from public.automation_jobs where id = (select job from queued where name = 'exam')),
  'Sınav · Termo kitabı ve 1 kaynak · 2 kolay 3 zor · MY PROMPT · 51-80, 95 · ozet.md · []',
  'an exam keeps its message, the prompt saved right now, page ranges for PDFs only, and is named after its sources'
);

-- ---------------------------------------------------------------------------
-- 4. Claiming: the worker's own student, the oldest of its kinds
-- ---------------------------------------------------------------------------
reset role;
-- Asked for in one transaction here, so one clock: the library note came later.
update public.automation_jobs set created_at = created_at + interval '1 second'
 where id = (select job from queued where name = 'note-library');
select is(
  public.automation_claim_job((select worker from pairing where who = 'a'), array['exam']),
  (select job from queued where name = 'exam'),
  'a worker that runs exams gets the exam'
);
select is(
  public.automation_claim_job((select worker from pairing where who = 'a'), array['note']),
  (select job from queued where name = 'note-upload'),
  'and, for notes, the oldest note'
);
select is(
  (select status || ' · ' || attempts::text || ' · ' || (worker_id = (select worker from pairing where who = 'a'))::text
     from public.automation_jobs where id = (select job from queued where name = 'note-upload')),
  'running · 1 · true',
  'a claimed job runs on that worker'
);

-- Another student's worker never sees these.
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000b2","role":"authenticated"}';
insert into pairing
select 'b', (r ->> 'id')::uuid, r ->> 'token' from (select public.issue_automation_worker(null) as r) s;
reset role;
select is(
  public.automation_claim_job((select worker from pairing where who = 'b'), array['note', 'exam', 'prompt']),
  null,
  'another student''s worker finds no work in this queue'
);

-- ---------------------------------------------------------------------------
-- 5. Logs: into the worker's student's console, moving the job's progress
-- ---------------------------------------------------------------------------
set local role anon;
select is(
  (select public.automation_worker_log((select token from pairing where who = 'a'), jsonb_build_array(
     jsonb_build_object('job', (select job from queued where name = 'note-upload'), 'source', 'main', 'level', 'step',
                        'message', 'PDF görüntüye dönüştürülüyor...', 'step', 1, 'total', 3, 'at', '2026-10-22T10:00:00Z'),
     jsonb_build_object('job', (select job from queued where name = 'note-upload'), 'source', 'main', 'level', 'step',
                        'message', 'API''ye gönderiliyor (LaTeX not üretimi)...', 'step', 2, 'total', 3, 'at', 'garbage'),
     jsonb_build_object('source', 'sync', 'level', 'ok', 'message', 'Senkronizasyon tamam'),
     jsonb_build_object('job', 'a0a10000-0000-4000-8000-0000000000b1', 'source', 'nope', 'level', 'shout', 'message', 'x')
   )) -> 'cancel')::text,
  '[]',
  'a worker logs a batch and hears there is nothing to stop'
);
reset role;
select is(
  (select string_agg(source || '/' || level || '/' || case when job_id is null then 'none' else 'job' end, ', ' order by id)
     from public.automation_logs where user_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'),
  'main/step/job, main/step/job, sync/ok/none, sync/info/none',
  'lines keep their order; unknown sources and levels are tidied; a foreign job id is dropped'
);
select is(
  (select (progress ->> 'step') || '/' || (progress ->> 'total') || ' ' || (progress ->> 'label')
     from public.automation_jobs where id = (select job from queued where name = 'note-upload')),
  '2/3 API''ye gönderiliyor (LaTeX not üretimi)...',
  'the latest step line is the job''s progress'
);
select is(
  (select count(*)::int from public.automation_logs where user_id = 'bbbbbbbb-0000-4000-8000-0000000000b2'),
  0,
  'nothing lands in another student''s console'
);
select throws_ok(
  $$select public.automation_worker_log((select token from pairing where who = 'a'),
      (select jsonb_agg(jsonb_build_object('message', 'x')) from generate_series(1, 501)))$$,
  '22023', null,
  'a batch holds at most 500 lines'
);

-- ---------------------------------------------------------------------------
-- 6. What each student sees
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-0000-4000-8000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.automation_jobs), 0, 'another student sees none of the jobs');
select is((select count(*)::int from public.automation_logs), 0, 'nor any of the logs');
select throws_ok(
  $$select public.cancel_automation_job((select job from queued where name = 'note-library'))$$,
  'P0002', null,
  'nor cancels them'
);

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.automation_logs), 4, 'the student sees their console');
select throws_ok(
  $$update public.automation_jobs set status = 'done' where id = (select job from queued where name = 'note-library')$$,
  '42501', null,
  'a job''s state is not the web''s to write'
);
select is_empty(
  $$delete from public.automation_jobs where id = (select job from queued where name = 'note-upload') returning id$$,
  'a running job cannot be deleted'
);

-- ---------------------------------------------------------------------------
-- 7. Cancel, retry, reap
-- ---------------------------------------------------------------------------
select is(public.cancel_automation_job((select job from queued where name = 'note-library')), 'canceled', 'a queued job is canceled at once');
select is(public.cancel_automation_job((select job from queued where name = 'note-upload')), 'running', 'a running one is asked to stop');
reset role;
set local role anon;
select is(
  (select public.automation_worker_ping((select token from pairing where who = 'a')) -> 'cancel' ->> 0)::uuid,
  (select job from queued where name = 'note-upload'),
  'and its worker hears it on the next ping'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok(
  $$select public.retry_automation_job((select job from queued where name = 'note-library'))$$,
  'a canceled job can be tried again'
);
select is(
  (select status from public.automation_jobs where id = (select job from queued where name = 'note-library')),
  'queued',
  'and is back in the queue'
);

-- The worker goes quiet for five minutes: its running jobs fail, inputs kept.
reset role;
update public.automation_workers set last_seen_at = now() - interval '5 minutes'
 where id = (select worker from pairing where who = 'a');
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';
select is(
  (select public.automation_overview() ->> 'running')::int,
  0,
  'a worker gone quiet leaves nothing running'
);
select is(
  (select status || ' · ' || (error like 'Çalıştırıcıyla bağlantı koptu%')::text
     from public.automation_jobs where id = (select job from queued where name = 'note-upload')),
  'failed · true',
  'its job failed, saying why'
);

-- A worker that starts again, once the old process is gone, fails what it ran before.
reset role;
do $$ begin perform public.automation_claim_job((select worker from pairing where who = 'a'), array['note']); end $$;
update public.automation_workers set last_seen_at = now() - interval '1 minute'
 where id = (select worker from pairing where who = 'a');
set local role anon;
do $$ begin perform public.automation_worker_ping((select token from pairing where who = 'a'), null, null, null, true, 'proc-2'); end $$;
select throws_ok(
  $$select public.automation_worker_ping((select token from pairing where who = 'a'), null, null, null, false, 'proc-1')$$,
  '55006', null,
  'the replaced process hears it on its next ping'
);
reset role;
select is(
  (select status || ' · ' || (error like 'Çalıştırıcı yeniden başladı%')::text
     from public.automation_jobs where id = (select job from queued where name = 'note-library')),
  'failed · true',
  'a worker''s restart fails its unfinished job'
);

-- ---------------------------------------------------------------------------
-- 8. Results and clean-up
-- ---------------------------------------------------------------------------
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('attachments', 'aaaaaaaa-0000-4000-8000-0000000000a1/automation-x.pdf', null, '{"size": 2000, "mimetype": "application/pdf"}');
select lives_ok(
  $$insert into public.attachments (user_id, kind, title, storage_path, mime_type, size_bytes, origin, category, no_handwriting)
    values ('aaaaaaaa-0000-4000-8000-0000000000a1', 'file', 'Temiz not', 'aaaaaaaa-0000-4000-8000-0000000000a1/automation-x.pdf',
            'application/pdf', 1, 'automation', 'lecture', true)$$,
  'the library takes a PDF the automation made'
);

update public.automation_jobs
   set status = 'done', output_tex_path = 'aaaaaaaa-0000-4000-8000-0000000000a1/jobs/x/output.tex'
 where id = (select job from queued where name = 'exam');
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated"}';
delete from public.automation_jobs where id = (select job from queued where name = 'exam');
select is(
  (select string_agg(path, ', ' order by path) from public.storage_trash
    where user_id = 'aaaaaaaa-0000-4000-8000-0000000000a1' and bucket = 'automation'),
  'aaaaaaaa-0000-4000-8000-0000000000a1/inputs/ozet.md, aaaaaaaa-0000-4000-8000-0000000000a1/jobs/x/output.tex',
  'a deleted exam leaves its upload and its source for the app to clear — not the library PDF it read'
);

-- ---------------------------------------------------------------------------
-- 9. Unpairing
-- ---------------------------------------------------------------------------
select lives_ok(
  $$select public.revoke_automation_worker((select worker from pairing where who = 'a'))$$,
  'a worker is unpaired from the web'
);
reset role;
set local role anon;
select throws_ok(
  $$select public.automation_worker_ping((select token from pairing where who = 'a'))$$,
  '28000', null,
  'and its token stops working at once'
);

select * from finish();
rollback;
