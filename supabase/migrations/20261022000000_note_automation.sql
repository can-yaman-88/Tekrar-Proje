-- =============================================================================
-- Not otomasyonu: the student's own note-cleaning and exam machine, driven
-- from the web app.
--
-- The automation (automation/ in the repository: main.py turns handwritten
-- PDFs into clean LaTeX notes, examiner_5.py writes exams with an answer key
-- from notes, sync.py connects both to the site) needs a TeX installation, so
-- it runs on a machine of the student's, never in an Edge Function. The site
-- holds the queue and everything the student sees:
--
--   automation_workers   a machine running sync.py, paired with a token the
--                        web issues once (only its hash is kept). It reports
--                        what it can do — LaTeX engine, models, the default
--                        exam prompt — and counts as online while it pings.
--   automation_jobs      one request: clean a note ('note'), write an exam
--                        ('exam') or revise the exam prompt with AI
--                        ('prompt'); queued → running → done | failed |
--                        canceled. A finished note or exam lands in the file
--                        library (attachments, origin 'automation'); its
--                        LaTeX source and a failed build's log stay in the
--                        'automation' bucket.
--   automation_logs      every line the three scripts log, tagged with the
--                        script that wrote it, so the web shows one console.
--   automation_settings  the student's exam prompt (null = the worker's
--                        default, examiner_5.py's own) and last options.
--
-- The worker holds no Supabase session. It calls two RPCs with its token
-- through PostgREST (ping, log — frequent and cheap) and the note-automation
-- Edge Function for whatever touches storage (claim with download links,
-- upload links, finish, submit).
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. The library learns a new origin.
-- ----------------------------------------------------------------------------
alter table public.attachments drop constraint attachments_origin_check;
alter table public.attachments
  add constraint attachments_origin_check
    check (origin in ('upload', 'checkin', 'assistant_file', 'assistant_doc', 'automation'));

comment on column public.attachments.origin is
  'upload | checkin | assistant_file | assistant_doc | automation (a note cleaned or an exam written by Not otomasyonu).';

-- ----------------------------------------------------------------------------
-- 2. Workers: a machine running sync.py.
-- ----------------------------------------------------------------------------
create table public.automation_workers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  token_hash    text not null,
  label         text not null default 'Çalıştırıcı',
  host          text,
  -- What it reported at start: versions, engine, models, what it can run.
  info          jsonb not null default '{}'::jsonb,
  -- Its built-in prompts, so the web can show and restore the default.
  defaults      jsonb not null default '{}'::jsonb,
  -- The running sync.py process that holds the token: one at a time.
  instance      text,
  -- Set when that process said goodbye (a clean exit): offline at once.
  stopped_at    timestamptz,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz,

  constraint automation_workers_token_hash_key unique (token_hash),
  constraint automation_workers_token_hash_shape check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint automation_workers_label_length check (char_length(btrim(label)) between 1 and 60),
  constraint automation_workers_host_length check (host is null or char_length(host) <= 120),
  constraint automation_workers_instance_length check (instance is null or char_length(instance) <= 64),
  constraint automation_workers_info_size check (pg_column_size(info) <= 16384),
  constraint automation_workers_defaults_size check (pg_column_size(defaults) <= 262144)
);

create index automation_workers_user_idx on public.automation_workers (user_id, created_at desc);

-- No policies and no grants: the web reads it through automation_overview(),
-- so the token hash never leaves the database.
alter table public.automation_workers enable row level security;
revoke all on table public.automation_workers from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Jobs.
-- ----------------------------------------------------------------------------
create table public.automation_jobs (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  kind                  text not null,
  status                text not null default 'queued',
  -- 'web': asked for on the site; 'folder': a PDF dropped into the worker's
  -- watch_folder/ (or brought there from Drive), sent up by sync.py.
  source                text not null default 'web',
  title                 text not null,
  -- Where the result goes in the library; a topic implies its course.
  course_id             uuid,
  topic_id              uuid,
  -- {validate, repair}: the scripts' "ikinci AI kontrolü" and "AI onarımı".
  options               jsonb not null default '{}'::jsonb,
  -- note:   {type: upload, path, name, bytes} | {type: attachment, id, name, bytes}
  -- exam:   {sources: [...], extra, systemPrompt}
  -- prompt: {current, request}
  input                 jsonb not null default '{}'::jsonb,
  -- The step the script is on: {step, total, label, at}.
  progress              jsonb,
  result                jsonb,
  error                 text,
  worker_id             uuid references public.automation_workers (id) on delete set null,
  output_attachment_id  uuid references public.attachments (id) on delete set null,
  output_tex_path       text,
  output_log_path       text,
  attempts              integer not null default 0,
  cancel_requested      boolean not null default false,
  created_at            timestamptz not null default now(),
  started_at            timestamptz,
  finished_at           timestamptz,
  updated_at            timestamptz not null default now(),

  constraint automation_jobs_kind_check check (kind in ('note', 'exam', 'prompt')),
  constraint automation_jobs_status_check check (status in ('queued', 'running', 'done', 'failed', 'canceled')),
  constraint automation_jobs_source_check check (source in ('web', 'folder')),
  constraint automation_jobs_title_length check (char_length(btrim(title)) between 1 and 200),
  constraint automation_jobs_error_length check (error is null or char_length(error) <= 2000),
  constraint automation_jobs_course_fk
    foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  constraint automation_jobs_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete set null (topic_id),
  constraint automation_jobs_paths_owned check (
    (output_tex_path is null or output_tex_path like user_id::text || '/%')
    and (output_log_path is null or output_log_path like user_id::text || '/%')
  ),
  constraint automation_jobs_input_size check (pg_column_size(input) <= 262144),
  constraint automation_jobs_result_size check (result is null or pg_column_size(result) <= 262144)
);

