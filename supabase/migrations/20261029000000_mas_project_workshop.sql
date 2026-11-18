-- =============================================================================
-- MAS projects become a workshop of their own (/projects), and the monthly
-- goals move inside them.
--
--   · A project keeps where the student left off ("Bağlam çapası": the last
--     thing done and the first fifteen minutes of the next sitting), a
--     scratchpad, quick links, and pages (like a course's topics: a book of
--     the reading project, the auth flow of a side app).
--   · A monthly goal always belongs to a project, one per project and month:
--     the project is "what", the month is "how much this month". Goals that
--     had no project become projects of their own.
--   · "Dondur": a paused project's dated tasks go back to its pool (scheduled
--     date emptied) so they neither crowd the cockpit nor take study time;
--     "Geri al" puts them back.
--   · A stopwatch for MAS tasks (mas_work_sessions): the time really spent,
--     next to the estimate.
--   · Files of the library can sit in a project, or in one of its pages.
--
-- The glass wall still stands: nothing here reads or writes a study table,
-- and no study function calls these.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Projects: the anchor, the scratchpad and the sleep date
-- ----------------------------------------------------------------------------
alter table public.mas_projects
  add column anchor_last        text check (anchor_last is null or char_length(anchor_last) <= 500),
  add column anchor_next        text check (anchor_next is null or char_length(anchor_next) <= 500),
  add column anchor_updated_at  timestamptz,
  add column scratchpad         text not null default '' check (char_length(scratchpad) <= 50000),
  add column paused_until       date;

comment on column public.mas_projects.anchor_last is 'Bağlam çapası: where the student left off, one or two sentences.';
comment on column public.mas_projects.anchor_next is 'Bağlam çapası: the first fifteen minutes of the next sitting.';
comment on column public.mas_projects.scratchpad is 'Karalama defteri: free notes (markdown); tasks are drawn from it on request.';
comment on column public.mas_projects.paused_until is 'Dondurulmuş: the day the student means to come back (only while paused).';

/** Empty anchors are no anchors; a changed anchor is dated; a project awake has no sleep date. */
create or replace function public.mas_projects_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.anchor_last := nullif(btrim(new.anchor_last), '');
  new.anchor_next := nullif(btrim(new.anchor_next), '');
  if new.status <> 'paused' then
    new.paused_until := null;
  end if;
  if tg_op = 'INSERT' then
    if new.anchor_last is not null or new.anchor_next is not null then
      new.anchor_updated_at := now();
    end if;
  elsif new.anchor_last is distinct from old.anchor_last or new.anchor_next is distinct from old.anchor_next then
    new.anchor_updated_at := now();
  end if;
  return new;
end;
$$;

create trigger mas_projects_prepare
  before insert or update on public.mas_projects
  for each row execute function public.mas_projects_prepare();

-- ----------------------------------------------------------------------------
-- 2. Pages: a project's parts, as a course has topics
-- ----------------------------------------------------------------------------
create table public.mas_project_pages (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  project_id  uuid not null,
  title       text not null check (char_length(btrim(title)) between 1 and 160),
  /** The page's own writing (markdown). */
  body        text not null default '' check (char_length(body) <= 100000),
  status      text not null default 'active' check (status in ('active', 'done')),
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint mas_project_pages_id_user_key unique (id, user_id),
  constraint mas_project_pages_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete cascade
);

comment on table public.mas_project_pages is
  'Pages of a MAS project (a book, a module, a programme). Never written by a study-side function.';

create index mas_project_pages_project_idx on public.mas_project_pages (project_id, position, created_at);

create trigger mas_project_pages_set_updated_at
  before update on public.mas_project_pages
  for each row execute function public.set_updated_at();

