-- =============================================================================
-- Not merkezi, stage 3 (web): properties, saved views, the student's own
-- templates, whiteboards, and one search over everything.
--
--   notes.properties   a note's own fields — status, confidence 1–5, a date,
--                      or anything the student names — as one JSON object of
--                      plain values (text, number, true/false, null). The web
--                      knows a schema per kind; the database keeps it small
--                      and flat. Tables, boards, galleries and the calendar
--                      read these.
--   notes.kind canvas  a whiteboard: its body is a JSON Canvas document
--                      (jsoncanvas.org — Obsidian's format). Its text cards
--                      are Markdown, so [[links]] in them are links like any
--                      other (parse_note_links reads them out of the JSON).
--   note_views         a saved view of the notes page: a layout (list, table,
--                      board, gallery, calendar) and its filters, sort and
--                      grouping, at most 30 a student.
--   note_templates     the student's own note templates (title, kind, tags,
--                      properties, body), at most 50.
--   search_everything  Ctrl+K: notes, tasks, topics, courses, exams and the
--                      library's files (their text too), Turkish letters and
--                      case aside, titles first.
--
-- The mobile app reads none of this.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. A note's properties, and whiteboards
-- ----------------------------------------------------------------------------
alter table public.notes
  add column properties jsonb not null default '{}'::jsonb;

