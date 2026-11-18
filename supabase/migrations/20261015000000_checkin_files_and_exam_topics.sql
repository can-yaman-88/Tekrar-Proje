-- =============================================================================
-- 1. A file attached to a daily check-in is kept where it belongs.
--
--    The homework PDF sent with tonight's report, the photo of the solutions,
--    last week's slides: the report already says which task or topic each one
--    is about, and the student should not have to attach it a second time on
--    the task's screen. The check-in's own copy stays with the check-in; what
--    the task and the topic get is an ordinary attachment of their own — it
--    can be renamed, shared or deleted like any other, and it counts against
--    the student's space like any other.
--
--    The Edge Function copies the file into the attachments bucket (storage
--    cannot be written from SQL) and records the rows here, after the
--    transaction that applies the report, as every side record is.
--
--    Undoing the report does not take the files back: the student added them,
--    and nothing the student added goes with an automatic clean-up. A task the
--    undo removes lets go of its file, which stays with the topic.
--
-- 2. The topics an exam covers can be set by hand.
--
--    Until now only the syllabus and a sentence in a report could link them,
--    while the exam screen sent the student to a course page that had no way
--    to do it. An exam added by hand covered nothing: no readiness, no sprint.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1a. Where a kept copy came from: the check-in file, while that still exists.
-- ---------------------------------------------------------------------------
alter table public.attachments
  add column checkin_attachment_id uuid,
  add constraint attachments_checkin_attachment_fk
    foreign key (checkin_attachment_id, user_id)
    references public.daily_log_attachments (id, user_id)
    on delete set null (checkin_attachment_id);

create index attachments_checkin_attachment_idx
  on public.attachments (checkin_attachment_id)
  where checkin_attachment_id is not null;

comment on column public.attachments.checkin_attachment_id is
  'The daily check-in file this attachment was kept from; null for one added by hand or once the check-in is deleted.';

-- The row's origin is a fact, like its file: it may only be let go of.
create or replace function public.attachments_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic uuid;
  v_size  bigint;
  v_mime  text;
begin
  if tg_op = 'UPDATE' then
    -- Only the name (and a link's address) is the student's to change; the
    -- task link may only be let go of, which is what deleting the task does.
    if new.user_id is distinct from old.user_id
       or new.kind is distinct from old.kind
       or new.storage_path is distinct from old.storage_path
       or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes
       or new.created_at is distinct from old.created_at
       or (new.task_id is distinct from old.task_id and new.task_id is not null)
       or (new.checkin_attachment_id is distinct from old.checkin_attachment_id
           and new.checkin_attachment_id is not null) then
      raise exception 'Bir ekin yalnızca adı ya da bağlantısı değiştirilebilir.' using errcode = '23514';
    end if;
    new.updated_at := now();
  end if;

  -- A task's attachment sits on that task's topic, whatever the phone sent.
  if new.task_id is not null then
    select t.topic_id into v_topic
      from public.tasks t
     where t.id = new.task_id and t.user_id = new.user_id;
    if not found then
      raise exception 'task % not found', new.task_id using errcode = '23503';
    end if;
    new.topic_id := v_topic;
  end if;

  if tg_op = 'INSERT' then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));

    if new.kind = 'file' then
      select (o.metadata ->> 'size')::bigint, split_part(o.metadata ->> 'mimetype', ';', 1)
        into v_size, v_mime
        from storage.objects o
       where o.bucket_id = 'attachments' and o.name = new.storage_path;
      if not found then
        raise exception 'Dosya henüz yüklenmemiş.' using errcode = '23503';
      end if;
      -- What storage measured wins over what the phone said.
      if v_size is not null then
        new.size_bytes := least(v_size, 2147483647)::integer;
      end if;
      if nullif(v_mime, '') is not null then
        new.mime_type := lower(v_mime);
      end if;
    end if;

    if new.task_id is not null
       and (select count(*) from public.attachments a
             where a.task_id = new.task_id and a.user_id = new.user_id) >= 30 then
      raise exception 'Bir göreve en fazla 30 ek eklenebilir.' using errcode = '23514';
    end if;
    if (select count(*) from public.attachments a
         where a.topic_id = new.topic_id and a.user_id = new.user_id) >= 200 then
      raise exception 'Bir konuya en fazla 200 ek eklenebilir.' using errcode = '23514';
    end if;
  elsif new.title is distinct from old.title then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1b. Recording the kept copies.