/** A page stays in its project; a project holds at most 100 pages. */
create or replace function public.mas_project_pages_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id or new.user_id is distinct from old.user_id then
      raise exception 'A page cannot move to another project.' using errcode = '23514';
    end if;
  elsif (select count(*) from public.mas_project_pages p where p.project_id = new.project_id) >= 100 then
    raise exception 'Bir projede en fazla 100 sayfa olabilir.' using errcode = '23514';
  end if;
  new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  return new;
end;
$$;

create trigger mas_project_pages_guard
  before insert or update on public.mas_project_pages
  for each row execute function public.mas_project_pages_guard();

-- ----------------------------------------------------------------------------
-- 3. Quick links: the repo, the design, the live site
-- ----------------------------------------------------------------------------
create table public.mas_project_links (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  project_id  uuid not null,
  label       text not null check (char_length(btrim(label)) between 1 and 60),
  url         text not null check (char_length(url) <= 2000 and url ~* '^https?://[^[:space:]]+$'),
  kind        text not null default 'other' check (kind in ('repo', 'design', 'live', 'docs', 'other')),
  position    integer not null default 0,
  created_at  timestamptz not null default now(),

  constraint mas_project_links_id_user_key unique (id, user_id),
  constraint mas_project_links_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete cascade
);

comment on table public.mas_project_links is 'Hızlı fırlatma rafı: a MAS project''s links, opened in one click.';

create index mas_project_links_project_idx on public.mas_project_links (project_id, position, created_at);

create or replace function public.mas_project_links_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and (select count(*) from public.mas_project_links l where l.project_id = new.project_id) >= 20 then
    raise exception 'Bir projede en fazla 20 bağlantı olabilir.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.project_id is distinct from old.project_id then
    raise exception 'A link cannot move to another project.' using errcode = '23514';
  end if;
  new.label := btrim(regexp_replace(new.label, '[[:space:]]+', ' ', 'g'));
  new.url := btrim(new.url);
  return new;
end;
$$;

create trigger mas_project_links_guard
  before insert or update on public.mas_project_links
  for each row execute function public.mas_project_links_guard();

-- ----------------------------------------------------------------------------
-- 4. A task may belong to a page of its project
-- ----------------------------------------------------------------------------
alter table public.mas_tasks add column page_id uuid;
alter table public.mas_tasks
  add constraint mas_tasks_page_fk
    foreign key (page_id, user_id) references public.mas_project_pages (id, user_id)
    on delete set null (page_id);

comment on column public.mas_tasks.page_id is 'The project page the task belongs to; the task then belongs to the page''s project.';

create index mas_tasks_page_idx on public.mas_tasks (page_id) where page_id is not null;
-- The project's pool: open tasks with no day.
create index mas_tasks_pool_idx on public.mas_tasks (project_id) where status = 'todo' and scheduled_date is null;

/**
 * As before (consumes_capacity follows the project, completed_at follows the
 * status), and now: a task put on a page takes the page's project; a task
 * moved to another project, or to none, leaves its page.
 */
create or replace function public.mas_tasks_fill_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project uuid;
  v_page_set boolean;
begin
  if new.page_id is not null then
    v_page_set := tg_op = 'INSERT' or new.page_id is distinct from old.page_id;
    select p.project_id into v_project
      from public.mas_project_pages p
     where p.id = new.page_id and p.user_id = new.user_id;
    if not found then
      if v_page_set then
        raise exception 'page % not found', new.page_id using errcode = '23503';
      end if;
      new.page_id := null;
    elsif v_page_set then
      new.project_id := v_project;
    elsif new.project_id is distinct from v_project then
      new.page_id := null;
    end if;
  end if;

  if tg_op = 'INSERT' and new.consumes_capacity is null then
    new.consumes_capacity := new.project_id is not null;
  end if;
  if new.status = 'done' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. The MAS stopwatch: real time against a task, and so against its project
