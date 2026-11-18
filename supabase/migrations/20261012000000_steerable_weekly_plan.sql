-- =============================================================================
-- A weekly plan the student can steer, preview and take back.
--
-- Until now "Haftalık planı oluştur" was one-way: apply_weekly_plan deleted the
-- week's untouched plan and wrote a new one, and nothing remembered what had
-- been there. A week that went sideways — an exam moved up, a busy Wednesday,
-- a course that suddenly needs all the attention — could only be re-rolled,
-- never steered, and a bad roll could not be undone.
--
-- Now every plan is a RUN:
--
--   · the student may say what this week should look like, in their own words
--     ("diferansiyele ağırlık ver, cuma hafif olsun"); the Edge Function turns
--     that into planner settings, and the run keeps both;
--   · a manual plan is first a PREVIEW: the rows it would write, and the exact
--     set of tasks it would replace. Applying checks that set is still the
--     same — if the student ticked one of them meanwhile, the preview is stale
--     and has to be made again, rather than writing a plan for a week that no
--     longer exists;
--   · applying snapshots every task it deletes, and stamps what it inserts with
--     the run's id, so revert_weekly_plan_run() can put the week back;
--   · something said to hold "every week" becomes a standing directive, which
--     the Monday job honours too.
--
-- The planner's idea of "untouched" also grows up here, to the one
-- set_topics_in_study_cycle already uses: a focus-timer stretch, an
-- attachment, a check-in update, a mistake, a priority mark or days fixed by
-- hand all mean the student has put a hand on the task.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Runs.
-- ----------------------------------------------------------------------------
create table public.weekly_plan_runs (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  week_start         date not null,
  week_end           date not null,
  -- Set when only this one day was planned again.
  day                date,
  source             text not null check (source in ('manual', 'auto')),
  status             text not null default 'preview' check (status in ('preview', 'applied', 'reverted')),
  request_text       text check (char_length(request_text) <= 1000),
  -- The planner settings this run used: this week's request on top of the standing ones.
  directives         jsonb not null default '{}'::jsonb,
  -- {lines, standing, warnings}: what the request was understood as, in words.
  interpretation     jsonb not null default '{}'::jsonb,
  -- {label, directives}: what this run adds to the standing directives when applied.
  standing           jsonb,
  -- The rows to write. Emptied once applied: from then on they are tasks.
  plan               jsonb not null default '[]'::jsonb,
  -- The tasks the preview promised to replace; applying insists on the same set.
  expected_removals  uuid[] not null default '{}',
  -- Counts, minutes per course, removed titles and notes, for the history list.
  summary            jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  applied_at         timestamptz,
  reverted_at        timestamptz,

  constraint weekly_plan_runs_id_user_key unique (id, user_id),
  constraint weekly_plan_runs_range_check check (week_end >= week_start),
  constraint weekly_plan_runs_day_check check (day is null or day between week_start and week_end)
);

comment on table public.weekly_plan_runs is
  'Every weekly plan: its request, its preview, what it replaced, and whether it was taken back.';

create index weekly_plan_runs_user_created_idx on public.weekly_plan_runs (user_id, created_at desc);

alter table public.weekly_plan_runs enable row level security;

create policy "weekly_plan_runs_select_own" on public.weekly_plan_runs
  for select to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 2. What a run deleted, row by row, so it can come back.
-- ----------------------------------------------------------------------------
create table public.weekly_plan_run_deletions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  run_id      uuid not null,
  task_id     uuid not null,
  snapshot    jsonb not null,
  created_at  timestamptz not null default now(),

  constraint weekly_plan_run_deletions_run_fk
    foreign key (run_id, user_id) references public.weekly_plan_runs (id, user_id) on delete cascade
);

create index weekly_plan_run_deletions_run_idx on public.weekly_plan_run_deletions (run_id);
create index weekly_plan_run_deletions_user_idx on public.weekly_plan_run_deletions (user_id);

alter table public.weekly_plan_run_deletions enable row level security;

create policy "weekly_plan_run_deletions_select_own" on public.weekly_plan_run_deletions
  for select to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 3. Tasks remember which plan wrote them, and why.
-- ----------------------------------------------------------------------------
alter table public.tasks
  add column origin_plan_run_id uuid references public.weekly_plan_runs (id) on delete set null,
  add column plan_reason text check (char_length(plan_reason) <= 300);

