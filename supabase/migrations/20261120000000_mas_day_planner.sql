-- =============================================================================
-- MAS as a day planner ("Günüm", /projects/day): the projects keep their
-- workshop, and the same MAS tasks now also run an everyday planner.
--
--   · A task can have a time of day (start_time: a block on the day's
--     timeline), a priority (0 none … 3 high) and a checklist of small steps.
--   · Routines (mas_routines): "Spor 45 dk, Pzt Çar Cum 07:30". Each day of a
--     routine becomes an ordinary MAS task of that day — written by
--     ensure_mas_routine_tasks, once per routine and day (routine_id +
--     routine_date), for today and the days ahead only. Changing a routine
--     changes its open tasks from today on; a day taken out of it (or the
--     routine paused, ended or deleted) takes its open task with it. A task
--     moved to another day by hand keeps its day and its time.
--   · The day itself (mas_day_plans): the day's intention ("Günün odağı"),
--     an evening note and energy, and "Günü kapat": the day's open tasks go to
--     the next day (or the pool), routine ones are skipped (they come again),
--     and what was moved is kept so reopen_mas_day can put it back.
--
-- The glass wall still stands: nothing here reads or writes a study table,
-- and no study function calls these. The study side sees routine work through
-- _shared/mas-load.ts (a select), including routine days not written yet.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. A checklist: [{id, text, done}], at most 30 small steps
-- ----------------------------------------------------------------------------
create or replace function public.mas_checklist_valid(p_items jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_items) = 'array'
     and jsonb_array_length(p_items) <= 30
     and not exists (
       select 1
         from jsonb_array_elements(p_items) item
        where jsonb_typeof(item) <> 'object'
           or jsonb_typeof(item -> 'id') is distinct from 'string'
           or char_length(item ->> 'id') not between 1 and 40
           or jsonb_typeof(item -> 'text') is distinct from 'string'
           or char_length(btrim(item ->> 'text')) not between 1 and 200
           or jsonb_typeof(item -> 'done') is distinct from 'boolean'
     )
$$;

comment on function public.mas_checklist_valid(jsonb) is
  'A MAS checklist: an array of at most 30 {id, text (1–200), done} objects.';

-- ----------------------------------------------------------------------------
-- 2. Routines
-- ----------------------------------------------------------------------------
create table public.mas_routines (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  /** Empty: an everyday routine (spor, alışveriş); a project's: a habit of the project. */
  project_id         uuid,
  title              text not null check (char_length(btrim(title)) between 1 and 200),
  note               text check (note is null or char_length(note) <= 2000),
  /** ISO weekdays it comes on: 1 Monday … 7 Sunday; all seven is every day. */
  weekdays           smallint[] not null
                       check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  start_time         time,
  estimated_minutes  integer not null default 15 check (estimated_minutes between 5 and 480),
  /** Left out on insert, it follows the project, as a task's does. */
  consumes_capacity  boolean not null,
  priority           smallint not null default 0 check (priority between 0 and 3),
  /** Steps copied, unticked, onto each day's task. */
  checklist          jsonb not null default '[]'::jsonb check (public.mas_checklist_valid(checklist)),
  /** The first day it comes on (the student's today when left out). */
  starts_on          date not null,
  ends_on            date,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint mas_routines_id_user_key unique (id, user_id),
  constraint mas_routines_project_fk
    foreign key (project_id, user_id) references public.mas_projects (id, user_id)
    on delete set null (project_id),
  constraint mas_routines_dates check (ends_on is null or ends_on >= starts_on)
);

comment on table public.mas_routines is
  'MAS routines (R… to a model): recurring everyday or project work, written into one MAS task per day. Never written by a study-side function.';

create index mas_routines_user_idx on public.mas_routines (user_id, active, created_at);
create index mas_routines_project_idx on public.mas_routines (project_id) where project_id is not null;

create trigger mas_routines_set_updated_at
  before update on public.mas_routines
  for each row execute function public.set_updated_at();

/**
 * A routine's words are trimmed, its days sorted once each, its first day is
 * the student's today when left out, its capacity follows its project, and a
 * student keeps at most 50 routines.
 */
