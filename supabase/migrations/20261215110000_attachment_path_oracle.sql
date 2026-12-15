-- =============================================================================
-- Security R-11: attachments_prepare looked a file up in storage before the
-- path_owned check ran, so "not uploaded yet" (23503) against "not yours"
-- (23514) told a student whether another student's file existed, and the
-- copied mime type could leak too. The trigger now refuses a path outside the
-- caller's folder first, with the same answer as the check constraint.
-- Same body as 20261205000300 otherwise.
-- =============================================================================

create or replace function public.attachments_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic  uuid;
  v_course uuid;
  v_size   bigint;
  v_mime   text;
begin
  if tg_op = 'UPDATE' then
    -- The file itself and where it came from are facts; its name, place,
    -- kind and marks are the student's.
    if new.user_id is distinct from old.user_id
       or new.kind is distinct from old.kind
       or new.storage_path is distinct from old.storage_path
       or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes
       or new.created_at is distinct from old.created_at
       or new.origin is distinct from old.origin
       -- A school file waits in the library until its homework exists, then
       -- joins that task once (Okul radarı, lms_events).
       or (new.task_id is distinct from old.task_id and new.task_id is not null
           and not (old.task_id is null and old.origin = 'lms'))
       or (new.mistake_id is distinct from old.mistake_id and new.mistake_id is not null)
       or (new.checkin_attachment_id is distinct from old.checkin_attachment_id
           and new.checkin_attachment_id is not null) then
      raise exception 'Bir ekin dosyası değiştirilemez; adı, yeri, türü ve işaretleri değiştirilebilir.' using errcode = '23514';
    end if;
    new.updated_at := now();
    -- Moved by hand off the entry's topic: it is no longer the entry's. (A
    -- topic that changes course takes its files along; that keeps them.)
    if new.mistake_id is not null and new.topic_id is distinct from old.topic_id then
      new.mistake_id := null;
    end if;
  end if;

  -- An entry's file sits on the entry's topic, whatever the client sent.
  if tg_op = 'INSERT' and new.mistake_id is not null then
    select m.topic_id into v_topic
      from public.topic_mistakes m
     where m.id = new.mistake_id and m.user_id = new.user_id;
    if not found then
      raise exception 'mistake % not found', new.mistake_id using errcode = '23503';
    end if;
    new.topic_id := v_topic;
    new.task_id := null;
  end if;

  -- A task's attachment sits on that task's topic — unless the student moved
  -- it somewhere else by hand: then it lets go of the task.
  if new.task_id is not null then
    select t.topic_id into v_topic
      from public.tasks t
     where t.id = new.task_id and t.user_id = new.user_id;
    if not found then
      raise exception 'task % not found', new.task_id using errcode = '23503';
    end if;
    if tg_op = 'UPDATE'
       and new.topic_id is distinct from old.topic_id
       and new.topic_id is distinct from v_topic then
      new.task_id := null;
    else
      new.topic_id := v_topic;
    end if;
  end if;

  -- An exam's file belongs to the same student and carries the exam's course
  -- when neither topic nor course was specified.
  if new.exam_id is not null then
    select e.course_id into v_course
      from public.exams e
     where e.id = new.exam_id and e.user_id = new.user_id;
    if not found then
      raise exception 'exam % not found', new.exam_id using errcode = '23503';
    end if;
    if new.topic_id is null and new.course_id is null then
      new.course_id := v_course;
    end if;
  end if;

  -- A topic's file carries the topic's course, whatever the client sent.
  if new.topic_id is not null then
    select t.course_id into v_course
      from public.topics t
     where t.id = new.topic_id and t.user_id = new.user_id;
    if not found then
      raise exception 'topic % not found', new.topic_id using errcode = '23503';
    end if;
    new.course_id := v_course;
  end if;

  if new.category = 'auto' then
    new.category := public.guess_attachment_category(new.title, new.mime_type, new.url);
  end if;

  if tg_op = 'INSERT' then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
    if new.checkin_attachment_id is not null then
      new.origin := 'checkin';
    end if;

    if new.kind = 'file' then
      -- Security R-11: another student's path is refused before storage is
      -- looked at, so the answer never says whether their file exists.
      if new.storage_path is null or new.storage_path not like new.user_id::text || '/%' then
        raise exception 'Dosya yolu bu hesabın klasöründe değil.' using errcode = '23514';
      end if;
      select (o.metadata ->> 'size')::bigint, split_part(o.metadata ->> 'mimetype', ';', 1)
        into v_size, v_mime
        from storage.objects o
       where o.bucket_id = 'attachments' and o.name = new.storage_path;
      if not found then
        raise exception 'Dosya henüz yüklenmemiş.' using errcode = '23503';
      end if;
      -- What storage measured wins over what the device said.
      if v_size is not null then
        new.size_bytes := least(v_size, 2147483647)::integer;
      end if;
      if nullif(v_mime, '') is not null then
        new.mime_type := lower(v_mime);
      end if;
    end if;

    if new.mistake_id is not null
       and (select count(*) from public.attachments a
             where a.mistake_id = new.mistake_id and a.user_id = new.user_id) >= 20 then
      raise exception 'Bir hata maddesine en fazla 20 ek eklenebilir.' using errcode = '23514';
    end if;
    if new.task_id is not null
       and (select count(*) from public.attachments a
             where a.task_id = new.task_id and a.user_id = new.user_id) >= 30 then
      raise exception 'Bir göreve en fazla 30 ek eklenebilir.' using errcode = '23514';
    end if;
    if new.topic_id is not null
       and (select count(*) from public.attachments a
             where a.topic_id = new.topic_id and a.user_id = new.user_id) >= 200 then
      raise exception 'Bir konuya en fazla 200 ek eklenebilir.' using errcode = '23514';
    end if;
    if (select count(*) from public.attachments a where a.user_id = new.user_id) >= 3000 then
      raise exception 'En fazla 3000 dosya tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
    end if;
  elsif new.title is distinct from old.title then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  end if;

  return new;
end;
$$;
