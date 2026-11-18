-- =============================================================================
-- Notes can sit in a MAS project too (web app only).
--
-- A note sits where a library file sits: a topic (and one of its tasks), a
-- course as a whole, nowhere ("Genel") — and now a MAS project, or one of the
-- project's pages, as a topic is a course's part. A project's note is the
-- project's writing: on the study side or in a project, never both, the same
-- rule as attachments_project_apart.
--
-- The glass wall stands: the study assistant's NOTES list leaves a project's
-- notes out (the one filter allowed by name in glass-wall.test.ts), as its
-- file picker leaves a project's files out; nothing here writes a MAS table.
-- A deleted project or page leaves its notes behind, in "Genel" or in the
-- project as a whole, as it leaves its files.
-- =============================================================================

alter table public.notes
  add column mas_project_id uuid,
  add column mas_page_id uuid;

alter table public.notes
  add constraint notes_mas_project_fk
    foreign key (mas_project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (mas_project_id),
  add constraint notes_mas_page_fk
    foreign key (mas_page_id, user_id) references public.mas_project_pages (id, user_id)
    on delete set null (mas_page_id),
  -- A note sits on the study side or in a project, never both.
  add constraint notes_project_apart
    check (mas_project_id is null or (course_id is null and topic_id is null and task_id is null));

create index notes_mas_project_idx on public.notes (mas_project_id) where mas_project_id is not null;
create index notes_mas_page_idx on public.notes (mas_page_id) where mas_page_id is not null;

comment on column public.notes.mas_project_id is
  'The MAS project the note belongs to (Notlar › Projeler). The study assistant never lists these.';
comment on column public.notes.mas_page_id is 'The page of that project, when the note belongs to one.';

/**
 * Runs before notes_prepare (triggers fire by name). A note put on a page
 * takes the page's project; a note moved to another project, or out of
 * projects, leaves its page; a project's note lets go of any course, topic or
 * task; a daily note sits nowhere, in no project either.
 */
create or replace function public.notes_mas_place()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project uuid;
  v_page_set boolean;
begin
  if new.kind = 'daily' then
    new.mas_project_id := null;
    new.mas_page_id := null;
    return new;
  end if;
  if new.mas_page_id is not null then
    v_page_set := tg_op = 'INSERT' or new.mas_page_id is distinct from old.mas_page_id;
    select p.project_id into v_project
      from public.mas_project_pages p
     where p.id = new.mas_page_id and p.user_id = new.user_id;
    if not found then
      if v_page_set then
        raise exception 'page % not found', new.mas_page_id using errcode = '23503';
      end if;
      new.mas_page_id := null;
    elsif v_page_set then
      new.mas_project_id := v_project;
    elsif new.mas_project_id is distinct from v_project then
      new.mas_page_id := null;
    end if;
  end if;
  if new.mas_project_id is not null then
    new.course_id := null;
    new.topic_id := null;
    new.task_id := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.notes_mas_place() from public, anon, authenticated;

create trigger notes_mas_place
  before insert or update on public.notes
  for each row execute function public.notes_mas_place();

grant insert (mas_project_id, mas_page_id) on public.notes to authenticated;
grant update (mas_project_id, mas_page_id) on public.notes to authenticated;

-- ----------------------------------------------------------------------------
-- Ctrl+K names a project's note (and a project's file) by its project and page.
-- Same as 20261101000300 but for the two `detail` lines.
-- ----------------------------------------------------------------------------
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
           case
             when n.kind = 'daily' then 'günlük not'
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || t.title, '')
           end as detail,
           n.body as body, public.fold_tr(n.body) as body_folded,
           (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ')), w) > 0) from unnest(v_words) w) as in_title,
           n.updated_at as changed
      from public.notes n
      left join public.courses c on c.id = n.course_id
      left join public.topics t on t.id = n.topic_id
      left join public.mas_projects mp on mp.id = n.mas_project_id
      left join public.mas_project_pages pp on pp.id = n.mas_page_id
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
    select 'file', a.id, a.title,
           case
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || t.title, '')
           end,
           coalesce(f.snippet, ''), '', f.in_title, a.updated_at
      from public.search_files(p_query) f
      join public.attachments a on a.id = f.attachment_id
      left join public.courses c on c.id = a.course_id
      left join public.topics t on t.id = a.topic_id
      left join public.mas_projects mp on mp.id = a.mas_project_id
      left join public.mas_project_pages pp on pp.id = a.mas_page_id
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