create index automation_jobs_user_idx on public.automation_jobs (user_id, created_at desc);
create index automation_jobs_queue_idx on public.automation_jobs (user_id, kind, created_at) where status = 'queued';
create index automation_jobs_running_idx on public.automation_jobs (worker_id) where status = 'running';
create index automation_jobs_output_idx on public.automation_jobs (output_attachment_id) where output_attachment_id is not null;

comment on table public.automation_jobs is
  'Not otomasyonu requests: clean a handwritten note, write an exam, revise the exam prompt. Run by the student''s sync.py.';

alter table public.automation_jobs enable row level security;

create policy "automation_jobs_select_own" on public.automation_jobs
  for select to authenticated using ((select auth.uid()) = user_id);
-- A job that is running is the worker's until it ends or is canceled.
create policy "automation_jobs_delete_own" on public.automation_jobs
  for delete to authenticated using ((select auth.uid()) = user_id and status <> 'running');

-- Created and changed only through the functions below (and by the worker's
-- Edge Function): what a job says it read and wrote must be true.
revoke all on table public.automation_jobs from anon, authenticated;
grant select, delete on public.automation_jobs to authenticated;

-- A topic's job carries the topic's course; a title reads like one.
create or replace function public.automation_jobs_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course uuid;
begin
  new.title := left(btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g')), 200);
  if new.topic_id is not null then
    select t.course_id into v_course
      from public.topics t
     where t.id = new.topic_id and t.user_id = new.user_id;
    if not found then
      raise exception 'Konu bulunamadı.' using errcode = '23503';
    end if;
    new.course_id := v_course;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.automation_jobs_prepare() from public, anon, authenticated;

create trigger automation_jobs_prepare
  before insert or update on public.automation_jobs
  for each row execute function public.automation_jobs_prepare();

-- Storage cannot be emptied from SQL: a deleted job lists its files in
-- storage_trash and the app clears them (as it does for attachments). A
-- library file it read (an attachment) is not its own and stays.
create or replace function public.automation_jobs_trash_files()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.storage_trash (user_id, bucket, path)
  select old.user_id, 'automation', p.path
    from (
      select old.input ->> 'path' as path
       where old.input ->> 'type' = 'upload'
      union all
      select s ->> 'path'
        from jsonb_array_elements(case when jsonb_typeof(old.input -> 'sources') = 'array'
                                       then old.input -> 'sources' else '[]'::jsonb end) s
       where s ->> 'type' = 'upload'
      union all
      select old.output_tex_path
      union all
      select old.output_log_path
    ) p
   where p.path is not null and p.path like old.user_id::text || '/%'
  on conflict (bucket, path) do nothing;
  return old;
end;
$$;

revoke execute on function public.automation_jobs_trash_files() from public, anon, authenticated;

create trigger automation_jobs_trash_files
  after delete on public.automation_jobs
  for each row execute function public.automation_jobs_trash_files();

-- ----------------------------------------------------------------------------
-- 4. Logs: one console for sync.py, main.py and examiner_5.py.
-- ----------------------------------------------------------------------------
create table public.automation_logs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  job_id      uuid references public.automation_jobs (id) on delete cascade,
  worker_id   uuid references public.automation_workers (id) on delete set null,
  source      text not null,
  level       text not null,
  message     text not null,
  -- When the script logged it (the worker's clock); created_at is the site's.
  at          timestamptz not null default now(),
  created_at  timestamptz not null default now(),

  constraint automation_logs_source_check check (source in ('sync', 'main', 'examiner')),
  constraint automation_logs_level_check
    check (level in ('info', 'ok', 'warn', 'error', 'fix', 'step', 'header', 'sub')),
  constraint automation_logs_message_length check (char_length(message) <= 4000)
);

create index automation_logs_user_idx on public.automation_logs (user_id, id desc);
create index automation_logs_job_idx on public.automation_logs (job_id, id) where job_id is not null;
create index automation_logs_created_idx on public.automation_logs (created_at);

alter table public.automation_logs enable row level security;

create policy "automation_logs_select_own" on public.automation_logs
  for select to authenticated using ((select auth.uid()) = user_id);

-- Written by the worker only (automation_worker_log).
revoke all on table public.automation_logs from anon, authenticated;
grant select on public.automation_logs to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Settings: the exam prompt and the options last used.
-- ----------------------------------------------------------------------------
create table public.automation_settings (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  -- null: the worker's default (examiner_5.py's EXAM_SYSTEM_PROMPT).
  exam_prompt   text,
  note_options  jsonb not null default '{"validate": false, "repair": true}'::jsonb,
  exam_options  jsonb not null default '{"validate": false, "repair": true}'::jsonb,
  updated_at    timestamptz not null default now(),

  constraint automation_settings_prompt_length
    check (exam_prompt is null or char_length(btrim(exam_prompt)) between 1 and 60000),
  constraint automation_settings_options_shape
    check (jsonb_typeof(note_options) = 'object' and jsonb_typeof(exam_options) = 'object'
           and pg_column_size(note_options) <= 1024 and pg_column_size(exam_options) <= 1024)
);