create or replace function public.mas_routines_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.weekdays := array(select distinct d from unnest(new.weekdays) d order by d);
  if tg_op = 'INSERT' then
    if (select count(*) from public.mas_routines r where r.user_id = new.user_id) >= 50 then
      raise exception 'En fazla 50 rutin olabilir.' using errcode = '23514';
    end if;
    new.starts_on := coalesce(new.starts_on, public.user_today(new.user_id));
    if new.consumes_capacity is null then
      new.consumes_capacity := new.project_id is not null;
    end if;
  elsif new.user_id is distinct from old.user_id then
    raise exception 'A routine stays with its student.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger mas_routines_prepare
  before insert or update on public.mas_routines
  for each row execute function public.mas_routines_prepare();

-- ----------------------------------------------------------------------------
-- 3. Tasks: a time of day, a priority, a checklist, the routine they came from
-- ----------------------------------------------------------------------------
alter table public.mas_tasks
  add column start_time    time,
  add column priority      smallint not null default 0 check (priority between 0 and 3),
  add column checklist     jsonb not null default '[]'::jsonb,
  add column routine_id    uuid,
  add column routine_date  date;

alter table public.mas_tasks
  add constraint mas_tasks_checklist_valid check (public.mas_checklist_valid(checklist)),
  add constraint mas_tasks_routine_fk
    foreign key (routine_id, user_id) references public.mas_routines (id, user_id)
    on delete set null (routine_id);

comment on column public.mas_tasks.start_time is 'Günüm: the time of day the task is planned for (a block on the timeline); only with a day.';
comment on column public.mas_tasks.priority is '0 none, 1 low, 2 medium, 3 high.';
comment on column public.mas_tasks.checklist is 'Small steps of the task: [{id, text, done}], at most 30.';
comment on column public.mas_tasks.routine_id is 'The routine that wrote the task (one task per routine and day).';
comment on column public.mas_tasks.routine_date is 'The day of the routine the task is for; stays when the task is moved by hand.';

-- One task per routine and day, however often the days are made.
create unique index mas_tasks_routine_day_idx on public.mas_tasks (routine_id, routine_date) where routine_id is not null;
create index mas_tasks_day_time_idx on public.mas_tasks (user_id, scheduled_date, start_time) where scheduled_date is not null;

/**
 * As before (a page brings its project, the capacity follows the project,
 * completed_at follows the status), and now: a task with no day has no time.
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
  if new.scheduled_date is null then
    new.start_time := null;
  end if;
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. The days of a routine, written once each
-- ----------------------------------------------------------------------------

/**
 * Writes the routines' tasks for p_days days from p_from (today when left
 * out; never a day before the student's today), at most 42 days. A routine of
 * a frozen or finished project writes nothing. Answers with how many tasks
 * were written; a day already written (or skipped, or moved) is left alone.
 */
create or replace function public.ensure_mas_routine_tasks(p_from date default null, p_days integer default 14)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_today  date;
  v_from   date;
  v_to     date;
  v_count  integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_today := public.user_today(v_user);
  v_from := greatest(coalesce(p_from, v_today), v_today);
  v_to := v_from + least(greatest(coalesce(p_days, 14), 1), 42) - 1;

  insert into public.mas_tasks (
    user_id, project_id, title, note, scheduled_date, start_time, estimated_minutes,
    consumes_capacity, priority, checklist, routine_id, routine_date
  )
  select r.user_id, r.project_id, r.title, r.note, d.day, r.start_time, r.estimated_minutes,
         r.consumes_capacity, r.priority,
         coalesce((select jsonb_agg(jsonb_set(item, '{done}', 'false'::jsonb)) from jsonb_array_elements(r.checklist) item), '[]'::jsonb),
         r.id, d.day
    from public.mas_routines r
    cross join lateral (
      select g::date as day from generate_series(greatest(v_from, r.starts_on), least(v_to, coalesce(r.ends_on, v_to)), interval '1 day') g
    ) d
    left join public.mas_projects p on p.id = r.project_id
   where r.user_id = v_user
     and r.active
     and extract(isodow from d.day)::smallint = any (r.weekdays)
     and (r.project_id is null or p.status = 'active')
  on conflict (routine_id, routine_date) where routine_id is not null do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.ensure_mas_routine_tasks(date, integer) from public, anon;
grant execute on function public.ensure_mas_routine_tasks(date, integer) to authenticated;

/**
 * A routine changed: its open tasks from today on follow it. A day taken out
 * (or the routine paused or ended) takes its open task away; the rest take
 * the new words, minutes and priority, and the new time where the task is
 * still on its own day.
 */
