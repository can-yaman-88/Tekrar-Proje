-- =============================================================================
-- The file library: every PDF, photo and link the student kept, in one place.
--
-- Attachments were reachable only through the task or the topic they were
-- added to; with dozens of them, last year's midterm or the formula sheet is
-- hard to find again. The web app's "Dosyalar" page lists them all, in
-- folders by course and topic, and searches inside them. What it needs here:
--
--   attachments.course_id      a file may belong to a course without a topic
--                              (a past exam covering half the term, the
--                              course's formula sheet), or to nothing at all
--                              ("Genel"). A topic's file always carries its
--                              topic's course, kept in step by the trigger.
--   attachments.category       what the file is — lecture notes, an exam, a
--                              homework, a solution, a summary, a reading —
--                              guessed from its name when nobody says ('auto').
--   attachments.no_handwriting the student's word that a PDF holds no
--                              handwriting: its text layer is all there is, so
--                              the assistant reads that layer and never pays a
--                              vision model to scan it.
--   attachments.starred_at     pinned to the top of the library.
--   attachments.origin         how it came: uploaded, kept from a check-in,
--                              filed from the chat, or written by the assistant.
--   attachments.content_sha256 the file's fingerprint, once it has been read,
--   attachments.page_count     and its pages — written by the Edge Function.
--   file_texts                 what was read out of a file, by fingerprint: its
--                              text layer (free) and, for handwriting, a scan
--                              made once by a vision model and then reused —
--                              by the next question, by a copy of the same
--                              file, by search.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Folding text for search: case and Turkish letters do not matter.
--    One character in, one character out, so a position found in the folded
--    text is the same position in the original.
-- ----------------------------------------------------------------------------
create or replace function public.fold_tr(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(translate(coalesce(p_text, ''), 'İIıÇĞÖŞÜÂÎÛçğöşüâîû', 'iiicgosuaiucgosuaiu'))
$$;

comment on function public.fold_tr(text) is
  'Lower case with Turkish letters folded to ASCII (ı→i, ş→s…), length preserved: for search.';

-- ----------------------------------------------------------------------------
-- 2. What a file is, from its name — the same rules as the web app's
--    guessCategory (web/src/entities/attachment/domain/category.ts).
-- ----------------------------------------------------------------------------
create or replace function public.guess_attachment_category(p_title text, p_mime text, p_url text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  with t as (select public.fold_tr(p_title) || ' ' || public.fold_tr(p_url) as s)
  select case
    when s ~ '(vize|final|butunleme|sinav|midterm|quiz|exam|cikmis|ara sinav|\mmt ?[12]\M|yoklama)' then 'exam'
    when s ~ '(cozum|solution|cevap anahtari|answer key|cevaplar|answers|\mkey\M)' then 'solution'
    when s ~ '(odev|homework|\mhw ?[0-9]|assignment|problem set|pset|alistirma|calisma kagidi|worksheet|sorular|\msoru)' then 'homework'
    when s ~ '(ozet|formul|summary|cheat ?sheet|kopya)' then 'summary'
    when s ~ '(slayt|slide|ders notu|notlar|lecture|\mhafta|\mweek|bolum|chapter|sunum|anlatim|tahta|youtube|youtu\.be)' then 'lecture'
    when s ~ '(kitap|book|makale|article|paper|kaynak|textbook)' then 'reading'
    else 'other'
  end
  from t
$$;

-- ----------------------------------------------------------------------------
-- 3. The new columns.
-- ----------------------------------------------------------------------------
alter table public.attachments
  alter column topic_id drop not null,
  add column course_id uuid,
  add column category text not null default 'other',
  add column no_handwriting boolean not null default false,
  add column starred_at timestamptz,
  add column origin text not null default 'upload',
  add column content_sha256 text,
  add column page_count integer;

alter table public.attachments
  add constraint attachments_course_fk
    foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade,
  add constraint attachments_task_needs_topic check (task_id is null or topic_id is not null),
  add constraint attachments_category_check
    check (category in ('lecture', 'exam', 'homework', 'solution', 'summary', 'reading', 'other')),
  add constraint attachments_origin_check
    check (origin in ('upload', 'checkin', 'assistant_file', 'assistant_doc')),
  add constraint attachments_sha256_shape check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  add constraint attachments_page_count_range check (page_count is null or page_count between 0 and 100000);

create index attachments_course_idx on public.attachments (course_id) where course_id is not null;
create index attachments_user_recent_idx on public.attachments (user_id, created_at desc);
create index attachments_user_sha_idx on public.attachments (user_id, content_sha256) where content_sha256 is not null;

comment on column public.attachments.course_id is
  'The course the file belongs to: its topic''s course, or set directly for a course-wide file; null = general.';
comment on column public.attachments.category is
  'lecture | exam | homework | solution | summary | reading | other. Inserted as ''auto'' it is guessed from the name.';
comment on column public.attachments.no_handwriting is
  'The student says this PDF has no handwriting: the assistant reads its text layer and never scans it.';
comment on column public.attachments.content_sha256 is
  'Fingerprint of the stored bytes, set once the file has been read (file_texts is keyed by it).';

-- What is already there: its course, and a category from its name — quietly,
-- without touching updated_at.
alter table public.attachments disable trigger attachments_prepare;
update public.attachments a
   set course_id = t.course_id
  from public.topics t
 where t.id = a.topic_id and a.course_id is null;
update public.attachments a
   set category = public.guess_attachment_category(a.title, a.mime_type, a.url),
       origin = case when a.checkin_attachment_id is not null then 'checkin' else 'upload' end;
alter table public.attachments enable trigger attachments_prepare;

-- From now on a row inserted without a category gets one from its name: the
-- trigger below turns 'auto' into a category before the check looks at it.
alter table public.attachments alter column category set default 'auto';

-- ----------------------------------------------------------------------------
-- 4. A row tells the truth about its file, its place and its kind.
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
       or (new.checkin_attachment_id is distinct from old.checkin_attachment_id
           and new.checkin_attachment_id is not null) then
      raise exception 'Bir ekin dosyası değiştirilemez; adı, yeri, türü ve işaretleri değiştirilebilir.' using errcode = '23514';
    end if;
    new.updated_at := now();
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

-- A topic that moves to another course takes its files along.
create or replace function public.topics_carry_attachments_course()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.attachments
     set course_id = new.course_id
   where topic_id = new.id and user_id = new.user_id and course_id is distinct from new.course_id;
  return null;
end;
$$;

revoke execute on function public.topics_carry_attachments_course() from public, anon, authenticated;

create trigger topics_carry_attachments_course
  after update of course_id on public.topics
  for each row
  when (old.course_id is distinct from new.course_id)
  execute function public.topics_carry_attachments_course();

-- ----------------------------------------------------------------------------
-- 5. What was read out of a file, by fingerprint.
--
--    'text' — the PDF's own text layer (free; may be empty for a scan);
--    'ocr'  — a vision model's transcript of a PDF with handwriting, or of a
--             photo: made once, kept, reused.
--    Written by the Edge Functions only; the student reads their own.
-- ----------------------------------------------------------------------------
create table public.file_texts (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  sha256       text not null,
  method       text not null,
  body         text not null,
  -- The same text folded for search (fold_tr), one character for one.
  body_folded  text generated always as (public.fold_tr(body)) stored,
  chars        integer generated always as (char_length(body)) stored,
  pages        integer,
  -- Pages the transcript covers when it stopped short of the whole file.
  pages_read   integer,
  model        text,
  created_at   timestamptz not null default now(),

  primary key (user_id, sha256, method),
  constraint file_texts_sha_shape check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint file_texts_method_check check (method in ('text', 'ocr')),
  constraint file_texts_body_length check (char_length(body) <= 400000),
  constraint file_texts_pages_range check (pages is null or pages between 0 and 100000),
  constraint file_texts_pages_read_range check (pages_read is null or pages_read between 0 and 100000),
  constraint file_texts_model_length check (model is null or char_length(model) <= 120)
);

comment on table public.file_texts is
  'Text read out of a stored file, keyed by its fingerprint: the PDF text layer, or a one-time vision transcript (OCR).';

alter table public.file_texts enable row level security;
revoke all on table public.file_texts from anon;
revoke insert, update, delete on table public.file_texts from authenticated;

create policy "file_texts_select_own" on public.file_texts
  for select to authenticated using ((select auth.uid()) = user_id);

-- A deleted file's text goes with it, unless another of the student's files
-- has the same bytes. (A chat file's text, with no attachment behind it, is
-- pruned after a month.)
create or replace function public.attachments_forget_text()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.content_sha256 is not null
     and not exists (
       select 1 from public.attachments a
        where a.user_id = old.user_id and a.content_sha256 = old.content_sha256 and a.id <> old.id
     ) then
    delete from public.file_texts where user_id = old.user_id and sha256 = old.content_sha256;
  end if;
  return old;
end;
$$;

revoke execute on function public.attachments_forget_text() from public, anon, authenticated;

create trigger attachments_forget_text
  after delete on public.attachments
  for each row execute function public.attachments_forget_text();

create or replace function public.prune_file_texts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.file_texts f
   where f.created_at < now() - interval '30 days'
     and not exists (
       select 1 from public.attachments a where a.user_id = f.user_id and a.content_sha256 = f.sha256
     );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.prune_file_texts() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('file-texts-prune', '41 4 * * *', 'select public.prune_file_texts()');
  end if;
exception
  when others then raise notice 'file-texts-prune zamanlanamadı: %', sqlerrm;
end
$$;

-- ----------------------------------------------------------------------------
-- 6. The library: every file of the caller with where it sits and whether it
--    has been read. Runs as the caller: RLS decides what exists.
-- ----------------------------------------------------------------------------
create or replace function public.file_library()
returns table (
  id              uuid,
  kind            public.attachment_kind,
  title           text,
  url             text,
  storage_path    text,
  mime_type       text,
  size_bytes      integer,
  created_at      timestamptz,
  updated_at      timestamptz,
  category        text,
  no_handwriting  boolean,
  starred_at      timestamptz,
  origin          text,
  page_count      integer,
  course_id       uuid,
  course_name     text,
  course_color    text,
  topic_id        uuid,
  topic_title     text,
  topic_week      smallint,
  task_id         uuid,
  task_title      text,
  content_sha256  text,
  -- none: not read yet · empty: a PDF without a text layer · text: its text
  -- layer is read · ocr: scanned once by a vision model
  text_status     text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.kind, a.title, a.url, a.storage_path, a.mime_type, a.size_bytes,
         a.created_at, a.updated_at, a.category, a.no_handwriting, a.starred_at, a.origin, a.page_count,
         a.course_id, c.name, c.color_hex, a.topic_id, t.title, t.week_number, a.task_id, k.title, a.content_sha256,
         case
           when a.content_sha256 is null then 'none'
           when exists (select 1 from public.file_texts f
                         where f.user_id = a.user_id and f.sha256 = a.content_sha256 and f.method = 'ocr') then 'ocr'
           when exists (select 1 from public.file_texts f
                         where f.user_id = a.user_id and f.sha256 = a.content_sha256 and f.method = 'text' and f.chars >= 40) then 'text'
           when exists (select 1 from public.file_texts f
                         where f.user_id = a.user_id and f.sha256 = a.content_sha256 and f.method = 'text') then 'empty'
           else 'none'
         end
    from public.attachments a
    left join public.courses c on c.id = a.course_id
    left join public.topics t on t.id = a.topic_id
    left join public.tasks k on k.id = a.task_id
   order by a.created_at desc
$$;

revoke execute on function public.file_library() from public, anon;
grant execute on function public.file_library() to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Search: every word of the query in the file's name, its topic, its
--    course, its task or its text. A hit in the text comes with the line it
--    was found on.
-- ----------------------------------------------------------------------------
create or replace function public.search_files(p_query text)
returns table (
  attachment_id  uuid,
  in_title       boolean,
  snippet        text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_words text[];
begin
  v_words := array(
    select w from regexp_split_to_table(public.fold_tr(btrim(coalesce(p_query, ''))), '[[:space:]]+') w
     where char_length(w) > 0
     limit 8
  );
  if cardinality(v_words) = 0 then
    return;
  end if;

  return query
  with candidates as (
    select a.id,
           public.fold_tr(concat_ws(' ', a.title, a.url, t.title, c.name, c.code, k.title)) as label,
           x.body, x.body_folded
      from public.attachments a
      left join public.topics t on t.id = a.topic_id
      left join public.courses c on c.id = a.course_id
      left join public.tasks k on k.id = a.task_id
      left join lateral (
        select f.body, f.body_folded
          from public.file_texts f
         where f.user_id = a.user_id and f.sha256 = a.content_sha256
         order by (f.method = 'ocr') desc
         limit 1
      ) x on true
  ),
  hits as (
    select cd.*,
           (select bool_and(strpos(cd.label, w) > 0) from unnest(v_words) w) as all_in_label,
           (select min(nullif(strpos(cd.body_folded, w), 0)) from unnest(v_words) w) as first_at
      from candidates cd
     where (select bool_and(strpos(cd.label, w) > 0 or strpos(coalesce(cd.body_folded, ''), w) > 0)
              from unnest(v_words) w)
  )
  select h.id,
         h.all_in_label,
         case
           when h.first_at is null then null
           -- From a word's start, not the middle of one.
           else btrim(regexp_replace(
             regexp_replace(substr(h.body, greatest(1, h.first_at - 70), 200), '[[:space:]]+', ' ', 'g'),
             case when h.first_at > 71 then '^[^ ]* ' else '^$' end, ''))
         end
    from hits h
   order by h.all_in_label desc, h.first_at nulls last
   limit 200;
end;
$$;

revoke execute on function public.search_files(text) from public, anon;
grant execute on function public.search_files(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 8. A task's and a topic's list say what kind each file is and how the
--    assistant reads it, so it can be marked from there too. New columns at
--    the end; older apps read the ones they know.
-- ----------------------------------------------------------------------------
drop function if exists public.task_materials(uuid);
create function public.task_materials(p_task_id uuid)
returns table (
  id              uuid,
  kind            public.attachment_kind,
  title           text,
  url             text,
  bucket          text,
  storage_path    text,
  mime_type       text,
  size_bytes      integer,
  created_at      timestamptz,
  relation        text,
  task_id         uuid,
  task_title      text,
  editable        boolean,
  category        text,
  no_handwriting  boolean,
  starred_at      timestamptz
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
           a.task_id, owner_task.title as task_title, true as editable, a.checkin_attachment_id,
           a.category, a.no_handwriting, a.starred_at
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
           null::uuid as checkin_attachment_id,
           null::text as category, false as no_handwriting, null::timestamptz as starred_at
      from me
      join public.daily_log_attachments d on d.daily_log_id = me.origin_daily_log_id
     where me.source = 'ai_attachment'
       and not exists (select 1 from listed l where l.checkin_attachment_id = d.id)
  )
  select l.id, l.kind, l.title, l.url, l.bucket, l.storage_path, l.mime_type, l.size_bytes,
         l.created_at, l.relation, l.task_id, l.task_title, l.editable,
         l.category, l.no_handwriting, l.starred_at
    from (select * from listed union all select * from sources) l
   order by case l.relation when 'task' then 0 when 'group' then 1 when 'source' then 2 else 3 end,
            l.created_at desc
$$;

revoke execute on function public.task_materials(uuid) from public, anon;
grant execute on function public.task_materials(uuid) to authenticated;

drop function if exists public.topic_materials(uuid);
create function public.topic_materials(p_topic_id uuid)
returns table (
  id              uuid,
  kind            public.attachment_kind,
  title           text,
  url             text,
  bucket          text,
  storage_path    text,
  mime_type       text,
  size_bytes      integer,
  created_at      timestamptz,
  relation        text,
  task_id         uuid,
  task_title      text,
  editable        boolean,
  category        text,
  no_handwriting  boolean,
  starred_at      timestamptz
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
           a.task_id, t.title as task_title, true as editable,
           a.category, a.no_handwriting, a.starred_at
      from public.attachments a
      left join public.tasks t on t.id = a.task_id
     where a.topic_id = p_topic_id
    union all
    select s.* from (
      select distinct on (d.id)
             d.id, 'file'::public.attachment_kind as kind, d.original_filename as title, null::text as url,
             'checkin-attachments' as bucket, d.storage_path, d.mime_type, d.size_bytes, d.created_at,
             'source' as relation, t.id as task_id, t.title as task_title, false as editable,
             null::text as category, false as no_handwriting, null::timestamptz as starred_at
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
         l.created_at, l.relation, l.task_id, l.task_title, l.editable,
         l.category, l.no_handwriting, l.starred_at
    from listed l
   order by case l.relation when 'source' then 1 else 0 end, l.created_at desc
$$;

revoke execute on function public.topic_materials(uuid) from public, anon;
grant execute on function public.topic_materials(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. A PDF dropped into the chat can be marked "el yazısı yok" too: the app
--    says so with the question, the Edge Function writes it when it ties the
--    file to the question (the app cannot write this table's other columns).
-- ----------------------------------------------------------------------------
alter table public.assistant_files add column no_handwriting boolean not null default false;

comment on column public.assistant_files.no_handwriting is
  'The student says this PDF has no handwriting: its text layer is read, it is never scanned.';