alter table public.automation_settings enable row level security;

create policy "automation_settings_select_own" on public.automation_settings
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "automation_settings_insert_own" on public.automation_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "automation_settings_update_own" on public.automation_settings
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on table public.automation_settings from anon, authenticated;
grant select on public.automation_settings to authenticated;
grant insert (user_id, exam_prompt, note_options, exam_options) on public.automation_settings to authenticated;
-- An upsert sets every column it sends, user_id too; the policy keeps it the caller's.
grant update (user_id, exam_prompt, note_options, exam_options) on public.automation_settings to authenticated;

create trigger automation_settings_set_updated_at
  before update on public.automation_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. The bucket: inputs the web uploads, LaTeX sources and build logs the
--    worker writes back. Private, one folder per user, 50 MB a file (a
--    phone's scan of a long lecture), 500 MB a student.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'automation', 'automation', false, 52428800,
  array['application/pdf', 'text/x-tex', 'application/x-tex', 'text/plain', 'text/markdown']
)
on conflict (id) do nothing;

create or replace function public.automation_bytes_used(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
    from storage.objects o
   where o.bucket_id = 'automation'
     and o.name like p_user::text || '/%'
$$;

revoke execute on function public.automation_bytes_used(uuid) from public, anon, authenticated;

create or replace function public.automation_space_used()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select public.automation_bytes_used((select auth.uid()))
$$;

revoke execute on function public.automation_space_used() from public, anon;
grant execute on function public.automation_space_used() to authenticated;

create policy "automation_files_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'automation' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- The web only puts inputs in; what the worker writes comes through signed
-- upload links issued by the Edge Function.
create policy "automation_files_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'automation'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] = 'inputs'
    and public.automation_space_used() < 524288000  -- 500 MB
  );

create policy "automation_files_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'automation' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ----------------------------------------------------------------------------
-- 7. Small helpers.
-- ----------------------------------------------------------------------------

/** {validate, repair} as booleans, whatever came in: the scripts' defaults (off, on) fill the gaps. */
create or replace function public.automation_options(p_options jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'validate', case when jsonb_typeof(p_options -> 'validate') = 'boolean' then (p_options -> 'validate')::boolean else false end,
    'repair', case when jsonb_typeof(p_options -> 'repair') = 'boolean' then (p_options -> 'repair')::boolean else true end
  )
$$;

