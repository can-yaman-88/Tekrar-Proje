-- =============================================================================
-- MAS: monthly goals (M1, M2… to a model) and their four weekly milestones
-- (W1, W2…), and the link from a MAS task to the milestone it serves.
--
-- A goal is a month's aim for a side project ("Portfolyo sitesini yayına al",
-- 6 hours). Its month is cut into four weeks; a week with an exam is a
-- "koruma haftası" and gets a smaller share. The cut and the shares are made
-- in code (_shared/domain/mas-goals.ts) and written here in one go, so the
-- four shares always add up to 100 and the minutes to the goal's total —
-- which is why the app may change a milestone's title, note and status
-- directly, but its minutes, share and dates only through
-- save_monthly_goal_plan.
--
-- The glass wall still stands: nothing here reads or writes a study table.
-- Exams are read by the app and by mas-manage (a select), never from SQL.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- Monthly goals
-- ----------------------------------------------------------------------------
create table public.mas_monthly_goals (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  /** Empty: a goal of its own, not tied to a side project. */
  project_id            uuid,
  /** Always the first day of the month. */
  month_date            date not null check (month_date = date_trunc('month', month_date)::date),
  title                 text not null check (char_length(btrim(title)) between 1 and 160),
  description           text check (description is null or char_length(description) <= 1000),
  /** Deep work the goal is expected to take over the month; the four weeks share it. */
  target_total_minutes  integer not null default 360 check (target_total_minutes between 15 and 12000),
  status                text not null default 'active' check (status in ('active', 'completed', 'archived')),
  /** How the month was cut: exam weeks, where the weight went. Written by the planner, editable. */
  strategy_note         text check (strategy_note is null or char_length(strategy_note) <= 1000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint mas_monthly_goals_id_user_key unique (id, user_id),
  constraint mas_monthly_goals_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (project_id)
);

comment on table public.mas_monthly_goals is
  'MAS monthly goals (M1, M2… to a model). Never written by a study-side function.';

create index mas_monthly_goals_month_idx on public.mas_monthly_goals (user_id, month_date, created_at);
create index mas_monthly_goals_project_idx on public.mas_monthly_goals (project_id) where project_id is not null;

create trigger mas_monthly_goals_set_updated_at
  before update on public.mas_monthly_goals
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Weekly milestones: the four weeks of a goal
-- ----------------------------------------------------------------------------
create table public.mas_weekly_milestones (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  monthly_goal_id    uuid not null,
  week_number        integer not null check (week_number between 1 and 4),
  week_start         date not null,
  week_end           date not null,
  /** What the week should deliver. */
  title              text not null check (char_length(btrim(title)) between 1 and 200),
  focus_note         text check (focus_note is null or char_length(focus_note) <= 500),
  /** The week's share of the goal; the four add up to 100. */
  weight_percent     integer not null check (weight_percent between 0 and 100),
  allocated_minutes  integer not null check (allocated_minutes between 0 and 12000),
  /** An exam falls in the week: it was given a smaller share. */
  is_exam_week       boolean not null default false,
  exam_summary       text check (exam_summary is null or char_length(exam_summary) <= 500),
  status             text not null default 'pending' check (status in ('pending', 'active', 'completed')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint mas_weekly_milestones_id_user_key unique (id, user_id),
  constraint mas_weekly_milestones_week_key unique (monthly_goal_id, week_number),
  constraint mas_weekly_milestones_goal_fk
    foreign key (monthly_goal_id, user_id) references public.mas_monthly_goals (id, user_id)
    on delete cascade,
  constraint mas_weekly_milestones_dates check (week_start <= week_end),
  constraint mas_weekly_milestones_exam_summary check (exam_summary is null or is_exam_week)
);

comment on table public.mas_weekly_milestones is
  'The four weeks of a MAS monthly goal (W1, W2… to a model). Minutes, shares and dates change only through save_monthly_goal_plan.';

create index mas_weekly_milestones_week_idx on public.mas_weekly_milestones (user_id, week_start);

create trigger mas_weekly_milestones_set_updated_at
  before update on public.mas_weekly_milestones
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- A MAS task may serve a milestone: its minutes count toward the week and the month.
-- ----------------------------------------------------------------------------
alter table public.mas_tasks add column milestone_id uuid;
alter table public.mas_tasks
  add constraint mas_tasks_milestone_fk
    foreign key (milestone_id, user_id) references public.mas_weekly_milestones (id, user_id)
    on delete set null (milestone_id);

comment on column public.mas_tasks.milestone_id is
  'The weekly milestone the task serves; done, its minutes count toward the week and its monthly goal.';

create index mas_tasks_milestone_idx on public.mas_tasks (milestone_id) where milestone_id is not null;

-- ----------------------------------------------------------------------------
-- Row level security. Goals and milestones are written through the RPCs
-- below; the app may change only what cannot break the four shares.
-- ----------------------------------------------------------------------------
alter table public.mas_monthly_goals enable row level security;
alter table public.mas_weekly_milestones enable row level security;
revoke all on table public.mas_monthly_goals, public.mas_weekly_milestones from anon;

create policy "mas_monthly_goals_select_own" on public.mas_monthly_goals
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_monthly_goals_update_own" on public.mas_monthly_goals
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_monthly_goals_delete_own" on public.mas_monthly_goals
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mas_weekly_milestones_select_own" on public.mas_weekly_milestones
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_weekly_milestones_update_own" on public.mas_weekly_milestones
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke insert, update, delete on public.mas_monthly_goals from authenticated;
grant update (project_id, title, description, status, strategy_note) on public.mas_monthly_goals to authenticated;
grant delete on public.mas_monthly_goals to authenticated;

revoke insert, update, delete on public.mas_weekly_milestones from authenticated;
grant update (title, focus_note, status) on public.mas_weekly_milestones to authenticated;

-- ----------------------------------------------------------------------------
-- Per-project totals for the monthly page: all time, as the student (RLS).
-- ----------------------------------------------------------------------------
create view public.mas_project_stats
with (security_invoker = true)
as
select
  p.id as project_id,
  coalesce(t.open_count, 0)::int as open_count,
  coalesce(t.done_count, 0)::int as done_count,
  coalesce(t.open_minutes, 0)::int as open_minutes,
  coalesce(t.done_minutes, 0)::int as done_minutes,
  coalesce(g.goal_count, 0)::int as goal_count
from public.mas_projects p
left join (
  select project_id,
         count(*) filter (where status = 'todo') as open_count,
         count(*) filter (where status = 'done') as done_count,
         sum(estimated_minutes) filter (where status = 'todo') as open_minutes,
         sum(estimated_minutes) filter (where status = 'done') as done_minutes
    from public.mas_tasks
   where project_id is not null
   group by project_id
) t on t.project_id = p.id
left join (
  select project_id, count(*) as goal_count
    from public.mas_monthly_goals
   where project_id is not null and status <> 'archived'
   group by project_id
) g on g.project_id = p.id;

comment on view public.mas_project_stats is
  'Open and finished MAS tasks, their minutes and the monthly goals of each side project, read as the student.';

revoke all on public.mas_project_stats from anon, public;
grant select on public.mas_project_stats to authenticated;

-- ----------------------------------------------------------------------------
-- A goal and its four weeks, written in one go.
--
-- Creates the goal under the id the app chose, or updates it; with p_weeks it
-- (re)writes the four milestones in place, by week number, so tasks already
-- linked to a week stay linked and a finished week stays finished. The four
-- shares must add up to 100 and the minutes to p_target_minutes.
--
-- p_weeks: [{week_number, week_start, week_end, title, focus_note,
--            weight_percent, allocated_minutes, is_exam_week, exam_summary}]
-- ----------------------------------------------------------------------------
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
  if p_project_id is not null
     and not exists (select 1 from public.mas_projects where id = p_project_id and user_id = v_user) then
    raise exception 'project not found' using errcode = 'P0002';
  end if;

  select user_id into v_owner from public.mas_monthly_goals where id = p_goal_id for update;
  if found and v_owner <> v_user then
    raise exception 'goal id already taken' using errcode = '23505';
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

revoke execute on function public.save_monthly_goal_plan(uuid, date, text, integer, uuid, text, text, jsonb) from public, anon;
grant execute on function public.save_monthly_goal_plan(uuid, date, text, integer, uuid, text, text, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- "Günlere görev olarak dağıt": a milestone becomes two to four MAS tasks on
-- the days of its week, deep work on the goal's project, linked back to it.
--
-- The app picks the days (the free capacity it computed), the minutes and the
-- ids, so a replayed write lands once. p_tasks: [{id, title, scheduled_date,
-- estimated_minutes}]. The milestone becomes active.
-- ----------------------------------------------------------------------------
create or replace function public.distribute_milestone_to_tasks(p_milestone_id uuid, p_tasks jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := auth.uid();
  v_milestone  public.mas_weekly_milestones%rowtype;
  v_project    uuid;
  v_task       jsonb;
  v_id         uuid;
  v_date       date;
  v_minutes    integer;
  v_title      text;
  v_ids        uuid[] := '{}';
  v_created    integer := 0;
  v_rows       integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_milestone
    from public.mas_weekly_milestones
   where id = p_milestone_id and user_id = v_user
   for update;
  if not found then
    raise exception 'milestone not found' using errcode = 'P0002';
  end if;

  if p_tasks is null or jsonb_typeof(p_tasks) <> 'array' or jsonb_array_length(p_tasks) not between 1 and 4 then
    raise exception 'one to four tasks' using errcode = '22023';
  end if;

  select project_id into v_project from public.mas_monthly_goals where id = v_milestone.monthly_goal_id;

  -- Everything is checked first: a bad entry writes nothing.
  for v_task in select * from jsonb_array_elements(p_tasks) loop
    v_date := (v_task ->> 'scheduled_date')::date;
    v_minutes := (v_task ->> 'estimated_minutes')::int;
    if (v_task ->> 'id') is null then
      raise exception 'every task needs an id' using errcode = '22023';
    end if;
    if v_date is null or v_date < v_milestone.week_start or v_date > v_milestone.week_end then
      raise exception 'a task falls outside the milestone''s week' using errcode = '22023';
    end if;
    if v_minutes is null or v_minutes < 5 or v_minutes > 480 then
      raise exception 'task minutes out of range' using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(v_task ->> 'title', ''))) = 0 then
      raise exception 'every task needs a title' using errcode = '22023';
    end if;
  end loop;

  for v_task in select * from jsonb_array_elements(p_tasks) loop
    v_id := (v_task ->> 'id')::uuid;
    v_title := left(regexp_replace(btrim(v_task ->> 'title'), '\s+', ' ', 'g'), 200);
    insert into public.mas_tasks (
      id, user_id, project_id, milestone_id, title, scheduled_date, estimated_minutes, consumes_capacity
    ) values (
      v_id, v_user, v_project, v_milestone.id, v_title,
      (v_task ->> 'scheduled_date')::date, (v_task ->> 'estimated_minutes')::int, true
    )
    on conflict (id) do nothing;
    get diagnostics v_rows = row_count;
    v_created := v_created + v_rows;

    -- An id that already belongs to someone else's row is not this task.
    if not exists (select 1 from public.mas_tasks where id = v_id and user_id = v_user) then
      raise exception 'task id already taken' using errcode = '23505';
    end if;
    v_ids := v_ids || v_id;
  end loop;

  update public.mas_weekly_milestones set status = 'active'
   where id = v_milestone.id and status = 'pending';

  return jsonb_build_object('created', v_created, 'task_ids', to_jsonb(v_ids));
end;
$$;

revoke execute on function public.distribute_milestone_to_tasks(uuid, jsonb) from public, anon;
grant execute on function public.distribute_milestone_to_tasks(uuid, jsonb) to authenticated;