comment on column public.tasks.origin_plan_run_id is 'The weekly plan run that wrote this task; its undo removes it.';
comment on column public.tasks.plan_reason is 'Why the weekly planner chose this task, in Turkish, for "Neden bu görev?".';

create index tasks_origin_plan_run_idx on public.tasks (origin_plan_run_id) where origin_plan_run_id is not null;

-- ----------------------------------------------------------------------------
-- 4. Standing directives: what the student wants of every week.
-- ----------------------------------------------------------------------------
create table public.plan_standing_directives (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  label              text not null check (char_length(label) between 1 and 500),
  directives         jsonb not null,
  created_by_run_id  uuid references public.weekly_plan_runs (id) on delete set null,
  created_at         timestamptz not null default now()
);

comment on table public.plan_standing_directives is
  'Planner settings the student asked for every week ("pazartesileri hafif tut"). The Monday job honours them too.';

create index plan_standing_directives_user_idx on public.plan_standing_directives (user_id, created_at);

alter table public.plan_standing_directives enable row level security;

create policy "plan_standing_directives_select_own" on public.plan_standing_directives
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "plan_standing_directives_delete_own" on public.plan_standing_directives
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. Which generated tasks a plan may replace between two dates.
--
--    The one definition the Edge Function (to plan around them and show them
--    in the preview) and apply_weekly_plan_run (to delete them) share. Groups
--    are judged whole: a container with a step that is not replaceable stays
--    and shelters its steps, and a step goes only with its container.
-- ----------------------------------------------------------------------------
create or replace function public.weekly_plan_removable_task_ids(p_user_id uuid, p_from date, p_to date)
returns uuid[]
language sql
stable
security invoker
set search_path = ''
as $$
  with candidate as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = p_user_id
       and t.source = 'ai_weekly_plan'
       and t.status = 'pending'
       and t.completed_count = 0
       and t.rescheduled_from_task_id is null
       and not t.is_priority
       and t.day_allocations is null
       and t.due_date between p_from and p_to
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (select 1 from public.focus_sessions f where f.task_id = t.id)
       and not exists (select 1 from public.attachments a where a.task_id = t.id)
       and not exists (select 1 from public.daily_log_task_updates u where u.task_id = t.id)
       and not exists (select 1 from public.topic_mistakes m where m.task_id = t.id)
  ),
  sheltering as (
    select c.id
      from candidate c
     where exists (
       select 1 from public.tasks child
        where child.parent_task_id = c.id
          and child.id not in (select id from candidate)
     )
  ),
  removable as (
    select c.id
      from candidate c
     where c.id not in (select id from sheltering)
       and (
         c.parent_task_id is null
         or c.parent_task_id in (select id from candidate where id not in (select id from sheltering))
       )
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[]) from removable;
$$;

revoke execute on function public.weekly_plan_removable_task_ids(uuid, date, date) from public, anon, authenticated;
grant execute on function public.weekly_plan_removable_task_ids(uuid, date, date) to service_role;