/** A uuid from text, or null when it is not one. */
create or replace function public.automation_uuid(p_text text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_text::uuid end
$$;

/** A worker's timestamp, or null when it cannot be read. */
create or replace function public.automation_timestamp(p_text text)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_text::timestamptz;
exception
  when others then return null;
end;
$$;

revoke execute on function public.automation_options(jsonb) from public, anon;
revoke execute on function public.automation_uuid(text) from public, anon;
revoke execute on function public.automation_timestamp(text) from public, anon;

/**
 * Running jobs whose worker went quiet (no ping for three minutes) or was
 * unpaired fail, with the input kept: the student can try again. A worker
 * pings every few seconds even while it works, so three minutes is a machine
 * that is gone, not a slow model.
 */
create or replace function public.automation_reap(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.automation_jobs j
     set status = 'failed',
         error = 'Çalıştırıcıyla bağlantı koptu, iş yarıda kaldı. Çalıştırıcı yeniden açıkken tekrar deneyebilirsin.',
         finished_at = now()
   where j.user_id = p_user
     and j.status = 'running'
     and not exists (
       select 1 from public.automation_workers w
        where w.id = j.worker_id
          and w.revoked_at is null
          and w.last_seen_at > now() - interval '3 minutes'
     );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.automation_reap(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Pairing a worker (the web).
-- ----------------------------------------------------------------------------

/** A token for a new worker, shown once; at most five machines at a time. */
create or replace function public.issue_automation_worker(p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_label text := left(btrim(regexp_replace(coalesce(p_label, ''), '[[:space:]]+', ' ', 'g')), 60);
  v_token text;
  v_id    uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if (select count(*) from public.automation_workers where user_id = v_user and revoked_at is null) >= 5 then
    raise exception 'En fazla 5 çalıştırıcı bağlanabilir. Önce listeden birini kaldır.' using errcode = '23514';
  end if;

  -- 244 random bits from two v4 UUIDs; only the hash is stored.
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.automation_workers (user_id, token_hash, label)
  values (v_user, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), coalesce(nullif(v_label, ''), 'Çalıştırıcı'))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token', v_token);
end;
$$;

revoke execute on function public.issue_automation_worker(text) from public, anon;
grant execute on function public.issue_automation_worker(text) to authenticated;

/** Unpairs a worker: its token stops working at once; what it was running fails. */
create or replace function public.revoke_automation_worker(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  update public.automation_workers
     set revoked_at = now()
   where id = p_id and user_id = v_user and revoked_at is null;
  if not found then
    raise exception 'Çalıştırıcı bulunamadı.' using errcode = 'P0002';
  end if;
  perform public.automation_reap(v_user);
end;
$$;

revoke execute on function public.revoke_automation_worker(uuid) from public, anon;
grant execute on function public.revoke_automation_worker(uuid) to authenticated;

/**
 * What the page's header shows: the paired workers and how long ago each was
 * heard from (by the database's clock, so a skewed laptop clock does not
 * matter), the default prompts of the one heard from last, and the queue.
 */
create or replace function public.automation_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform public.automation_reap(v_user);

  return jsonb_build_object(
    'now', now(),
    'workers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id,
               'label', w.label,
               'host', w.host,
               'info', w.info,
               'createdAt', w.created_at,
               'lastSeenAt', w.last_seen_at,
               'secondsAgo', case when w.last_seen_at is null then null
                                  else greatest(0, extract(epoch from now() - w.last_seen_at))::integer end,
               'stopped', w.stopped_at is not null
             ) order by w.last_seen_at desc nulls last, w.created_at desc)
        from public.automation_workers w
       where w.user_id = v_user and w.revoked_at is null
    ), '[]'::jsonb),
    'defaults', coalesce((
      select w.defaults
        from public.automation_workers w
       where w.user_id = v_user and w.revoked_at is null and w.defaults <> '{}'::jsonb
       order by w.last_seen_at desc nulls last
       limit 1
    ), '{}'::jsonb),
    'queued', (select count(*) from public.automation_jobs where user_id = v_user and status = 'queued'),
    'running', (select count(*) from public.automation_jobs where user_id = v_user and status = 'running')
  );
end;
$$;

revoke execute on function public.automation_overview() from public, anon;
grant execute on function public.automation_overview() to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Asking for work (the web).
-- ----------------------------------------------------------------------------