-- ----------------------------------------------------------------------------
create table public.mas_work_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  /** Empty once the task is deleted: the time stays with the project. */
  task_id     uuid,
  /** The task's project when the clock started (set by the database). */
  project_id  uuid,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  /** Filled when the session ends (by the database from the two times, unless given). */
  minutes     smallint check (minutes between 0 and 1440),
  created_at  timestamptz not null default now(),

  constraint mas_work_sessions_id_user_key unique (id, user_id),
  constraint mas_work_sessions_task_fk
    foreign key (task_id, user_id) references public.mas_tasks (id, user_id)
    on delete set null (task_id),
  constraint mas_work_sessions_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (project_id),
  constraint mas_work_sessions_time_order check (ended_at is null or ended_at >= started_at),
  constraint mas_work_sessions_minutes_when_closed check ((ended_at is null) = (minutes is null))
);

comment on table public.mas_work_sessions is
  'Time measured on MAS tasks with the MAS stopwatch. Never read or written by a study-side function.';

create index mas_work_sessions_user_idx on public.mas_work_sessions (user_id, started_at desc);
create index mas_work_sessions_task_idx on public.mas_work_sessions (task_id) where task_id is not null;
create index mas_work_sessions_project_idx on public.mas_work_sessions (project_id, started_at desc) where project_id is not null;
-- One MAS clock at a time.
create unique index mas_work_sessions_single_running_idx on public.mas_work_sessions (user_id) where ended_at is null;

/** A session starts on a task of the student's and carries its project; a closed one gets its minutes. */
create or replace function public.mas_work_sessions_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project uuid;
begin
  if tg_op = 'INSERT' then
    if new.task_id is null then
      raise exception 'a session needs a task' using errcode = '23502';
    end if;
    select t.project_id into v_project
      from public.mas_tasks t
     where t.id = new.task_id and t.user_id = new.user_id;
    if not found then
      raise exception 'task % not found', new.task_id using errcode = '23503';
    end if;
    new.project_id := v_project;
  else
    if new.user_id is distinct from old.user_id
       or (new.task_id is distinct from old.task_id and new.task_id is not null)
       or new.started_at is distinct from old.started_at then
      raise exception 'A session''s task and start do not change.' using errcode = '23514';
    end if;
    -- The project is the database's to keep (a deleted project empties it).
    if new.project_id is not null and new.project_id is distinct from old.project_id then
      new.project_id := old.project_id;
    end if;
  end if;
  if new.ended_at is not null and new.minutes is null then
    -- A clock left running for days was forgotten: twelve hours at most.
    new.minutes := least(720, greatest(0, round(extract(epoch from (new.ended_at - new.started_at)) / 60)))::smallint;
  end if;
  return new;
end;
$$;

create trigger mas_work_sessions_prepare
  before insert or update on public.mas_work_sessions
  for each row execute function public.mas_work_sessions_prepare();

-- ----------------------------------------------------------------------------
-- 6. A monthly goal belongs to a project, one per project and month
-- ----------------------------------------------------------------------------

-- A goal without a project becomes a project of its own; the tasks of its
-- weeks that had no project follow it.
do $$
declare
  v_goal    record;
  v_project uuid;
begin
  for v_goal in select id, user_id, title from public.mas_monthly_goals where project_id is null order by created_at loop
    insert into public.mas_projects (user_id, title)
    values (v_goal.user_id, left(btrim(v_goal.title), 120))
    returning id into v_project;
    update public.mas_monthly_goals set project_id = v_project where id = v_goal.id;
  end loop;
end;
$$;

update public.mas_tasks t
   set project_id = g.project_id
  from public.mas_weekly_milestones m
  join public.mas_monthly_goals g on g.id = m.monthly_goal_id
 where t.milestone_id = m.id and t.project_id is null;

-- Two live goals of one project in the same month: the later ones are archived (kept, not lost).
update public.mas_monthly_goals g
   set status = 'archived'
 where g.status <> 'archived'
   and exists (
     select 1 from public.mas_monthly_goals o
      where o.project_id = g.project_id and o.month_date = g.month_date and o.status <> 'archived'
        and (o.created_at, o.id) < (g.created_at, g.id)
   );