-- ----------------------------------------------------------------------------
-- 6. Applying a previewed run.
-- ----------------------------------------------------------------------------
create or replace function public.apply_weekly_plan_run(p_user_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_run        public.weekly_plan_runs;
  v_from       date;
  v_to         date;
  v_removable  uuid[];
  v_deleted    integer := 0;
  v_inserted   integer := 0;
  v_children   integer := 0;
  v_standing   integer;
begin
  -- One plan change at a time per student: a second apply or an undo waits here.
  perform 1 from public.profiles where id = p_user_id for update;

  select * into v_run
    from public.weekly_plan_runs
   where id = p_run_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'plan_not_found: run %', p_run_id using errcode = 'P0002';
  end if;
  if v_run.status <> 'preview' then
    raise exception 'plan_not_preview: run % is %', p_run_id, v_run.status using errcode = '55000';
  end if;
  if v_run.created_at < now() - interval '1 hour' then
    raise exception 'plan_expired: run % was previewed at %', p_run_id, v_run.created_at using errcode = '55000';
  end if;

  v_from := coalesce(v_run.day, v_run.week_start);
  v_to   := coalesce(v_run.day, v_run.week_end);
  v_removable := public.weekly_plan_removable_task_ids(p_user_id, v_from, v_to);

  -- The preview showed what would go. If that is no longer the same set, the
  -- week has changed under it and the plan was made for a week that is gone.
  if not (v_removable @> v_run.expected_removals and v_run.expected_removals @> v_removable) then
    raise exception 'plan_stale: the week changed after run % was previewed', p_run_id using errcode = '55000';
  end if;

  insert into public.weekly_plan_run_deletions (user_id, run_id, task_id, snapshot)
  select p_user_id, p_run_id, t.id, to_jsonb(t)
    from public.tasks t
   where t.user_id = p_user_id and t.id = any (v_removable);

  -- Steps before containers; the cascade would take them anyway, uncounted.
  with deleted_children as (
    delete from public.tasks t
     where t.user_id = p_user_id and t.id = any (v_removable) and t.parent_task_id is not null
    returning 1
  )
  select count(*) into v_deleted from deleted_children;

  with deleted_parents as (
    delete from public.tasks t
     where t.user_id = p_user_id and t.id = any (v_removable)
    returning 1
  )
  select v_deleted + count(*) into v_deleted from deleted_parents;

  -- Containers first: a step cannot reference a row that is not there yet.
  with inserted as (
    insert into public.tasks
      (id, user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source,
       origin_plan_run_id, plan_reason)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes, n.due_date, 'ai_weekly_plan', p_run_id, left(n.plan_reason, 300)
      from jsonb_to_recordset(v_run.plan) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             plan_reason text)
      join public.topics tp on tp.id = n.topic_id and tp.user_id = p_user_id
     where n.parent_task_id is null
       and n.due_date between v_from and v_to
    returning 1
  )
  select count(*) into v_inserted from inserted;

  with inserted_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, source, origin_plan_run_id, plan_reason)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.parent_task_id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, n.due_date, 'ai_weekly_plan', p_run_id,
           left(n.plan_reason, 300)
      from jsonb_to_recordset(v_run.plan) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             plan_reason text)
      join public.tasks parent on parent.id = n.parent_task_id and parent.user_id = p_user_id
     where n.parent_task_id is not null
       and n.due_date between v_from and v_to
    returning 1
  )
  select count(*) into v_children from inserted_children;

  -- "Her hafta" becomes a standing directive — a bounded list, not a log.
  if v_run.standing is not null and jsonb_typeof(v_run.standing -> 'directives') = 'object' then
    select count(*) into v_standing from public.plan_standing_directives where user_id = p_user_id;
    if v_standing >= 20 then
      raise exception 'too many standing directives' using errcode = '22023';
    end if;
    insert into public.plan_standing_directives (user_id, label, directives, created_by_run_id)
    values (p_user_id, left(coalesce(v_run.standing ->> 'label', 'Kalıcı talimat'), 500),
            v_run.standing -> 'directives', p_run_id);
  end if;

  -- The wall clock, not the transaction's: the undo orders runs by it, and two
  -- applies in one transaction must still come one after the other.
  update public.weekly_plan_runs
     set status     = 'applied',
         applied_at = clock_timestamp(),
         plan       = '[]'::jsonb,
         summary    = summary || jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted + v_children)
   where id = p_run_id;

  -- Previews of the same days were made against the week this run just changed.
  delete from public.weekly_plan_runs
   where user_id = p_user_id and status = 'preview' and id <> p_run_id;

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted + v_children);
end;
$$;

comment on function public.apply_weekly_plan_run(uuid, uuid) is
  'Writes a previewed weekly plan: snapshots and deletes exactly the tasks the preview promised to replace, inserts the plan.';

revoke execute on function public.apply_weekly_plan_run(uuid, uuid) from public, anon, authenticated;
grant execute on function public.apply_weekly_plan_run(uuid, uuid) to service_role;