/** No more than 50 open requests a student: a loop, not a person, gets there. */
create or replace function public.automation_check_queue(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if (select count(*) from public.automation_jobs
       where user_id = p_user and status in ('queued', 'running')) >= 50 then
    raise exception 'Sırada çok fazla iş var (en fazla 50). Bitmelerini bekle ya da birkaçını iptal et.'
      using errcode = '23514';
  end if;
end;
$$;

revoke execute on function public.automation_check_queue(uuid) from public, anon, authenticated;

/**
 * An uploaded input of the caller in the automation bucket: {path, name,
 * bytes, ext}. Only what is really there counts, measured by storage.
 */
create or replace function public.automation_input_file(p_user uuid, p_path text, p_name text, p_exts text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_size bigint;
  v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')), 200);
  v_ext  text;
begin
  if p_path is null or p_path not like p_user::text || '/inputs/%' or p_path like '%..%' then
    raise exception 'Geçersiz dosya yolu.' using errcode = '22023';
  end if;
  v_ext := lower(substring(p_path from '\.([A-Za-z0-9]+)$'));
  if v_ext is null or not (v_ext = any(p_exts)) then
    raise exception 'Bu dosya türü kullanılamaz (%).', array_to_string(p_exts, ', ') using errcode = '22023';
  end if;
  select (o.metadata ->> 'size')::bigint into v_size
    from storage.objects o
   where o.bucket_id = 'automation' and o.name = p_path;
  if not found then
    raise exception 'Dosya henüz yüklenmemiş.' using errcode = '23503';
  end if;
  if v_name = '' then
    v_name := 'kaynak.' || v_ext;
  elsif lower(v_name) not like '%.' || v_ext then
    v_name := v_name || '.' || v_ext;
  end if;
  return jsonb_build_object('path', p_path, 'name', v_name, 'bytes', v_size, 'ext', v_ext);
end;
$$;

revoke execute on function public.automation_input_file(uuid, text, text, text[]) from public, anon, authenticated;

/** A PDF of the caller's library, as a job reads it: {id, name, bytes, pageCount}. */
create or replace function public.automation_library_pdf(p_user uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  select a.id, a.title, a.size_bytes, a.page_count, a.mime_type, a.kind
    into v_row
    from public.attachments a
   where a.id = p_id and a.user_id = p_user;
  if not found then
    raise exception 'Dosya bulunamadı.' using errcode = 'P0002';
  end if;
  if v_row.kind <> 'file' or v_row.mime_type <> 'application/pdf' then
    raise exception '“%” bir PDF değil; yalnızca PDF dosyaları kullanılabilir.', v_row.title using errcode = '22023';
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'name', case when lower(v_row.title) like '%.pdf' then v_row.title else v_row.title || '.pdf' end,
    'bytes', v_row.size_bytes,
    'pageCount', v_row.page_count
  );
end;
$$;

revoke execute on function public.automation_library_pdf(uuid, uuid) from public, anon, authenticated;

/** "51-80, 95, 100-": what examiner_5.py's sayfa aralığı accepts; it checks the numbers itself. */
create or replace function public.automation_pages(p_pages text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_pages text := btrim(coalesce(p_pages, ''));
begin
  if char_length(v_pages) > 100 or v_pages !~ '^[0-9 ,;-]*$' then
    raise exception 'Geçersiz sayfa aralığı: “%” (örnek: 51-80, 95, 100-)', left(v_pages, 40) using errcode = '22023';
  end if;
  return v_pages;
end;
$$;

revoke execute on function public.automation_pages(text) from public, anon;

/**
 * Clean a handwritten note: a PDF uploaded for it ({type: upload, path, name})
 * or one already in the library ({type: attachment, id}). The cleaned PDF
 * goes to p_course_id / p_topic_id in the library (both null: Genel).
 */
create or replace function public.queue_automation_note(
  p_input jsonb,
  p_title text default null,
  p_course_id uuid default null,
  p_topic_id uuid default null,
  p_options jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_input jsonb;
  v_file  jsonb;
  v_id    uuid;
begin
  perform public.automation_check_queue(v_user);

  case p_input ->> 'type'
    when 'upload' then
      v_file := public.automation_input_file(v_user, p_input ->> 'path', p_input ->> 'name', array['pdf']);
      v_input := jsonb_build_object('type', 'upload', 'path', v_file ->> 'path', 'name', v_file ->> 'name',
                                    'bytes', (v_file ->> 'bytes')::bigint);
    when 'attachment' then
      v_file := public.automation_library_pdf(v_user, public.automation_uuid(p_input ->> 'id'));
      v_input := jsonb_build_object('type', 'attachment', 'id', v_file ->> 'id', 'name', v_file ->> 'name',
                                    'bytes', (v_file ->> 'bytes')::bigint);
    else
      raise exception 'Bir PDF seç ya da yükle.' using errcode = '22023';
  end case;

  insert into public.automation_jobs (user_id, kind, title, course_id, topic_id, options, input)
  values (
    v_user, 'note',
    coalesce(nullif(btrim(coalesce(p_title, '')), ''), regexp_replace(v_input ->> 'name', '\.pdf$', '', 'i')),
    p_course_id, p_topic_id, public.automation_options(p_options), v_input
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.queue_automation_note(jsonb, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.queue_automation_note(jsonb, text, uuid, uuid, jsonb) to authenticated;

/**
 * Write an exam from one to twelve sources:
 *   {type: job, id}                    a cleaned note (its LaTeX source is read)
 *   {type: attachment, id, pages}      a PDF of the library (its text, those pages)
 *   {type: upload, path, name, pages}  a .pdf/.tex/.txt/.md uploaded for it
 * The exam prompt saved right now goes with the job, as the desktop app sent
 * the prompt it had saved when "Sınav oluştur" was pressed.
 */
create or replace function public.queue_automation_exam(
  p_sources jsonb,
  p_extra text default '',
  p_title text default null,
  p_course_id uuid default null,
  p_topic_id uuid default null,
  p_options jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_sources jsonb := '[]'::jsonb;
  v_source  jsonb;
  v_file    jsonb;
  v_job     record;
  v_extra   text := btrim(coalesce(p_extra, ''));
  v_prompt  text;
  v_first   text;
  v_count   integer;
  v_id      uuid;
begin
  perform public.automation_check_queue(v_user);

  if jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) = 0 then
    raise exception 'Önce en az bir kaynak ekle.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_sources);
  if v_count > 12 then
    raise exception 'Bir sınava en fazla 12 kaynak verilebilir.' using errcode = '22023';
  end if;
  if char_length(v_extra) > 4000 then
    raise exception 'Ek talimat en fazla 4000 karakter olabilir.' using errcode = '22023';
  end if;

  for v_source in select value from jsonb_array_elements(p_sources) loop
    case v_source ->> 'type'
      when 'job' then
        select j.id, j.title, j.output_tex_path into v_job
          from public.automation_jobs j
         where j.id = public.automation_uuid(v_source ->> 'id')
           and j.user_id = v_user and j.kind = 'note' and j.status = 'done';
        if not found then
          raise exception 'Temize çekilmiş not bulunamadı.' using errcode = 'P0002';
        end if;
        if v_job.output_tex_path is null then
          raise exception '“%” notunun LaTeX kaynağı yok.', v_job.title using errcode = 'P0002';
        end if;
        v_sources := v_sources || jsonb_build_array(jsonb_build_object(
          'type', 'job', 'id', v_job.id, 'name', v_job.title || '.tex', 'pages', ''));
      when 'attachment' then
        v_file := public.automation_library_pdf(v_user, public.automation_uuid(v_source ->> 'id'));
        v_sources := v_sources || jsonb_build_array(v_file || jsonb_build_object(
          'type', 'attachment', 'pages', public.automation_pages(v_source ->> 'pages')));
      when 'upload' then
        v_file := public.automation_input_file(v_user, v_source ->> 'path', v_source ->> 'name',
                                               array['pdf', 'tex', 'txt', 'md']);
        v_sources := v_sources || jsonb_build_array(jsonb_build_object(
          'type', 'upload', 'path', v_file ->> 'path', 'name', v_file ->> 'name',
          'bytes', (v_file ->> 'bytes')::bigint,
          'pages', case when v_file ->> 'ext' = 'pdf' then public.automation_pages(v_source ->> 'pages') else '' end));
      else
        raise exception 'Tanınmayan kaynak türü.' using errcode = '22023';
    end case;
  end loop;

  select s.exam_prompt into v_prompt from public.automation_settings s where s.user_id = v_user;
  v_first := regexp_replace(v_sources -> 0 ->> 'name', '\.(pdf|tex|txt|md)$', '', 'i');

  insert into public.automation_jobs (user_id, kind, title, course_id, topic_id, options, input)
  values (
    v_user, 'exam',
    coalesce(
      nullif(btrim(coalesce(p_title, '')), ''),
      'Sınav · ' || v_first || case when v_count > 1 then ' ve ' || (v_count - 1) || ' kaynak' else '' end
    ),
    p_course_id, p_topic_id, public.automation_options(p_options),
    jsonb_build_object('sources', v_sources, 'extra', v_extra, 'systemPrompt', v_prompt)
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.queue_automation_exam(jsonb, text, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.queue_automation_exam(jsonb, text, text, uuid, uuid, jsonb) to authenticated;

/** "AI ile değiştir": the prompt in the editor and what should change in it. */
create or replace function public.queue_automation_prompt(p_current text, p_request text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_current text := coalesce(p_current, '');
  v_request text := btrim(coalesce(p_request, ''));
  v_id      uuid;
begin
  perform public.automation_check_queue(v_user);
  if btrim(v_current) = '' or char_length(v_current) > 60000 then
    raise exception 'Düzenlenecek prompt boş ya da çok uzun (en fazla 60000 karakter).' using errcode = '22023';
  end if;
  if v_request = '' or char_length(v_request) > 4000 then
    raise exception 'Promptta neyi değiştirmek istediğini yaz (en fazla 4000 karakter).' using errcode = '22023';
  end if;
  insert into public.automation_jobs (user_id, kind, title, input)
  values (v_user, 'prompt', 'Prompt önerisi: ' || left(regexp_replace(v_request, '[[:space:]]+', ' ', 'g'), 120),
          jsonb_build_object('current', v_current, 'request', v_request))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.queue_automation_prompt(text, text) from public, anon;
grant execute on function public.queue_automation_prompt(text, text) to authenticated;

/**
 * A queued job is canceled at once; a running one is asked to stop and stops
 * at its next step (a model call under way is not cut). Answers the status.
 */
create or replace function public.cancel_automation_job(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_status text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select status into v_status from public.automation_jobs where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'İş bulunamadı.' using errcode = 'P0002';
  end if;
  if v_status = 'queued' then
    update public.automation_jobs set status = 'canceled', finished_at = now() where id = p_id;
    return 'canceled';
  elsif v_status = 'running' then
    update public.automation_jobs set cancel_requested = true where id = p_id;
    return 'running';
  end if;
  return v_status;
end;
$$;

revoke execute on function public.cancel_automation_job(uuid) from public, anon;
grant execute on function public.cancel_automation_job(uuid) to authenticated;

/** A failed or canceled job back in the queue — while what it reads is still there. */
create or replace function public.retry_automation_job(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_job  record;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select j.id, j.status, j.kind, j.input into v_job
    from public.automation_jobs j where j.id = p_id and j.user_id = v_user for update;
  if not found then
    raise exception 'İş bulunamadı.' using errcode = 'P0002';
  end if;
  if v_job.status not in ('failed', 'canceled') then
    raise exception 'Yalnızca başarısız ya da iptal edilmiş bir iş yeniden denenebilir.' using errcode = '22023';
  end if;
  perform public.automation_check_queue(v_user);

  if v_job.kind = 'note' and v_job.input ->> 'type' = 'upload'
     and not exists (select 1 from storage.objects o
                      where o.bucket_id = 'automation' and o.name = v_job.input ->> 'path') then
    raise exception 'Notun PDF’i artık yok; yeniden yükle.' using errcode = 'P0002';
  end if;
  if v_job.kind = 'note' and v_job.input ->> 'type' = 'attachment'
     and not exists (select 1 from public.attachments a
                      where a.id = public.automation_uuid(v_job.input ->> 'id') and a.user_id = v_user) then
    raise exception 'Notun PDF’i kütüphanede artık yok.' using errcode = 'P0002';
  end if;

  update public.automation_jobs
     set status = 'queued', error = null, result = null, progress = null, worker_id = null,
         started_at = null, finished_at = null, cancel_requested = false
   where id = p_id;
end;
$$;

revoke execute on function public.retry_automation_job(uuid) from public, anon;
grant execute on function public.retry_automation_job(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 10. The worker's side. sync.py calls the two RPCs below through PostgREST
--     with the project's anon key and its own token; the token is checked
--     here, on every call. Everything else goes through the Edge Function.
-- ----------------------------------------------------------------------------

/** The worker a token belongs to, or an error that sync.py shows as it is. */
create or replace function public.automation_worker_of(p_token text)
returns public.automation_workers
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_worker public.automation_workers;
begin
  if p_token is not null and p_token ~ '^[0-9a-f]{64}$' then
    select * into v_worker
      from public.automation_workers w
     where w.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
       and w.revoked_at is null;
    if found then
      return v_worker;
    end if;
  end if;
  raise exception 'Çalıştırıcı bağlantısı geçersiz ya da kaldırılmış. Sitede Not otomasyonu → Çalıştırıcı bağla ile yeni bir anahtar al.'
    using errcode = '28000';
end;
$$;

revoke execute on function public.automation_worker_of(text) from public, anon, authenticated;
grant execute on function public.automation_worker_of(text) to service_role;

/**
 * What a worker's ping and log calls answer: queued work by kind, jobs to
 * stop, and the jobs the site thinks are running on it — one it does not
 * know (a claim whose answer was lost on the way) it ends itself.
 */
create or replace function public.automation_worker_state(p_worker uuid, p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'queued', coalesce((
      select jsonb_object_agg(q.kind, q.n)
        from (select kind, count(*) as n from public.automation_jobs
               where user_id = p_user and status = 'queued' group by kind) q
    ), '{}'::jsonb),
    'cancel', coalesce((
      select jsonb_agg(j.id)
        from public.automation_jobs j
       where j.worker_id = p_worker and j.status = 'running' and j.cancel_requested
    ), '[]'::jsonb),
    'running', coalesce((
      select jsonb_agg(j.id)
        from public.automation_jobs j
       where j.worker_id = p_worker and j.status = 'running'
    ), '[]'::jsonb),
    'now', now()
  )
$$;

revoke execute on function public.automation_worker_state(uuid, uuid) from public, anon, authenticated;

/**
 * Every few seconds: "I am here" — and, at start (p_startup), what the
 * machine can do and its default prompts.
 *
 * One process holds a token at a time (p_instance, a random id sync.py
 * draws at start). Two processes on one token would each think the other's
 * jobs were lost, so a second one starting while the first still pings (the
 * last 20 seconds) is refused, and one that was replaced hears it on its
 * next ping and stops. A process that starts after the old one is gone fails
 * what that one left running: the work died with it. A ping without an
 * instance (sync.py --check) only looks. p_stop is a clean exit's goodbye:
 * the token is free for the next start, and the worker shows offline at once.
 */
create or replace function public.automation_worker_ping(
  p_token text,
  p_info jsonb default null,
  p_defaults jsonb default null,
  p_host text default null,
  p_startup boolean default false,
  p_instance text default null,
  p_stop boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker   public.automation_workers := public.automation_worker_of(p_token);
  v_instance text := left(nullif(btrim(coalesce(p_instance, '')), ''), 64);
begin
  if v_instance is not null then
    if p_startup then
      if v_worker.instance is not null and v_worker.instance <> v_instance
         and v_worker.last_seen_at > now() - interval '20 seconds' then
        raise exception 'Bu çalıştırıcı anahtarı şu anda başka bir sync.py tarafından kullanılıyor. Önce onu kapat (ya da bu makine için sitede yeni bir anahtar al).'
          using errcode = '55006';
      end if;
      update public.automation_jobs
         set status = 'failed',
             error = 'Çalıştırıcı yeniden başladı, iş yarıda kaldı. Tekrar deneyebilirsin.',
             finished_at = now()
       where worker_id = v_worker.id and status = 'running';
    elsif v_worker.instance is distinct from v_instance then
      raise exception 'Bu çalıştırıcı anahtarını artık başka bir sync.py kullanıyor; bu kopya duruyor.'
        using errcode = '55006';
    elsif p_stop then
      update public.automation_workers
         set instance = null, stopped_at = now(), last_seen_at = now()
       where id = v_worker.id;
      return jsonb_build_object('workerId', v_worker.id, 'stopped', true);
    end if;
  end if;

  update public.automation_workers
     set last_seen_at = now(),
         instance = coalesce(v_instance, instance),
         stopped_at = case when v_instance is not null then null else stopped_at end,
         info = case when jsonb_typeof(p_info) = 'object' and pg_column_size(p_info) <= 16384 then p_info else info end,
         defaults = case when jsonb_typeof(p_defaults) = 'object' and pg_column_size(p_defaults) <= 262144
                         then p_defaults else defaults end,
         host = coalesce(left(nullif(btrim(coalesce(p_host, '')), ''), 120), host)
   where id = v_worker.id;
  perform public.automation_reap(v_worker.user_id);

  return jsonb_build_object(
    'workerId', v_worker.id,
    'label', v_worker.label,
    'account', (select u.email from auth.users u where u.id = v_worker.user_id)
  ) || public.automation_worker_state(v_worker.id, v_worker.user_id);
end;
$$;

revoke execute on function public.automation_worker_ping(text, jsonb, jsonb, text, boolean, text, boolean) from public;
grant execute on function public.automation_worker_ping(text, jsonb, jsonb, text, boolean, text, boolean) to anon, authenticated, service_role;

/**
 * Up to 500 log lines at a time: [{job, source, level, message, at, step,
 * total}]. A line names a job of the worker's own student or none (the
 * worker's start, a Drive round). A step line moves its job's progress.
 */
create or replace function public.automation_worker_log(p_token text, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker public.automation_workers := public.automation_worker_of(p_token);
begin
  if jsonb_typeof(p_lines) <> 'array' then
    raise exception 'p_lines must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 500 then
    raise exception 'En fazla 500 log satırı birden gönderilebilir.' using errcode = '22023';
  end if;

  update public.automation_workers set last_seen_at = now() where id = v_worker.id;

  with lines as (
    select l.ordinality as n,
           j.id as job_id,
           case when l.value ->> 'source' in ('sync', 'main', 'examiner') then l.value ->> 'source' else 'sync' end as source,
           case when l.value ->> 'level' in ('info', 'ok', 'warn', 'error', 'fix', 'step', 'header', 'sub')
                then l.value ->> 'level' else 'info' end as level,
           left(coalesce(l.value ->> 'message', ''), 4000) as message,
           least(coalesce(public.automation_timestamp(l.value ->> 'at'), now()), now() + interval '1 minute') as at,
           l.value as raw
      from jsonb_array_elements(p_lines) with ordinality l
      left join public.automation_jobs j
        on j.id = public.automation_uuid(l.value ->> 'job') and j.user_id = v_worker.user_id
  ),
  -- Runs to completion whether or not the update below reads it.
  inserted as (
    insert into public.automation_logs (user_id, job_id, worker_id, source, level, message, at)
    select v_worker.user_id, job_id, v_worker.id, source, level, message, at
      from lines
     order by n
  ),
  steps as (
    select distinct on (job_id)
           job_id,
           jsonb_build_object(
             'step', case when jsonb_typeof(raw -> 'step') = 'number' then (raw ->> 'step')::numeric::integer end,
             'total', case when jsonb_typeof(raw -> 'total') = 'number' then (raw ->> 'total')::numeric::integer end,
             'label', left(regexp_replace(message, '^\[\d+/\d+\]\s*', ''), 300),
             'at', at
           ) as progress
      from lines
     where level = 'step' and job_id is not null
     order by job_id, n desc
  )
  update public.automation_jobs j
     set progress = s.progress
    from steps s
   where j.id = s.job_id and j.status = 'running';

  return public.automation_worker_state(v_worker.id, v_worker.user_id);
end;
$$;

revoke execute on function public.automation_worker_log(text, jsonb) from public;
grant execute on function public.automation_worker_log(text, jsonb) to anon, authenticated, service_role;

/**
 * The oldest queued job of the worker's student among p_kinds, now running
 * on that worker; null when there is none. Called by the Edge Function, which
 * then hands the worker its download links.
 */
create or replace function public.automation_claim_job(p_worker uuid, p_kinds text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_id   uuid;
begin
  select w.user_id into v_user from public.automation_workers w where w.id = p_worker and w.revoked_at is null;
  if not found then
    return null;
  end if;
  select j.id into v_id
    from public.automation_jobs j
   where j.user_id = v_user and j.status = 'queued' and j.kind = any(p_kinds)
   order by j.created_at
   limit 1
   for update skip locked;
  if v_id is null then
    return null;
  end if;
  update public.automation_jobs
     set status = 'running', worker_id = p_worker, started_at = now(), finished_at = null,
         attempts = attempts + 1, progress = null, error = null, result = null, cancel_requested = false
   where id = v_id;
  update public.automation_workers set last_seen_at = now() where id = p_worker;
  return v_id;
end;
$$;

revoke execute on function public.automation_claim_job(uuid, text[]) from public, anon, authenticated;
grant execute on function public.automation_claim_job(uuid, text[]) to service_role;

-- ----------------------------------------------------------------------------
-- 11. Logs keep for thirty days.
-- ----------------------------------------------------------------------------
create or replace function public.prune_automation_logs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.automation_logs where created_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.prune_automation_logs() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('automation-logs-prune', '53 4 * * *', 'select public.prune_automation_logs()');
  end if;
exception
  when others then raise notice 'automation-logs-prune zamanlanamadı: %', sqlerrm;
end
$$;