create or replace function public.mas_routines_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := public.user_today(old.user_id);
begin
  if tg_op = 'DELETE' then
    delete from public.mas_tasks t
     where t.user_id = old.user_id and t.routine_id = old.id and t.status = 'todo' and t.routine_date >= v_today;
    return old;
  end if;

  delete from public.mas_tasks t
   where t.user_id = new.user_id and t.routine_id = new.id and t.status = 'todo' and t.routine_date >= v_today
     and (not new.active
          or extract(isodow from t.routine_date)::smallint <> all (new.weekdays)
          or t.routine_date < new.starts_on
          or (new.ends_on is not null and t.routine_date > new.ends_on));

  update public.mas_tasks t
     set title = case when new.title is distinct from old.title then new.title else t.title end,
         note = case when new.note is distinct from old.note then new.note else t.note end,
         estimated_minutes = case when new.estimated_minutes is distinct from old.estimated_minutes then new.estimated_minutes else t.estimated_minutes end,
         consumes_capacity = case when new.consumes_capacity is distinct from old.consumes_capacity then new.consumes_capacity else t.consumes_capacity end,
         priority = case when new.priority is distinct from old.priority then new.priority else t.priority end,
         project_id = case when new.project_id is distinct from old.project_id then new.project_id else t.project_id end,
         start_time = case
           when new.start_time is distinct from old.start_time and t.scheduled_date = t.routine_date then new.start_time
           else t.start_time
         end
   where t.user_id = new.user_id and t.routine_id = new.id and t.status = 'todo' and t.routine_date >= v_today;
  return new;
end;
$$;

create trigger mas_routines_follow_update
  after update on public.mas_routines
  for each row execute function public.mas_routines_follow();

create trigger mas_routines_follow_delete
  before delete on public.mas_routines
  for each row execute function public.mas_routines_follow();

-- ----------------------------------------------------------------------------
-- 5. The day: its intention, its evening note, and "Günü kapat"
-- ----------------------------------------------------------------------------
create table public.mas_day_plans (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  day         date not null,
  /** Günün odağı: what would make the day a good one. */
  intention   text check (intention is null or char_length(intention) <= 500),
  /** Gün sonu notu. */
  reflection  text check (reflection is null or char_length(reflection) <= 2000),
  /** How the day felt, 1 (drained) … 5 (full of energy). */
  energy      smallint check (energy is null or energy between 1 and 5),
  /** "Günü kapat" was pressed; reopen_mas_day empties it. */
  closed_at   timestamptz,
  /** What closing the day moved or skipped: [{id, from, to, start_time, skipped}], for reopen_mas_day. */
  carried     jsonb not null default '[]'::jsonb check (jsonb_typeof(carried) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  primary key (user_id, day)
);

comment on table public.mas_day_plans is
  'Günüm: a day''s intention, evening note and energy, and what closing it moved. Never written by a study-side function.';

create trigger mas_day_plans_set_updated_at
  before update on public.mas_day_plans
  for each row execute function public.set_updated_at();

/** Empty words are no words. */
create or replace function public.mas_day_plans_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.intention := nullif(btrim(coalesce(new.intention, '')), '');
  new.reflection := nullif(btrim(coalesce(new.reflection, '')), '');
  return new;
end;
$$;

create trigger mas_day_plans_prepare
  before insert or update on public.mas_day_plans
  for each row execute function public.mas_day_plans_prepare();

/**
 * "Günü kapat": the day's open tasks move to p_move_to (the next day when left
 * out) or, with p_to_pool, lose their day; a routine's task is skipped instead
 * (the routine comes again). A moved task leaves its time behind. The day is
 * marked closed, with the evening note when given, and what moved is kept so
 * reopen_mas_day can put it back. Closing a day twice moves what is open now.
 */
create or replace function public.close_mas_day(
  p_day         date,
  p_move_to     date default null,
  p_to_pool     boolean default false,
  p_reflection  text default null,
  p_energy      smallint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_to       date;
  v_carried  jsonb;
  v_moved    integer := 0;
  v_skipped  integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_day is null then
    raise exception 'a day is required' using errcode = '22023';
  end if;
  if p_energy is not null and p_energy not between 1 and 5 then
    raise exception 'energy is 1 to 5' using errcode = '22023';
  end if;
  v_to := case when coalesce(p_to_pool, false) then null else coalesce(p_move_to, p_day + 1) end;
  if v_to is not null and v_to <= p_day then
    raise exception 'open tasks move to a later day' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'from', t.scheduled_date, 'to', case when t.routine_id is null then v_to end,
           'start_time', t.start_time, 'skipped', t.routine_id is not null
         ) order by t.start_time nulls last, t.created_at), '[]'::jsonb)
    into v_carried
    from public.mas_tasks t
   where t.user_id = v_user and t.scheduled_date = p_day and t.status = 'todo';

  update public.mas_tasks
     set status = 'skipped'
   where user_id = v_user and scheduled_date = p_day and status = 'todo' and routine_id is not null;
  get diagnostics v_skipped = row_count;

  update public.mas_tasks
     set scheduled_date = v_to, start_time = null
   where user_id = v_user and scheduled_date = p_day and status = 'todo' and routine_id is null;
  get diagnostics v_moved = row_count;

  insert into public.mas_day_plans (user_id, day, reflection, energy, closed_at, carried)
  values (v_user, p_day, left(btrim(coalesce(p_reflection, '')), 2000), p_energy, now(), v_carried)
  on conflict (user_id, day) do update
     set closed_at = now(),
         reflection = coalesce(nullif(left(btrim(coalesce(p_reflection, '')), 2000), ''), public.mas_day_plans.reflection),
         energy = coalesce(p_energy, public.mas_day_plans.energy),
         carried = public.mas_day_plans.carried || v_carried;

  return jsonb_build_object('moved', v_moved, 'skipped', v_skipped, 'to', v_to);