alter table public.mas_monthly_goals
  drop constraint mas_monthly_goals_project_fk,
  alter column project_id set not null,
  add constraint mas_monthly_goals_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete cascade;

create unique index mas_monthly_goals_one_per_month_idx
  on public.mas_monthly_goals (project_id, month_date) where status <> 'archived';

comment on column public.mas_monthly_goals.project_id is
  'The project the goal is this month''s step of. One live goal per project and month; deleted with its project.';

/**
 * As before, and now the goal must name one of the student's projects; a
 * second live goal of the same project and month is refused (23505).
 */
create or replace function public.save_monthly_goal_plan(
  p_goal_id         uuid,
  p_month_date      date,
  p_title           text,
  p_target_minutes  integer,
  p_project_id      uuid default null,
  p_description     text default null,
  p_strategy_note   text default null,
  p_weeks           jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_owner    uuid;
  v_month    date := date_trunc('month', p_month_date)::date;
  v_month_end date := (date_trunc('month', p_month_date) + interval '1 month - 1 day')::date;
  v_week     jsonb;
  v_numbers  integer[];
  v_weights  integer;
  v_minutes  integer;
  v_start    date;
  v_end      date;
  v_exam     boolean;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_goal_id is null or p_month_date is null then
    raise exception 'goal id and month are required' using errcode = '22023';
  end if;
  if p_target_minutes is null or p_target_minutes < 15 or p_target_minutes > 12000 then
    raise exception 'target minutes out of range' using errcode = '22023';
  end if;

  select user_id into v_owner from public.mas_monthly_goals where id = p_goal_id for update;
  if found and v_owner <> v_user then
    raise exception 'goal id already taken' using errcode = '23505';
  end if;

  if p_project_id is null then
    raise exception 'a goal belongs to a project' using errcode = '22023';
  end if;
  if not exists (select 1 from public.mas_projects where id = p_project_id and user_id = v_user) then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.mas_monthly_goals
     where user_id = v_user and project_id = p_project_id and month_date = v_month
       and status <> 'archived' and id <> p_goal_id
  ) then
    raise exception 'the project already has a goal for this month' using errcode = '23505';
  end if;

  -- The weeks are checked before anything is written.
  if p_weeks is not null then
    if jsonb_typeof(p_weeks) <> 'array' or jsonb_array_length(p_weeks) <> 4 then
      raise exception 'a plan has exactly four weeks' using errcode = '22023';
    end if;
    select array_agg((w ->> 'week_number')::int order by (w ->> 'week_number')::int),
           sum((w ->> 'weight_percent')::int),
           sum((w ->> 'allocated_minutes')::int)
      into v_numbers, v_weights, v_minutes
      from jsonb_array_elements(p_weeks) w;
    if v_numbers is distinct from array[1, 2, 3, 4] then
      raise exception 'weeks must be numbered 1 to 4' using errcode = '22023';
    end if;
    if v_weights is distinct from 100 then
      raise exception 'week shares must add up to 100' using errcode = '22023';
    end if;
    if v_minutes is distinct from p_target_minutes then
      raise exception 'week minutes must add up to the goal' using errcode = '22023';
    end if;
    for v_week in select * from jsonb_array_elements(p_weeks) loop
      v_start := (v_week ->> 'week_start')::date;
      v_end := (v_week ->> 'week_end')::date;
      if v_start is null or v_end is null or v_start > v_end or v_start < v_month or v_end > v_month_end then
        raise exception 'a week falls outside its month' using errcode = '22023';
      end if;
    end loop;
  end if;

  insert into public.mas_monthly_goals (
    id, user_id, project_id, month_date, title, description, target_total_minutes, strategy_note
  ) values (
    p_goal_id, v_user, p_project_id, v_month, left(btrim(coalesce(p_title, '')), 160),
    nullif(left(btrim(coalesce(p_description, '')), 1000), ''), p_target_minutes,
    nullif(left(btrim(coalesce(p_strategy_note, '')), 1000), '')
  )
  on conflict (id) do update
     set project_id = excluded.project_id,
         month_date = excluded.month_date,
         title = excluded.title,
         description = excluded.description,
         target_total_minutes = excluded.target_total_minutes,
         strategy_note = coalesce(excluded.strategy_note, public.mas_monthly_goals.strategy_note);

  if p_weeks is not null then
    for v_week in select * from jsonb_array_elements(p_weeks) loop
      v_exam := coalesce((v_week ->> 'is_exam_week')::boolean, false);
      insert into public.mas_weekly_milestones (
        user_id, monthly_goal_id, week_number, week_start, week_end, title, focus_note,
        weight_percent, allocated_minutes, is_exam_week, exam_summary
      ) values (
        v_user, p_goal_id, (v_week ->> 'week_number')::int,
        (v_week ->> 'week_start')::date, (v_week ->> 'week_end')::date,
        left(btrim(coalesce(nullif(btrim(v_week ->> 'title'), ''), (v_week ->> 'week_number') || '. hafta')), 200),
        nullif(left(btrim(coalesce(v_week ->> 'focus_note', '')), 500), ''),
        (v_week ->> 'weight_percent')::int, (v_week ->> 'allocated_minutes')::int,
        v_exam, case when v_exam then nullif(left(btrim(coalesce(v_week ->> 'exam_summary', '')), 500), '') end
      )
      on conflict (monthly_goal_id, week_number) do update
         set week_start = excluded.week_start,
             week_end = excluded.week_end,
             title = excluded.title,
             focus_note = excluded.focus_note,
             weight_percent = excluded.weight_percent,
             allocated_minutes = excluded.allocated_minutes,
             is_exam_week = excluded.is_exam_week,
             exam_summary = excluded.exam_summary;
    end loop;
  end if;

  return p_goal_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Per-project totals: measured time, the pool, the pages (new columns at the end)
