-- =============================================================================
-- Not merkezi (web): notes become a knowledge base of their own.
--
--   kind          what a note is for: general · lecture (ders notu) · concept
--                 (kavram) · feynman (Feynman kağıdı) · daily (günlük not).
--   daily_date    a daily note's day — one per day, named by it
--                 ("2026-11-01"), sitting nowhere (Genel). Opened through
--                 ensure_daily_note(); a daily note stays one, and another
--                 note never becomes one.
--   tags          the student's own words for a note ("formül", "sınav"),
--                 tidied: no leading #, spaces as -, each once.
--   archived_at   put away: the notes page lists it only under Arşiv.
--
--   note_links    every [[link]] a note writes, read from its text here on
--                 each save (parse_note_links — the web app's
--                 _shared/domain/note-links.ts reads the same grammar):
--                 [[Title]] / [[Title|shown]] / [[Title#Heading]] /
--                 ![[Title]] to a note, [[topic:<uuid>|Name]] (course, topic,
--                 task, exam, mistake, file) to a row of the app. A note is
--                 found by its title folded (note_link_key): the oldest note
--                 of that title. A link to no note yet waits ("ghost") and is
--                 answered when a note of that title is written or renamed;
--                 renaming a note rewrites the links written with its old
--                 title in the other notes (Obsidian's way), so they keep
--                 pointing at it. Links inside code are text. A row link to
--                 a row that is gone, or is not the student's, is not kept.
--
-- The mobile app reads none of this; its lists never see notes.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. How a title stands in a link, and what the link is matched by
-- ----------------------------------------------------------------------------
create or replace function public.note_link_title(p_title text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p_title, ''), '[][|#^]', ' ', 'g'), '[[:space:]]+', ' ', 'g'))
$$;

comment on function public.note_link_title(text) is
  'A note title as it can stand inside [[ ]]: [ ] | # ^ become spaces, spaces tidied (web: linkTitle).';