end;
$$;

revoke execute on function public.close_mas_day(date, date, boolean, text, smallint) from public, anon;
grant execute on function public.close_mas_day(date, date, boolean, text, smallint) to authenticated;

/**
 * "Günü yeniden aç": what closing the day moved comes back to it — a task
 * still open and still where it was sent gets its day and time back, a
 * skipped routine task is open again — and the day is no longer closed.
 */
create or replace function public.reopen_mas_day(p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_carried   jsonb;
  v_item      jsonb;
  v_rows      integer;
  v_restored  integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select carried into v_carried from public.mas_day_plans where user_id = v_user and day = p_day for update;
  if not found then
    return jsonb_build_object('restored', 0);
  end if;

  for v_item in select * from jsonb_array_elements(v_carried) loop
    if coalesce((v_item ->> 'skipped')::boolean, false) then
      update public.mas_tasks
         set status = 'todo'
       where id = (v_item ->> 'id')::uuid and user_id = v_user and status = 'skipped';
    else
      update public.mas_tasks
         set scheduled_date = (v_item ->> 'from')::date, start_time = (v_item ->> 'start_time')::time
       where id = (v_item ->> 'id')::uuid and user_id = v_user and status = 'todo'
         and scheduled_date is not distinct from (v_item ->> 'to')::date;
    end if;
    get diagnostics v_rows = row_count;
    v_restored := v_restored + v_rows;
  end loop;

  update public.mas_day_plans set closed_at = null, carried = '[]'::jsonb where user_id = v_user and day = p_day;
  return jsonb_build_object('restored', v_restored);
end;
$$;

revoke execute on function public.reopen_mas_day(date) from public, anon;
grant execute on function public.reopen_mas_day(date) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Row level security
-- ----------------------------------------------------------------------------
alter table public.mas_routines enable row level security;
alter table public.mas_day_plans enable row level security;
revoke all on table public.mas_routines, public.mas_day_plans from anon;

create policy "mas_routines_select_own" on public.mas_routines
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_routines_insert_own" on public.mas_routines
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_routines_update_own" on public.mas_routines
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_routines_delete_own" on public.mas_routines
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mas_day_plans_select_own" on public.mas_day_plans
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mas_day_plans_insert_own" on public.mas_day_plans
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mas_day_plans_update_own" on public.mas_day_plans
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mas_day_plans_delete_own" on public.mas_day_plans
  for delete to authenticated using ((select auth.uid()) = user_id);

-- The app writes a day's words (an upsert sets its key columns too); closing
-- and reopening (closed_at, carried) go through the RPCs.
revoke insert, update on public.mas_day_plans from authenticated;
grant insert (user_id, day, intention, reflection, energy) on public.mas_day_plans to authenticated;
grant update (user_id, day, intention, reflection, energy) on public.mas_day_plans to authenticated;