-- ----------------------------------------------------------------------------
create or replace view public.mas_project_stats
with (security_invoker = true)
as
select
  p.id as project_id,
  coalesce(t.open_count, 0)::int as open_count,
  coalesce(t.done_count, 0)::int as done_count,
  coalesce(t.open_minutes, 0)::int as open_minutes,
  coalesce(t.done_minutes, 0)::int as done_minutes,
  coalesce(g.goal_count, 0)::int as goal_count,
  /** Minutes the MAS stopwatch measured on the project's tasks. */
  coalesce(s.measured_minutes, 0)::int as measured_minutes,
  /** Finished tasks never timed: their estimate stands in for the time. */
  coalesce(u.unmeasured_done_minutes, 0)::int as unmeasured_done_minutes,
  /** Open tasks with no day: the project's pool. */
  coalesce(t.pool_count, 0)::int as pool_count,
  coalesce(pg.page_count, 0)::int as page_count,
  greatest(s.last_session_at, t.last_done_at) as last_worked_at
from public.mas_projects p
left join (
  select project_id,
         count(*) filter (where status = 'todo') as open_count,
         count(*) filter (where status = 'done') as done_count,
         sum(estimated_minutes) filter (where status = 'todo') as open_minutes,
         sum(estimated_minutes) filter (where status = 'done') as done_minutes,
         count(*) filter (where status = 'todo' and scheduled_date is null) as pool_count,
         max(completed_at) as last_done_at
    from public.mas_tasks
   where project_id is not null
   group by project_id
) t on t.project_id = p.id
left join (
  select project_id, count(*) as goal_count
    from public.mas_monthly_goals
   where status <> 'archived'
   group by project_id
) g on g.project_id = p.id
left join (
  select project_id, sum(minutes) as measured_minutes, max(ended_at) as last_session_at
    from public.mas_work_sessions
   where ended_at is not null and project_id is not null
   group by project_id
) s on s.project_id = p.id
left join (
  select t2.project_id, sum(t2.estimated_minutes) as unmeasured_done_minutes
    from public.mas_tasks t2
   where t2.status = 'done' and t2.project_id is not null
     -- A session under a minute measured nothing: the estimate still stands.
     and not exists (select 1 from public.mas_work_sessions w where w.task_id = t2.id and w.ended_at is not null and w.minutes > 0)
   group by t2.project_id
) u on u.project_id = p.id
left join (
  select project_id, count(*) as page_count from public.mas_project_pages group by project_id
) pg on pg.project_id = p.id;