create or replace function public.note_link_key(p_title text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select public.fold_tr(public.note_link_title(p_title))
$$;

comment on function public.note_link_key(text) is
  'What a [[link]] to a note is matched by: its link title folded (web: noteLinkKey).';

-- ----------------------------------------------------------------------------
-- 2. Kind, day, tags, archive
-- ----------------------------------------------------------------------------
alter table public.notes
  add column kind text not null default 'general',
  add column daily_date date,
  add column tags text[] not null default '{}',
  add column archived_at timestamptz,
  add column link_key text generated always as (public.note_link_key(title)) stored;

alter table public.notes
  add constraint notes_kind_check check (kind in ('general', 'lecture', 'concept', 'feynman', 'daily')),
  add constraint notes_daily_date_check check (
    (kind = 'daily') = (daily_date is not null)
    and (daily_date is null or daily_date between date '2000-01-01' and date '2100-12-31')
  ),
  add constraint notes_daily_key unique (user_id, daily_date),
  add constraint notes_tags_count check (cardinality(tags) <= 20);

comment on column public.notes.kind is 'general | lecture | concept | feynman | daily.';
comment on column public.notes.daily_date is 'A daily note''s day (kind daily only); one per day.';
comment on column public.notes.link_key is 'note_link_key(title): what [[links]] to the note are matched by.';

create index notes_link_key_idx on public.notes (user_id, link_key);
create index notes_tags_idx on public.notes using gin (tags);

/**
 * Kind, day and tags kept in shape (runs after notes_prepare: triggers fire by
 * name). A daily note is named by its day and sits nowhere.
 */
create or replace function public.notes_shape()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tags  text[] := '{}';
  v_seen  text[] := '{}';
  v_tag   text;
  v_clean text;
begin
  if tg_op = 'UPDATE' then
    if new.kind is distinct from old.kind and (new.kind = 'daily' or old.kind = 'daily') then
      raise exception 'Günlük not başka bir türe, başka bir not da günlük nota çevrilemez.' using errcode = '23514';
    end if;
    if new.daily_date is distinct from old.daily_date then
      raise exception 'Günlük notun günü değiştirilemez.' using errcode = '23514';
    end if;
  end if;

  if new.kind = 'daily' then
    if new.origin <> 'own' then
      raise exception 'Günlük not öğrencinin kendi notudur.' using errcode = '23514';
    end if;
    new.title := to_char(new.daily_date, 'YYYY-MM-DD');
    new.course_id := null;
    new.topic_id := null;
    new.task_id := null;
  end if;

  if tg_op = 'INSERT' or new.tags is distinct from old.tags then
    foreach v_tag in array coalesce(new.tags, '{}'::text[]) loop
      v_clean := regexp_replace(btrim(regexp_replace(coalesce(v_tag, ''), '^[[:space:]]*#+', '')), '[[:space:]]+', '-', 'g');
      continue when v_clean = '';
      if char_length(v_clean) > 40 then
        raise exception 'Bir etiket en çok 40 karakter olabilir.' using errcode = '23514';
      end if;
      continue when public.fold_tr(v_clean) = any (v_seen);
      v_seen := v_seen || public.fold_tr(v_clean);
      v_tags := v_tags || v_clean;
    end loop;
    if cardinality(v_tags) > 20 then
      raise exception 'Bir notta en fazla 20 etiket olabilir.' using errcode = '23514';
    end if;
    new.tags := v_tags;
  end if;
  return new;
end;
$$;

revoke execute on function public.notes_shape() from public, anon, authenticated;

create trigger notes_shape
  before insert or update on public.notes
  for each row execute function public.notes_shape();

grant insert (kind, daily_date, tags, archived_at) on public.notes to authenticated;
grant update (kind, tags, archived_at) on public.notes to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Reading the links out of a note's text
-- ----------------------------------------------------------------------------
/**
 * Every [[link]] of a text, in order — the grammar of the web app's
 * _shared/domain/note-links.ts: fenced code (``` or ~~~, closed by the same
 * mark at least as long) and `inline` code are skipped; `[[#Heading]]` (the
 * same note) says nothing to keep.
 */
create or replace function public.parse_note_links(p_body text)
returns table (
  link_position integer,
  target_kind   text,
  target_text   text,
  target_key    text,
  heading       text,
  alias         text,
  embed         boolean
)
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_line   text;
  v_fence  text;
  v_mark   text;
  v_match  text[];
  v_inner  text;
  v_ref    text;
  v_bar    integer;
  v_hash   integer;
  v_target text;
  v_row    text[];
  v_count  integer := 0;
begin
  foreach v_line in array regexp_split_to_array(coalesce(p_body, ''), E'\n') loop
    if v_fence is not null then
      v_mark := substring(v_line from '^ {0,3}(`{3,}|~{3,})[[:space:]]*$');
      if v_mark is not null and left(v_mark, 1) = left(v_fence, 1) and char_length(v_mark) >= char_length(v_fence) then
        v_fence := null;
      end if;
      continue;
    end if;
    v_mark := substring(v_line from '^ {0,3}(`{3,}|~{3,})');
    if v_mark is not null then
      v_fence := v_mark;
      continue;
    end if;

    for v_match in
      select m from regexp_matches(regexp_replace(v_line, '`[^`]*`', ' ', 'g'), '(!?)\[\[([^][]+)\]\]', 'g') m
    loop
      v_inner := v_match[2];
      v_bar := strpos(v_inner, '|');
      v_ref := case when v_bar > 0 then left(v_inner, v_bar - 1) else v_inner end;
      alias := case when v_bar > 0 then nullif(btrim(regexp_replace(substr(v_inner, v_bar + 1), '[[:space:]]+', ' ', 'g')), '') end;
      v_hash := strpos(v_ref, '#');
      v_target := btrim(regexp_replace(case when v_hash > 0 then left(v_ref, v_hash - 1) else v_ref end, '[[:space:]]+', ' ', 'g'));
      heading := case when v_hash > 0 then nullif(btrim(regexp_replace(substr(v_ref, v_hash + 1), '[[:space:]]+', ' ', 'g')), '') end;
      embed := v_match[1] = '!';
      continue when v_target = '';

      v_row := regexp_match(
        v_target,
        '^(course|topic|task|exam|mistake|file):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$',
        'i'
      );
      if v_row is not null then
        target_kind := lower(v_row[1]);
        target_text := lower(v_row[2]);
        target_key := null;
      else
        target_kind := 'note';
        target_text := v_target;
        target_key := public.note_link_key(v_target);
      end if;
      v_count := v_count + 1;
      link_position := v_count;
      return next;
    end loop;
  end loop;
end;
$$;

comment on function public.parse_note_links(text) is
  'The [[links]] of a note''s text, in order, code skipped (web: parseWikiLinks in _shared/domain/note-links.ts).';

-- ----------------------------------------------------------------------------
-- 4. The links, as rows
-- ----------------------------------------------------------------------------
create table public.note_links (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  source_note_id     uuid not null,
  -- Order of first appearance in the note, from 1.
  position           integer not null,
  target_kind        text not null,
  -- A note's title as written, or a row's id.
  target_text        text not null,
  -- For a note: note_link_key(target_text).
  target_key         text,
  heading            text,
  alias              text,
  embed              boolean not null default false,
  -- The note it points at; null while no note has that title (a "ghost").
  target_note_id     uuid,
  target_course_id   uuid,
  target_topic_id    uuid,
  target_task_id     uuid,
  target_exam_id     uuid,
  target_mistake_id  uuid,
  target_file_id     uuid,
  created_at         timestamptz not null default now(),

  constraint note_links_kind_check check (target_kind in ('note', 'course', 'topic', 'task', 'exam', 'mistake', 'file')),
  constraint note_links_target_check check (
    (target_kind = 'note') = (target_key is not null)
    and (target_kind = 'note' or target_note_id is null)
    and (target_kind = 'course') = (target_course_id is not null)
    and (target_kind = 'topic') = (target_topic_id is not null)
    and (target_kind = 'task') = (target_task_id is not null)
    and (target_kind = 'exam') = (target_exam_id is not null)
    and (target_kind = 'mistake') = (target_mistake_id is not null)
    and (target_kind = 'file') = (target_file_id is not null)
  ),
  constraint note_links_source_fk
    foreign key (source_note_id, user_id) references public.notes (id, user_id) on delete cascade,
  constraint note_links_note_fk
    foreign key (target_note_id, user_id) references public.notes (id, user_id) on delete set null (target_note_id),
  constraint note_links_course_fk
    foreign key (target_course_id, user_id) references public.courses (id, user_id) on delete cascade,
  constraint note_links_topic_fk
    foreign key (target_topic_id, user_id) references public.topics (id, user_id) on delete cascade,
  constraint note_links_task_fk
    foreign key (target_task_id, user_id) references public.tasks (id, user_id) on delete cascade,
  constraint note_links_exam_fk
    foreign key (target_exam_id, user_id) references public.exams (id, user_id) on delete cascade,
  constraint note_links_mistake_fk
    foreign key (target_mistake_id, user_id) references public.topic_mistakes (id, user_id) on delete cascade,
  constraint note_links_file_fk
    foreign key (target_file_id, user_id) references public.attachments (id, user_id) on delete cascade
);

comment on table public.note_links is
  'The [[links]] of each note (web Not merkezi), kept by the notes'' triggers: backlinks, ghosts, links to topics, tasks, exams, mistakes, files.';

-- One row for each thing a note links to (the same title twice is one link).
create unique index note_links_once_idx
  on public.note_links (source_note_id, target_kind, coalesce(target_key, target_text), coalesce(heading, ''), embed);
create index note_links_note_idx on public.note_links (target_note_id) where target_note_id is not null;
create index note_links_key_idx on public.note_links (user_id, target_key) where target_kind = 'note';
create index note_links_course_idx on public.note_links (target_course_id) where target_course_id is not null;
create index note_links_topic_idx on public.note_links (target_topic_id) where target_topic_id is not null;
create index note_links_task_idx on public.note_links (target_task_id) where target_task_id is not null;
create index note_links_exam_idx on public.note_links (target_exam_id) where target_exam_id is not null;
create index note_links_mistake_idx on public.note_links (target_mistake_id) where target_mistake_id is not null;
create index note_links_file_idx on public.note_links (target_file_id) where target_file_id is not null;

alter table public.note_links enable row level security;
revoke all on table public.note_links from anon;
revoke all on table public.note_links from authenticated;
-- Written only by the notes' triggers.
grant select on public.note_links to authenticated;

create policy "note_links_select_own" on public.note_links
  for select to authenticated using ((select auth.uid()) = user_id);

/** A note's links read again from its text: the old rows go, the ones it writes now come (at most 500). */
create or replace function public.refresh_note_links(p_note_id uuid, p_user_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.note_links where source_note_id = p_note_id;
  if strpos(coalesce(p_body, ''), '[[') = 0 then
    return;
  end if;

  insert into public.note_links (
    user_id, source_note_id, position, target_kind, target_text, target_key, heading, alias, embed,
    target_note_id, target_course_id, target_topic_id, target_task_id, target_exam_id, target_mistake_id, target_file_id
  )
  select p_user_id, p_note_id, row_number() over (order by p.link_position)::integer,
         p.target_kind, p.target_text, p.target_key, p.heading, p.alias, p.embed,
         case when p.target_kind = 'note' then (
           select n.id from public.notes n
            where n.user_id = p_user_id and n.link_key = p.target_key
            order by n.created_at, n.id
            limit 1
         ) end,
         c.id, t.id, k.id, e.id, m.id, a.id
    from (
      select distinct on (l.target_kind, coalesce(l.target_key, l.target_text), coalesce(l.heading, ''), l.embed)
             l.*,
             case when l.target_kind = 'note' then null else l.target_text::uuid end as row_id
        from public.parse_note_links(p_body) l
       order by l.target_kind, coalesce(l.target_key, l.target_text), coalesce(l.heading, ''), l.embed, l.link_position
    ) p
    left join public.courses c on p.target_kind = 'course' and c.id = p.row_id and c.user_id = p_user_id
    left join public.topics t on p.target_kind = 'topic' and t.id = p.row_id and t.user_id = p_user_id
    left join public.tasks k on p.target_kind = 'task' and k.id = p.row_id and k.user_id = p_user_id
    left join public.exams e on p.target_kind = 'exam' and e.id = p.row_id and e.user_id = p_user_id
    left join public.topic_mistakes m on p.target_kind = 'mistake' and m.id = p.row_id and m.user_id = p_user_id
    left join public.attachments a on p.target_kind = 'file' and a.id = p.row_id and a.user_id = p_user_id
   where p.target_kind = 'note' or coalesce(c.id, t.id, k.id, e.id, m.id, a.id) is not null
   order by p.link_position
   limit 500;
end;
$$;

revoke execute on function public.refresh_note_links(uuid, uuid, text) from public, anon, authenticated;

/**
 * After a note is written: its own links are read again when its text
 * changed; a new title answers the links waiting for it (the oldest note of
 * a title is the one meant); a renamed note's old title is rewritten in the
 * other notes that link to it, which then read their links again — what
 * still says the old title (its own text, code) lets go of it.
 */
create or replace function public.notes_sync_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source record;
  v_body   text;
  v_text   text;
  v_title  text;
begin
  if tg_op = 'INSERT' or new.body is distinct from old.body then
    perform public.refresh_note_links(new.id, new.user_id, new.body);
  end if;

  if tg_op = 'INSERT' or new.link_key is distinct from old.link_key then
    update public.note_links l
       set target_note_id = new.id
     where l.user_id = new.user_id
       and l.target_kind = 'note'
       and l.target_key = new.link_key
       and l.target_note_id is distinct from new.id
       and (
         l.target_note_id is null
         or exists (
           select 1 from public.notes x
            where x.id = l.target_note_id and (x.created_at, x.id) > (new.created_at, new.id)
         )
       );
  end if;

  if tg_op = 'UPDATE' and new.link_key is distinct from old.link_key then
    v_title := public.note_link_title(new.title);
    for v_source in
      select distinct n.id, n.body
        from public.note_links l
        join public.notes n on n.id = l.source_note_id
       where l.target_note_id = new.id
         and l.target_key = old.link_key
         and l.source_note_id <> new.id
    loop
      v_body := v_source.body;
      for v_text in
        select distinct m[1]
          from regexp_matches(v_body, '\[\[([^][|#]+)', 'g') m
         where public.note_link_key(m[1]) = old.link_key
      loop
        v_body := replace(v_body, '[[' || v_text || ']]', '[[' || v_title || ']]');
        v_body := replace(v_body, '[[' || v_text || '|', '[[' || v_title || '|');
        v_body := replace(v_body, '[[' || v_text || '#', '[[' || v_title || '#');
      end loop;
      if v_body is distinct from v_source.body then
        update public.notes set body = v_body where id = v_source.id;
      end if;
    end loop;

    -- What still says the old title (the note's own text, code) means the oldest note left of that title, or waits.
    update public.note_links l
       set target_note_id = (
         select n.id from public.notes n
          where n.user_id = new.user_id and n.link_key = l.target_key
          order by n.created_at, n.id
          limit 1
       )
     where l.target_note_id = new.id
       and l.target_key is distinct from new.link_key;
  end if;
  return null;
end;
$$;

revoke execute on function public.notes_sync_links() from public, anon, authenticated;

create trigger notes_sync_links
  after insert or update of title, body on public.notes
  for each row execute function public.notes_sync_links();

/** Links to a deleted note wait again — or go to the oldest note left with that title. */
create or replace function public.notes_release_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.note_links l
     set target_note_id = (
       select n.id from public.notes n
        where n.user_id = old.user_id and n.link_key = old.link_key
        order by n.created_at, n.id
        limit 1
     )
   where l.user_id = old.user_id
     and l.target_kind = 'note'
     and l.target_key = old.link_key
     and l.target_note_id is null;
  return null;
end;
$$;

revoke execute on function public.notes_release_links() from public, anon, authenticated;

create trigger notes_release_links
  after delete on public.notes
  for each row execute function public.notes_release_links();

-- Notes written before today keep their links too.
do $$
declare
  v_note record;
begin
  for v_note in select id, user_id, body from public.notes where strpos(body, '[[') > 0 order by created_at loop
    perform public.refresh_note_links(v_note.id, v_note.user_id, v_note.body);
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. The day's note
-- ----------------------------------------------------------------------------
/**
 * The daily note of a day: written now with `p_body` (the web's template) if
 * the day has none, else the one it has. Returns its id.
 */
create or replace function public.ensure_daily_note(p_date date, p_body text default '')
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_id   uuid;
begin
  if v_user is null then
    raise exception 'Giriş yapılmamış.' using errcode = '42501';
  end if;
  if p_date is null or p_date not between date '2000-01-01' and date '2100-12-31' then
    raise exception 'Geçersiz gün.' using errcode = '22023';
  end if;
  insert into public.notes (user_id, title, body, kind, daily_date, origin)
  values (v_user, to_char(p_date, 'YYYY-MM-DD'), left(coalesce(p_body, ''), 100000), 'daily', p_date, 'own')
  on conflict (user_id, daily_date) do nothing
  returning id into v_id;
  if v_id is null then
    select n.id into v_id from public.notes n where n.user_id = v_user and n.daily_date = p_date;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.ensure_daily_note(date, text) from public, anon;
grant execute on function public.ensure_daily_note(date, text) to authenticated;