/** A flat object of plain values: no nesting, at most 30 keys of up to 40 characters. */
create or replace function public.note_properties_ok(p jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and (select count(*) from jsonb_object_keys(p)) <= 30
     and not exists (
       select 1 from jsonb_each(p) e
        where char_length(e.key) not between 1 and 40
           or jsonb_typeof(e.value) not in ('string', 'number', 'boolean', 'null')
           or (jsonb_typeof(e.value) = 'string' and char_length(e.value #>> '{}') > 500)
     )
$$;

alter table public.notes
  add constraint notes_properties_check check (public.note_properties_ok(properties));

comment on column public.notes.properties is
  'The note''s own fields (status, confidence, date, or the student''s): a flat JSON object of plain values.';

alter table public.notes drop constraint notes_kind_check;
alter table public.notes
  add constraint notes_kind_check check (kind in ('general', 'lecture', 'concept', 'feynman', 'daily', 'canvas'));

comment on column public.notes.kind is 'general | lecture | concept | feynman | daily | canvas (a whiteboard: its body is JSON Canvas).';

grant insert (properties) on public.notes to authenticated;
grant update (properties) on public.notes to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Saved views of the notes page
-- ----------------------------------------------------------------------------
create table public.note_views (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  name        text not null,
  layout      text not null default 'list',
  -- Filters, sort, grouping and the columns shown, as the web writes them.
  config      jsonb not null default '{}'::jsonb,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint note_views_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint note_views_layout_check check (layout in ('list', 'table', 'board', 'gallery', 'calendar')),
  constraint note_views_config_check check (jsonb_typeof(config) = 'object' and pg_column_size(config) <= 8192)
);

comment on table public.note_views is 'Saved views of the web notes page: a layout with its filters, sort and grouping.';

create index note_views_user_idx on public.note_views (user_id, position);

-- ----------------------------------------------------------------------------
-- 3. The student's own templates
-- ----------------------------------------------------------------------------
create table public.note_templates (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  name         text not null,
  description  text not null default '',
  kind         text not null default 'general',
  -- The title a note made from it starts with: {{konu}}, {{ders}}, {{tarih}} are filled in.
  title        text not null default '',
  body         text not null default '',
  tags         text[] not null default '{}',
  properties   jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint note_templates_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint note_templates_description_length check (char_length(description) <= 200),
  constraint note_templates_kind_check check (kind in ('general', 'lecture', 'concept', 'feynman', 'canvas')),
  constraint note_templates_title_length check (char_length(title) <= 200),
  constraint note_templates_body_length check (char_length(body) <= 50000),
  constraint note_templates_tags_count check (cardinality(tags) <= 20),
  constraint note_templates_properties_check check (public.note_properties_ok(properties))
);

comment on table public.note_templates is 'The student''s own note templates (web Not merkezi), beside the built-in ones.';

create index note_templates_user_idx on public.note_templates (user_id, name);

-- ----------------------------------------------------------------------------
-- 4. Limits and clocks for both
-- ----------------------------------------------------------------------------
create or replace function public.note_views_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.created_at is distinct from old.created_at then
      raise exception 'Bir görünümün sahibi değiştirilemez.' using errcode = '23514';
    end if;
    new.updated_at := now();
  elsif (select count(*) from public.note_views v where v.user_id = new.user_id) >= 30 then
    raise exception 'En fazla 30 görünüm kaydedilebilir; birini sil.' using errcode = '23514';
  end if;
  new.name := btrim(regexp_replace(new.name, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

revoke execute on function public.note_views_prepare() from public, anon, authenticated;

create trigger note_views_prepare
  before insert or update on public.note_views
  for each row execute function public.note_views_prepare();

create or replace function public.note_templates_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.created_at is distinct from old.created_at then
      raise exception 'Bir şablonun sahibi değiştirilemez.' using errcode = '23514';
    end if;
    new.updated_at := now();
  elsif (select count(*) from public.note_templates t where t.user_id = new.user_id) >= 50 then
    raise exception 'En fazla 50 şablon kaydedilebilir; birini sil.' using errcode = '23514';
  end if;
  new.name := btrim(regexp_replace(new.name, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

revoke execute on function public.note_templates_prepare() from public, anon, authenticated;

create trigger note_templates_prepare
  before insert or update on public.note_templates
  for each row execute function public.note_templates_prepare();

alter table public.note_views enable row level security;
alter table public.note_templates enable row level security;
revoke all on table public.note_views, public.note_templates from anon;
revoke all on table public.note_views, public.note_templates from authenticated;

grant select, delete on public.note_views, public.note_templates to authenticated;
grant insert (id, user_id, name, layout, config, position) on public.note_views to authenticated;
grant update (name, layout, config, position) on public.note_views to authenticated;
grant insert (id, user_id, name, description, kind, title, body, tags, properties) on public.note_templates to authenticated;
grant update (name, description, kind, title, body, tags, properties) on public.note_templates to authenticated;

create policy "note_views_select_own" on public.note_views
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "note_views_insert_own" on public.note_views
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "note_views_update_own" on public.note_views
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "note_views_delete_own" on public.note_views
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "note_templates_select_own" on public.note_templates
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "note_templates_insert_own" on public.note_templates
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "note_templates_update_own" on public.note_templates
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "note_templates_delete_own" on public.note_templates
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. One search over everything (Ctrl+K)
-- ----------------------------------------------------------------------------
/**
 * Every word of the query (Turkish letters and case aside) in a note's title
 * or text, a task's title or instructions, a topic's, course's or exam's
 * name, or a library file's name or text (search_files). Titles first, then
 * the newest; at most 40 rows, each with a line around the first word found.
 */
create or replace function public.search_everything(p_query text)
returns table (
  kind      text,
  id        uuid,
  title     text,
  detail    text,
  snippet   text,
  in_title  boolean,
  changed   timestamptz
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
  with found as (
    -- Notes: the title, the text, the tags.
    select 'note'::text as kind, n.id, n.title,
           coalesce(case when n.kind = 'daily' then 'günlük not' end, c.name, 'Genel') ||
             case when t.title is not null then ' › ' || t.title else '' end as detail,
           n.body as body, public.fold_tr(n.body) as body_folded,
           (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ')), w) > 0) from unnest(v_words) w) as in_title,
           n.updated_at as changed
      from public.notes n
      left join public.courses c on c.id = n.course_id
      left join public.topics t on t.id = n.topic_id
     where n.archived_at is null
       and (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ') || ' ' || n.body), w) > 0) from unnest(v_words) w)
    union all
    -- Tasks: open or recent work.
    select 'task', k.id, k.title,
           coalesce(c.name, '') || ' › ' || coalesce(t.title, '') || ' · ' || to_char(k.due_date, 'DD.MM.YYYY'),
           coalesce(k.instructions, ''), public.fold_tr(coalesce(k.instructions, '')),
           (select bool_and(strpos(public.fold_tr(k.title), w) > 0) from unnest(v_words) w),
           k.updated_at
      from public.tasks k
      join public.topics t on t.id = k.topic_id
      join public.courses c on c.id = t.course_id
     where k.parent_task_id is null
       and (k.status in ('pending', 'in_progress') or k.due_date >= current_date - 60)
       and (select bool_and(strpos(public.fold_tr(k.title || ' ' || coalesce(k.instructions, '') || ' ' || t.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'topic', t.id, t.title, c.name || coalesce(' · ' || t.week_number || '. hafta', ''), '', '', true, t.updated_at
      from public.topics t
      join public.courses c on c.id = t.course_id
     where (select bool_and(strpos(public.fold_tr(t.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'course', c.id, c.name, coalesce(c.code, 'ders'), '', '', true, c.updated_at
      from public.courses c
     where (select bool_and(strpos(public.fold_tr(c.name || ' ' || coalesce(c.code, '')), w) > 0) from unnest(v_words) w)
    union all
    select 'exam', e.id, e.title, c.name || ' · ' || to_char(e.exam_date, 'DD.MM.YYYY'), '', '', true, e.updated_at
      from public.exams e
      join public.courses c on c.id = e.course_id
     where (select bool_and(strpos(public.fold_tr(e.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'file', a.id, a.title, coalesce(c.name, 'Genel') || coalesce(' › ' || t.title, ''), coalesce(f.snippet, ''), '', f.in_title, a.updated_at
      from public.search_files(p_query) f
      join public.attachments a on a.id = f.attachment_id
      left join public.courses c on c.id = a.course_id
      left join public.topics t on t.id = a.topic_id
  ),
  shaped as (
    select f.*,
           (select min(nullif(strpos(f.body_folded, w), 0)) from unnest(v_words) w) as first_at
      from found f
  )
  select s.kind, s.id, s.title, s.detail,
         case
           when s.kind = 'file' then nullif(s.body, '')
           when s.first_at is null then null
           else btrim(regexp_replace(
             regexp_replace(substr(s.body, greatest(1, s.first_at - 60), 180), '[[:space:]]+', ' ', 'g'),
             case when s.first_at > 61 then '^[^ ]* ' else '^$' end, ''))
         end,
         s.in_title, s.changed
    from shaped s
   order by s.in_title desc,
            case s.kind when 'note' then 0 when 'topic' then 1 when 'task' then 2 when 'course' then 3 when 'exam' then 4 else 5 end,
            s.changed desc nulls last
   limit 40;
end;
$$;

revoke execute on function public.search_everything(text) from public, anon;
grant execute on function public.search_everything(text) to authenticated;