comment on view public.mas_project_stats is
  'Open and finished MAS tasks, measured time, the pool, pages and monthly goals of each project, read as the student.';

revoke all on public.mas_project_stats from anon, public;
grant select on public.mas_project_stats to authenticated;

-- ----------------------------------------------------------------------------
-- 8. Dondur / uyandır
--
-- Freezing puts the project to sleep (until a day, if given), keeps "the
-- first fifteen minutes" for when it wakes, and takes its open dated tasks
-- back to its pool so they neither show in the cockpit nor take study time.
-- It answers with the tasks it moved and their days, so "Geri al" can put
-- them back (thaw_mas_project with p_restore).
-- ----------------------------------------------------------------------------
create or replace function public.freeze_mas_project(
  p_project_id  uuid,
  p_until       date default null,
  p_next        text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_moved jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from public.mas_projects where id = p_project_id and user_id = v_user for update;
  if not found then
    raise exception 'project not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'scheduled_date', t.scheduled_date) order by t.scheduled_date), '[]'::jsonb)
    into v_moved
    from public.mas_tasks t
   where t.user_id = v_user and t.project_id = p_project_id and t.status = 'todo' and t.scheduled_date is not null;

  update public.mas_tasks
     set scheduled_date = null
   where user_id = v_user and project_id = p_project_id and status = 'todo' and scheduled_date is not null;

  update public.mas_projects
     set status = 'paused',
         paused_until = p_until,
         anchor_next = coalesce(nullif(left(btrim(coalesce(p_next, '')), 500), ''), anchor_next)
   where id = p_project_id;

  return jsonb_build_object('moved', v_moved);
end;
$$;

revoke execute on function public.freeze_mas_project(uuid, date, text) from public, anon;
grant execute on function public.freeze_mas_project(uuid, date, text) to authenticated;

/**
 * Wakes the project. With p_restore ([{id, scheduled_date}] from a freeze)
 * the tasks that are still open and still in the pool get their days back.
 */
create or replace function public.thaw_mas_project(p_project_id uuid, p_restore jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_restored integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform 1 from public.mas_projects where id = p_project_id and user_id = v_user for update;
  if not found then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  if p_restore is not null and jsonb_typeof(p_restore) <> 'array' then
    raise exception 'restore must be a list' using errcode = '22023';
  end if;

  update public.mas_projects set status = 'active' where id = p_project_id;

  if p_restore is not null then
    update public.mas_tasks t
       set scheduled_date = (r ->> 'scheduled_date')::date
      from jsonb_array_elements(p_restore) r
     where t.id = (r ->> 'id')::uuid
       and t.user_id = v_user and t.project_id = p_project_id
       and t.status = 'todo' and t.scheduled_date is null
       and (r ->> 'scheduled_date') is not null;
    get diagnostics v_restored = row_count;
  end if;

  return jsonb_build_object('restored', v_restored);
end;
$$;

revoke execute on function public.thaw_mas_project(uuid, jsonb) from public, anon;
grant execute on function public.thaw_mas_project(uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Files of the library in a project (or one of its pages)
-- ----------------------------------------------------------------------------
alter table public.attachments
  add column mas_project_id uuid,
  add column mas_page_id uuid;

alter table public.attachments
  add constraint attachments_mas_project_fk
    foreign key (mas_project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (mas_project_id),
  add constraint attachments_mas_page_fk
    foreign key (mas_page_id, user_id) references public.mas_project_pages (id, user_id)
    on delete set null (mas_page_id),
  -- A file sits on the study side or in a project, never both.
  add constraint attachments_project_apart
    check (mas_project_id is null or (course_id is null and topic_id is null and task_id is null and mistake_id is null));

create index attachments_mas_project_idx on public.attachments (mas_project_id) where mas_project_id is not null;
create index attachments_mas_page_idx on public.attachments (mas_page_id) where mas_page_id is not null;

comment on column public.attachments.mas_project_id is
  'The MAS project the file belongs to (Dosyalar › Projeler). The study side never lists these.';
comment on column public.attachments.mas_page_id is 'The page of that project, when the file belongs to one.';

/**
 * Runs before attachments_prepare (by name). A file put on a page takes the
 * page's project; a file moved to another project, or out of projects, leaves
 * its page; a project's file lets go of any course, topic, task or mistake.
 */
create or replace function public.attachments_mas_place()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project uuid;
  v_page_set boolean;
begin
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
    new.mistake_id := null;
  end if;
  return new;
end;
$$;

create trigger attachments_mas_place
  before insert or update on public.attachments
  for each row execute function public.attachments_mas_place();

-- The library lists each file's project and page too (new columns at the end).
drop function if exists public.file_library();
create function public.file_library()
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
  text_status     text,
  project_id      uuid,
  project_title   text,
  project_color   text,
  project_page_id uuid,
  project_page_title text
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
         end,
         a.mas_project_id, mp.title, mp.color, a.mas_page_id, pp.title
    from public.attachments a
    left join public.courses c on c.id = a.course_id
    left join public.topics t on t.id = a.topic_id
    left join public.tasks k on k.id = a.task_id
    left join public.mas_projects mp on mp.id = a.mas_project_id
    left join public.mas_project_pages pp on pp.id = a.mas_page_id
   order by a.created_at desc
$$;

revoke execute on function public.file_library() from public, anon;
grant execute on function public.file_library() to authenticated;

-- Search finds a file by its project's and page's names too.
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
           public.fold_tr(concat_ws(' ', a.title, a.url, t.title, c.name, c.code, k.title, mp.title, pp.title)) as label,
           x.body, x.body_folded
      from public.attachments a
      left join public.topics t on t.id = a.topic_id
      left join public.courses c on c.id = a.course_id
      left join public.tasks k on k.id = a.task_id
      left join public.mas_projects mp on mp.id = a.mas_project_id
      left join public.mas_project_pages pp on pp.id = a.mas_page_id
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
-- 10. Row level security for the new tables
-- ----------------------------------------------------------------------------
alter table public.mas_project_pages enable row level security;
alter table public.mas_project_links enable row level security;
alter table public.mas_work_sessions enable row level security;
revoke all on table public.mas_project_pages, public.mas_project_links, public.mas_work_sessions from anon;

create policy "mas_project_pages_select_own" on public.mas_project_pages
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_project_pages_insert_own" on public.mas_project_pages
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_project_pages_update_own" on public.mas_project_pages
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_project_pages_delete_own" on public.mas_project_pages
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mas_project_links_select_own" on public.mas_project_links
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_project_links_insert_own" on public.mas_project_links
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_project_links_update_own" on public.mas_project_links
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_project_links_delete_own" on public.mas_project_links
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mas_work_sessions_select_own" on public.mas_work_sessions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_work_sessions_insert_own" on public.mas_work_sessions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_work_sessions_update_own" on public.mas_work_sessions
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_work_sessions_delete_own" on public.mas_work_sessions
  for delete to authenticated using ((select auth.uid()) = user_id);