-- ----------------------------------------------------------------------------
-- 7. Undoing one run. Internal: revert_weekly_plan_run decides the order.
--
--    What the run added goes, unless the student has put a hand on it since.
--    What it deleted comes back — except where a task the run added was kept
--    for the same topic and step: then the old one would only be its twin.
-- ----------------------------------------------------------------------------
create or replace function public.undo_weekly_plan_run(p_user_id uuid, p_run_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_added     integer;
  v_removed   integer := 0;
  v_kept_keys text[];
  v_restored  integer := 0;
  v_children  integer := 0;
begin
  select count(*) into v_added from public.tasks where user_id = p_user_id and origin_plan_run_id = p_run_id;

  with untouched as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = p_user_id
       and t.origin_plan_run_id = p_run_id
       and t.status = 'pending'
       and t.completed_count = 0
       and not t.is_priority
       and t.day_allocations is null
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (select 1 from public.focus_sessions f where f.task_id = t.id)
       and not exists (select 1 from public.attachments a where a.task_id = t.id)
       and not exists (select 1 from public.daily_log_task_updates u where u.task_id = t.id)
       and not exists (select 1 from public.topic_mistakes m where m.task_id = t.id)
  ),
  sheltering as (
    select u.id
      from untouched u
     where exists (
       select 1 from public.tasks child
        where child.parent_task_id = u.id
          and child.id not in (select id from untouched)
     )
  ),
  removable as (
    select u.id, u.parent_task_id
      from untouched u
     where u.id not in (select id from sheltering)
       and (
         u.parent_task_id is null
         or u.parent_task_id in (select id from untouched where id not in (select id from sheltering))
       )
  ),
  removed_children as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is not null and t.user_id = p_user_id
    returning 1
  ),
  removed_parents as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is null and t.user_id = p_user_id
    returning 1
  )
  select (select count(*) from removed_children) + (select count(*) from removed_parents) into v_removed;

  -- What is left of the run is what the student kept.
  select coalesce(array_agg(t.topic_id::text || ':' || t.type::text), '{}'::text[])
    into v_kept_keys
    from public.tasks t
   where t.user_id = p_user_id and t.origin_plan_run_id = p_run_id;

  with restored as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, origin_plan_run_id, plan_reason,
       completed_at, created_at)
    select (d.snapshot ->> 'id')::uuid, p_user_id, (d.snapshot ->> 'topic_id')::uuid, null,
           (d.snapshot ->> 'type')::public.task_type,
           d.snapshot ->> 'title', d.snapshot ->> 'instructions',
           (d.snapshot ->> 'target_count')::smallint,
           coalesce((d.snapshot ->> 'completed_count')::smallint, 0),
           (d.snapshot ->> 'correct_count')::smallint,
           (d.snapshot ->> 'estimated_minutes')::smallint,
           (d.snapshot ->> 'due_date')::date,
           (d.snapshot ->> 'starts_on')::date,
           (d.snapshot ->> 'status')::public.task_status,
           (d.snapshot ->> 'confidence_level')::smallint,
           (d.snapshot ->> 'source')::public.task_source,
           (d.snapshot ->> 'rescheduled_from_task_id')::uuid,
           (d.snapshot ->> 'origin_daily_log_id')::uuid,
           (d.snapshot ->> 'origin_exam_id')::uuid,
           -- The run that first wrote it, so undoing that one still finds it.
           (select r.id from public.weekly_plan_runs r
             where r.id = (d.snapshot ->> 'origin_plan_run_id')::uuid and r.user_id = p_user_id),
           d.snapshot ->> 'plan_reason',
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now())
      from public.weekly_plan_run_deletions d
      join public.topics tp on tp.id = (d.snapshot ->> 'topic_id')::uuid and tp.user_id = p_user_id
     where d.run_id = p_run_id
       and d.user_id = p_user_id
       and d.snapshot ->> 'parent_task_id' is null
       -- A topic taken out of the study loop since gets no plan work back.
       and tp.in_study_cycle
       and not ((d.snapshot ->> 'topic_id') || ':' || (d.snapshot ->> 'type') = any (v_kept_keys))
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_restored from restored;

  with restored_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, origin_plan_run_id, plan_reason,
       completed_at, created_at)
    select (d.snapshot ->> 'id')::uuid, p_user_id, (d.snapshot ->> 'topic_id')::uuid,
           (d.snapshot ->> 'parent_task_id')::uuid,
           (d.snapshot ->> 'type')::public.task_type,
           d.snapshot ->> 'title', d.snapshot ->> 'instructions',
           (d.snapshot ->> 'target_count')::smallint,
           coalesce((d.snapshot ->> 'completed_count')::smallint, 0),
           (d.snapshot ->> 'correct_count')::smallint,
           (d.snapshot ->> 'estimated_minutes')::smallint,
           (d.snapshot ->> 'due_date')::date,
           (d.snapshot ->> 'starts_on')::date,
           (d.snapshot ->> 'status')::public.task_status,
           (d.snapshot ->> 'confidence_level')::smallint,
           (d.snapshot ->> 'source')::public.task_source,
           (d.snapshot ->> 'rescheduled_from_task_id')::uuid,
           (d.snapshot ->> 'origin_daily_log_id')::uuid,
           (d.snapshot ->> 'origin_exam_id')::uuid,
           (select r.id from public.weekly_plan_runs r
             where r.id = (d.snapshot ->> 'origin_plan_run_id')::uuid and r.user_id = p_user_id),
           d.snapshot ->> 'plan_reason',
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now())
      from public.weekly_plan_run_deletions d
      join public.topics tp on tp.id = (d.snapshot ->> 'topic_id')::uuid and tp.user_id = p_user_id
     where d.run_id = p_run_id
       and d.user_id = p_user_id
       and d.snapshot ->> 'parent_task_id' is not null
       and tp.in_study_cycle
       and not ((d.snapshot ->> 'topic_id') || ':' || (d.snapshot ->> 'type') = any (v_kept_keys))
       -- Only when the container is back (or never left).
       and exists (
         select 1 from public.tasks p
          where p.id = (d.snapshot ->> 'parent_task_id')::uuid and p.user_id = p_user_id
       )
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_children from restored_children;

  delete from public.plan_standing_directives where user_id = p_user_id and created_by_run_id = p_run_id;

  update public.weekly_plan_runs
     set status = 'reverted', reverted_at = clock_timestamp()
   where id = p_run_id and user_id = p_user_id;

  return jsonb_build_object(
    'removed', v_removed,
    'kept', v_added - v_removed,
    'restored', v_restored + v_children
  );
