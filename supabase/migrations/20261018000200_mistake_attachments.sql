-- =============================================================================
-- A mistake-book entry can carry files.
--
-- "Integrating factor'ü yanlış seçiyorum" is half the story; the other half is
-- the photo of the problem it went wrong on, or the page of notes that finally
-- explained it. The web app's "Geçen sefer takıldığın yerler" opens each entry
-- with its files under it, and the student can add more.
--
--   attachments.mistake_id   the entry a file belongs to. Such a file sits on
--                            the entry's topic, so it is also one of the
--                            topic's files (library, task and topic screens).
--                            The entry may go — a deleted entry lets go of its
--                            files, which stay with the topic — and a file the
--                            student moves off that topic lets go of the entry.
-- =============================================================================

alter table public.attachments
  add column mistake_id uuid;

alter table public.attachments
  add constraint attachments_mistake_fk
    foreign key (mistake_id, user_id) references public.topic_mistakes (id, user_id)
    on delete set null (mistake_id);

create index attachments_mistake_idx on public.attachments (mistake_id) where mistake_id is not null;

comment on column public.attachments.mistake_id is
  'The mistake-book entry the file belongs to (a photo of the problem, a page of notes); it sits on that entry''s topic.';

-- ----------------------------------------------------------------------------
-- The row's rules, as 20261018000000_file_library left them, plus the entry's.
-- ----------------------------------------------------------------------------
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
       or (new.task_id is distinct from old.task_id and new.task_id is not null)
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