--
-- One filing per copy: the Edge Function has already put the file at
-- storage_path. A filing that cannot be kept — the task or the topic is full,
-- the upload did not land — is skipped on its own; the others are kept. A
-- task the same report removed lets the file fall back to its topic. A retry
-- finds the copy already there and adds nothing.
-- ---------------------------------------------------------------------------
create or replace function public.file_checkin_attachments(
  p_user_id      uuid,
  p_daily_log_id uuid,
  p_filings      jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_log    record;
  v_filing record;
  v_task   uuid;
  v_filed  uuid[] := '{}';
  v_had    uuid[] := '{}';
begin
  select status, reverted_at into v_log
    from public.daily_logs
   where id = p_daily_log_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log.status <> 'succeeded' or v_log.reverted_at is not null then
    raise exception 'daily_log % is not an open, processed check-in', p_daily_log_id
      using errcode = '55000';
  end if;

  for v_filing in
    select f.id, f.task_id, f.topic_id, f.storage_path, f.title,
           d.id as source_id, d.original_filename, d.mime_type, d.size_bytes
      from jsonb_to_recordset(coalesce(p_filings, '[]'::jsonb)) as f(
             id uuid, checkin_attachment_id uuid, task_id uuid, topic_id uuid, storage_path text, title text)
      join public.daily_log_attachments d
        on d.id = f.checkin_attachment_id and d.user_id = p_user_id and d.daily_log_id = p_daily_log_id
  loop
    select t.id into v_task
      from public.tasks t
     where t.id = v_filing.task_id and t.user_id = p_user_id;

    if exists (
      select 1 from public.attachments a
       where a.user_id = p_user_id
         and a.checkin_attachment_id = v_filing.source_id
         and (a.task_id = v_task or (v_task is null and a.task_id is null and a.topic_id = v_filing.topic_id))
    ) then
      v_had := v_had || v_filing.id;
      continue;
    end if;

    begin
      insert into public.attachments
        (id, user_id, topic_id, task_id, kind, title, storage_path, mime_type, size_bytes, checkin_attachment_id)
      values (
        v_filing.id, p_user_id, v_filing.topic_id, v_task, 'file',
        left(coalesce(nullif(btrim(v_filing.title), ''), v_filing.original_filename), 200),
        v_filing.storage_path, v_filing.mime_type, v_filing.size_bytes, v_filing.source_id
      );
      v_filed := v_filed || v_filing.id;
    exception
      when others then
        raise warning 'check-in file % not kept: %', v_filing.source_id, sqlerrm;
    end;
  end loop;

  -- already_ids: filings whose copy was there before; their new file is not needed.
  return jsonb_build_object('filed_ids', to_jsonb(v_filed), 'already_ids', to_jsonb(v_had));
end;
$$;

comment on function public.file_checkin_attachments(uuid, uuid, jsonb) is
  'Keeps copies of a processed check-in''s files on the tasks and topics they belong to; returns the ids it kept and those already kept.';

revoke execute on function public.file_checkin_attachments(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.file_checkin_attachments(uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 1c. A check-in file already kept on the same list is not listed twice: its
-- copy is the one the student works with (renamed, shared, deleted).
-- ---------------------------------------------------------------------------
create or replace function public.task_materials(p_task_id uuid)
returns table (
  id           uuid,
  kind         public.attachment_kind,
  title        text,
  url          text,
  bucket       text,
  storage_path text,
  mime_type    text,
  size_bytes   integer,
  created_at   timestamptz,
  relation     text,
  task_id      uuid,
  task_title   text,
  editable     boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select t.id, t.topic_id, t.parent_task_id, t.source, t.origin_daily_log_id
      from public.tasks t
     where t.id = p_task_id
  ),
  family as (
    select t.id
      from public.tasks t, me
     where t.id <> me.id
       and (t.id = me.parent_task_id
            or t.parent_task_id = me.id
            or (me.parent_task_id is not null and t.parent_task_id = me.parent_task_id))
  ),
  listed as (
    select a.id, a.kind, a.title, a.url,
           case when a.kind = 'file' then 'attachments' end as bucket,
           a.storage_path, a.mime_type, a.size_bytes, a.created_at,
           case
             when a.task_id = me.id then 'task'
             when a.task_id in (select f.id from family f) then 'group'
             else 'topic'
           end as relation,
           a.task_id, owner_task.title as task_title, true as editable, a.checkin_attachment_id
      from me
      join public.attachments a
        on a.task_id = me.id
        or a.task_id in (select f.id from family f)
        or a.topic_id = me.topic_id
      left join public.tasks owner_task on owner_task.id = a.task_id
  ),
  sources as (
    select d.id, 'file'::public.attachment_kind as kind, d.original_filename as title, null::text as url,
           'checkin-attachments' as bucket, d.storage_path, d.mime_type, d.size_bytes, d.created_at,
           'source' as relation, null::uuid as task_id, null::text as task_title, false as editable,
           null::uuid as checkin_attachment_id
      from me
      join public.daily_log_attachments d on d.daily_log_id = me.origin_daily_log_id
     where me.source = 'ai_attachment'
       and not exists (select 1 from listed l where l.checkin_attachment_id = d.id)
  )
  select l.id, l.kind, l.title, l.url, l.bucket, l.storage_path, l.mime_type, l.size_bytes,
         l.created_at, l.relation, l.task_id, l.task_title, l.editable
    from (select * from listed union all select * from sources) l
   order by case l.relation when 'task' then 0 when 'group' then 1 when 'source' then 2 else 3 end,
            l.created_at desc
$$;

create or replace function public.topic_materials(p_topic_id uuid)
returns table (
  id           uuid,
  kind         public.attachment_kind,
  title        text,
  url          text,
  bucket       text,
  storage_path text,
  mime_type    text,
  size_bytes   integer,
  created_at   timestamptz,
  relation     text,
  task_id      uuid,
  task_title   text,
  editable     boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with listed as (
    select a.id, a.kind, a.title, a.url,
           case when a.kind = 'file' then 'attachments' end as bucket,
           a.storage_path, a.mime_type, a.size_bytes, a.created_at,
           case when a.task_id is null then 'topic' else 'task' end as relation,
           a.task_id, t.title as task_title, true as editable
      from public.attachments a
      left join public.tasks t on t.id = a.task_id
     where a.topic_id = p_topic_id
    union all
    select s.* from (
      select distinct on (d.id)
             d.id, 'file'::public.attachment_kind as kind, d.original_filename as title, null::text as url,
             'checkin-attachments' as bucket, d.storage_path, d.mime_type, d.size_bytes, d.created_at,
             'source' as relation, t.id as task_id, t.title as task_title, false as editable
        from public.tasks t
        join public.daily_log_attachments d on d.daily_log_id = t.origin_daily_log_id
       where t.topic_id = p_topic_id and t.source = 'ai_attachment'
         and not exists (
           select 1 from public.attachments a
            where a.checkin_attachment_id = d.id and a.topic_id = p_topic_id
         )
       order by d.id, t.created_at
    ) s
  )
  select l.id, l.kind, l.title, l.url, l.bucket, l.storage_path, l.mime_type, l.size_bytes,
         l.created_at, l.relation, l.task_id, l.task_title, l.editable
    from listed l
   order by case l.relation when 'source' then 1 else 0 end, l.created_at desc
$$;

-- ---------------------------------------------------------------------------
-- 2. The topics an exam covers, set by hand: the whole list at once.
--
-- Only topics of the exam's own course: the screen offers no others, and a
-- topic of another course on an exam would be planned against the wrong date.
-- Runs as the caller: RLS decides what exists.
-- ---------------------------------------------------------------------------
create or replace function public.set_exam_topics(p_exam_id uuid, p_topic_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_course uuid;
  v_asked  integer;
  v_wanted uuid[];
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select e.course_id into v_course
    from public.exams e
   where e.id = p_exam_id and e.user_id = v_user;
  if not found then
    raise exception 'exam % not found', p_exam_id using errcode = 'P0002';
  end if;

  select count(distinct x) into v_asked from unnest(coalesce(p_topic_ids, '{}'::uuid[])) as x;
  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_wanted
    from public.topics t
   where t.id = any(coalesce(p_topic_ids, '{}'::uuid[]))
     and t.user_id = v_user
     and t.course_id = v_course;
  if cardinality(v_wanted) <> v_asked then
    raise exception 'Seçilen konulardan biri bu sınavın dersine ait değil.' using errcode = '23503';
  end if;

  delete from public.exam_topics et
   where et.exam_id = p_exam_id and et.user_id = v_user
     and et.topic_id <> all(v_wanted);

  insert into public.exam_topics (exam_id, topic_id, user_id)
  select p_exam_id, w, v_user from unnest(v_wanted) as w
  on conflict (exam_id, topic_id) do nothing;

  return cardinality(v_wanted);
end;
$$;

comment on function public.set_exam_topics(uuid, uuid[]) is
  'Replaces the list of topics an exam covers with the given topics of its own course.';

revoke execute on function public.set_exam_topics(uuid, uuid[]) from public, anon;
grant execute on function public.set_exam_topics(uuid, uuid[]) to authenticated;