end;
$$;

revoke execute on function public.undo_weekly_plan_run(uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. The student's undo.
--
--    A later plan for the same days was built on top of this one — it replaced
--    this run's tasks, and its snapshots hold them. Undoing only the older one
--    would bring back the week before it beside the newer plan. So "undo this
--    plan" means "put these days back as they were before it": every later
--    plan that overlaps it is undone first, newest first.
-- ----------------------------------------------------------------------------
create or replace function public.revert_weekly_plan_run(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_run       record;
  v_later     record;
  v_result    jsonb;
  v_runs      integer := 0;
  v_removed   integer := 0;
  v_kept      integer := 0;
  v_restored  integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  perform 1 from public.profiles where id = v_user for update;

  select id, status, applied_at, coalesce(day, week_start) as from_day, coalesce(day, week_end) as to_day
    into v_run
    from public.weekly_plan_runs
   where id = p_run_id and user_id = v_user
     for update;

  if not found then
    raise exception 'plan_not_found: run %', p_run_id using errcode = 'P0002';
  end if;
  if v_run.status = 'reverted' then
    raise exception 'plan_already_reverted: run %', p_run_id using errcode = '55000';
  end if;
  if v_run.status <> 'applied' then
    raise exception 'plan_not_applied: run %', p_run_id using errcode = '55000';
  end if;

  for v_later in
    select r.id
      from public.weekly_plan_runs r
     where r.user_id = v_user
       and r.status = 'applied'
       and r.id <> p_run_id
       and r.applied_at > v_run.applied_at
       and coalesce(r.day, r.week_start) <= v_run.to_day
       and coalesce(r.day, r.week_end) >= v_run.from_day
     order by r.applied_at desc
  loop
    v_result := public.undo_weekly_plan_run(v_user, v_later.id);
    v_runs := v_runs + 1;
    v_removed := v_removed + (v_result ->> 'removed')::integer;
    v_kept := v_kept + (v_result ->> 'kept')::integer;
    v_restored := v_restored + (v_result ->> 'restored')::integer;
  end loop;

  v_result := public.undo_weekly_plan_run(v_user, p_run_id);

  return jsonb_build_object(
    'runs', v_runs + 1,
    'removed', v_removed + (v_result ->> 'removed')::integer,
    'kept', v_kept + (v_result ->> 'kept')::integer,
    'restored', v_restored + (v_result ->> 'restored')::integer
  );
end;
$$;

comment on function public.revert_weekly_plan_run(uuid) is
  'Puts the days a weekly plan covered back as they were before it, undoing any later plan of the same days first.';

revoke execute on function public.revert_weekly_plan_run(uuid) from public, anon;
grant execute on function public.revert_weekly_plan_run(uuid) to authenticated;
