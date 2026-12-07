-- Faz 4b · 7.1 Loglu Çalışma Kaydı Düzeltme, 7.2 MAS Geri Alma, 7.4 Sınav Ayarları
-- (SARTNAME 7.1, 7.2, 7.4; TASARIM Bölüm C & D Faz 4b; KARARLAR #2)
--
-- 1. 7.1 study_session_edits (audit log) + SECURITY DEFINER public.edit_study_session(...)
--    Updates whitelisted columns only, refuses deletions and group tasks, logs before/after + actor.
--    Table-level RLS on focus_sessions and task_sessions (forbidding outside AI direct UPDATE/DELETE)
--    is NOT touched or weakened.
-- 2. 7.2 mas_undo_batches + SECURITY DEFINER public.revert_mas_change_set(p_batch_id)
--    Strictly MAS side of the glass wall: touches ONLY mas_* tables (zero study tables).
-- 3. 7.4 profiles.quiz_settings jsonb + validator + column-level UPDATE grant to authenticated.

-- ===========================================================================
-- 1. 7.1 Audited study session edits (KARARLAR #2; no delete; RLS untouched)
-- ===========================================================================
create table public.study_session_edits (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  source      text not null,
  session_id  uuid not null,
  actor       text not null default 'claude_chat',
  before_data jsonb not null,
  after_data  jsonb not null,
  note        text,
  created_at  timestamptz not null default now(),

  constraint study_session_edits_source_check check (
    source in ('focus_sessions', 'task_sessions')
  ),
  constraint study_session_edits_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  ),
  constraint study_session_edits_before_object check (jsonb_typeof(before_data) = 'object'),
  constraint study_session_edits_after_object check (jsonb_typeof(after_data) = 'object'),
  constraint study_session_edits_note_length check (
    note is null or char_length(btrim(note)) <= 400
  )
);

comment on table public.study_session_edits is
  'Immutable audit trail written exclusively by public.edit_study_session (7.1, KARARLAR #2).';

create index study_session_edits_user_created_idx
  on public.study_session_edits (user_id, created_at desc);

create index study_session_edits_session_idx
  on public.study_session_edits (user_id, source, session_id, created_at desc);

alter table public.study_session_edits enable row level security;
revoke all on table public.study_session_edits from anon, authenticated;
grant select on public.study_session_edits to authenticated;

create policy "study_session_edits_select_own" on public.study_session_edits
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Audited study session edit RPC: whitelisted fields only, never deletes, preserves table RLS guards.
create or replace function public.edit_study_session(
  p_source        text,
  p_session_id    uuid,
  p_course_id     uuid default null,
  p_topic_id      uuid default null,
  p_task_id       uuid default null,
  p_clear_subject boolean default false,
  p_minutes       integer default null,
  p_started_at    timestamptz default null,
  p_actor         text default null,
  p_note          text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user        uuid := auth.uid();
  v_actor       text;
  v_fs          public.focus_sessions%rowtype;
  v_ts          public.task_sessions%rowtype;
  v_course      uuid;
  v_topic       uuid;
  v_task        uuid;
  v_task_topic  uuid;
  v_topic_course uuid;
  v_minutes     integer;
  v_started     timestamptz;
  v_ended       timestamptz;
  v_before      jsonb;
  v_after       jsonb;
  v_edit_id     uuid;
  v_clean_note  text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if p_source not in ('focus_sessions', 'task_sessions') then
    raise exception 'source must be focus_sessions or task_sessions' using errcode = '22023';
  end if;

  if p_session_id is null then
    raise exception 'session_id is required' using errcode = '22023';
  end if;

  if p_course_id is null
     and p_topic_id is null
     and p_task_id is null
     and not coalesce(p_clear_subject, false)
     and p_minutes is null
     and p_started_at is null
  then
    raise exception 'at least one editable field is required' using errcode = '22023';
  end if;

  if coalesce(p_clear_subject, false)
     and (p_course_id is not null or p_topic_id is not null or p_task_id is not null)
  then
    raise exception 'cannot clear subject while specifying course, topic or task' using errcode = '22023';
  end if;

  if p_minutes is not null and (p_minutes < 1 or p_minutes > 720) then
    raise exception 'minutes must be between 1 and 720' using errcode = '22023';
  end if;

  if v_clean_note is not null and char_length(v_clean_note) > 400 then
    v_clean_note := left(v_clean_note, 400);
  end if;

  -- The audit row names who edited: a student's own web session is always 'student'; an outside AI's
  -- session (client_id in its JWT) may say whether it was a chat or a scheduled run.
  v_actor := public.tekrar_resolve_actor();
  if v_actor <> 'student' and p_actor in ('claude_chat', 'claude_scheduled') then
    v_actor := p_actor;
  end if;

  if p_source = 'focus_sessions' then
    select * into v_fs
      from public.focus_sessions
     where id = p_session_id
       and user_id = v_user
       for update;

    if not found then
      raise exception 'study session not found' using errcode = 'P0002';
    end if;

    v_before := jsonb_build_object(
      'course_id', v_fs.course_id,
      'topic_id', v_fs.topic_id,
      'task_id', v_fs.task_id,
      'minutes', v_fs.minutes,
      'started_at', v_fs.started_at,
      'ended_at', v_fs.ended_at
    );

    if coalesce(p_clear_subject, false) then
      v_course := null;
      v_topic  := null;
      v_task   := null;
    elsif p_task_id is not null then
      select t.topic_id into v_task_topic
        from public.tasks t
       where t.id = p_task_id
         and t.user_id = v_user;
      if not found then
        raise exception 'task not found' using errcode = 'P0002';
      end if;
      if exists (
        select 1 from public.tasks c
         where c.parent_task_id = p_task_id
           and c.user_id = v_user
      ) then
        raise exception 'a group task carries no time of its own' using errcode = '22023';
      end if;
      select tp.course_id into v_topic_course
        from public.topics tp
       where tp.id = v_task_topic
         and tp.user_id = v_user;
      if (p_topic_id is not null and p_topic_id <> v_task_topic)
         or (p_course_id is not null and p_course_id <> v_topic_course)
      then
        raise exception 'the task is not in that topic or course' using errcode = '22023';
      end if;
      v_task   := p_task_id;
      v_topic  := v_task_topic;
      v_course := v_topic_course;
    elsif p_topic_id is not null then
      select tp.course_id into v_topic_course
        from public.topics tp
       where tp.id = p_topic_id
         and tp.user_id = v_user;
      if not found then
        raise exception 'topic not found' using errcode = 'P0002';
      end if;
      if p_course_id is not null and p_course_id <> v_topic_course then
        raise exception 'the topic is not in that course' using errcode = '22023';
      end if;
      v_course := v_topic_course;
      v_topic  := p_topic_id;
      v_task   := null;
    elsif p_course_id is not null then
      if not exists (
        select 1 from public.courses c
         where c.id = p_course_id
           and c.user_id = v_user
      ) then
        raise exception 'course not found' using errcode = 'P0002';
      end if;
      v_course := p_course_id;
      v_topic  := null;
      v_task   := null;
    else
      v_course := v_fs.course_id;
      v_topic  := v_fs.topic_id;
      v_task   := v_fs.task_id;
    end if;

    v_minutes := coalesce(p_minutes, v_fs.minutes);
    v_started := coalesce(p_started_at, v_fs.started_at);
    v_ended   := v_started + make_interval(mins => v_minutes);
    -- A stretch logged as "just now" that turns out longer grew backwards: keep its end, move its start.
    if p_started_at is null and v_ended > now() then
      v_ended   := least(coalesce(v_fs.ended_at, now()), now());
      v_started := v_ended - make_interval(mins => v_minutes);
    end if;

    if v_ended > now() + interval '5 minutes' or v_started < now() - interval '400 days' then
      raise exception 'the stretch must have ended by now and started within the last 400 days' using errcode = '22023';
    end if;

    update public.focus_sessions
       set course_id  = v_course,
           topic_id   = v_topic,
           task_id    = v_task,
           minutes    = v_minutes,
           started_at = v_started,
           ended_at   = v_ended
     where id = p_session_id
       and user_id = v_user;

    v_after := jsonb_build_object(
      'course_id', v_course,
      'topic_id', v_topic,
      'task_id', v_task,
      'minutes', v_minutes,
      'started_at', v_started,
      'ended_at', v_ended
    );

    insert into public.study_session_edits (user_id, source, session_id, actor, before_data, after_data, note)
    values (v_user, 'focus_sessions', p_session_id, v_actor, v_before, v_after, v_clean_note)
    returning id into v_edit_id;

    return jsonb_build_object(
      'edit_id', v_edit_id,
      'source', 'focus_sessions',
      'id', p_session_id,
      'course_id', v_course,
      'topic_id', v_topic,
      'task_id', v_task,
      'minutes', v_minutes,
      'started_at', v_started,
      'ended_at', v_ended
    );
  end if;

  -- p_source = 'task_sessions'
  select * into v_ts
    from public.task_sessions
   where id = p_session_id
     and user_id = v_user
     for update;

  if not found then
    raise exception 'study session not found' using errcode = 'P0002';
  end if;

  if v_ts.ended_at is null or v_ts.minutes is null then
    raise exception 'cannot edit a running stopwatch session' using errcode = '22023';
  end if;

  if coalesce(p_clear_subject, false) then
    raise exception 'a stopwatch session must stay linked to a task' using errcode = '22023';
  end if;

  if p_task_id is null and (p_course_id is not null or p_topic_id is not null) then
    raise exception 'provide a task to relink a stopwatch session' using errcode = '22023';
  end if;

  v_before := jsonb_build_object(
    'task_id', v_ts.task_id,
    'minutes', v_ts.minutes,
    'started_at', v_ts.started_at,
    'ended_at', v_ts.ended_at
  );

  if p_task_id is not null then
    select t.topic_id into v_task_topic
      from public.tasks t
     where t.id = p_task_id
       and t.user_id = v_user;
    if not found then
      raise exception 'task not found' using errcode = 'P0002';
    end if;
    if exists (
      select 1 from public.tasks c
       where c.parent_task_id = p_task_id
         and c.user_id = v_user
    ) then
      raise exception 'a group task carries no time of its own' using errcode = '22023';
    end if;
    select tp.course_id into v_topic_course
      from public.topics tp
     where tp.id = v_task_topic
       and tp.user_id = v_user;
    if (p_topic_id is not null and p_topic_id <> v_task_topic)
       or (p_course_id is not null and p_course_id <> v_topic_course)
    then
      raise exception 'the task is not in that topic or course' using errcode = '22023';
    end if;
    v_task   := p_task_id;
    v_topic  := v_task_topic;
    v_course := v_topic_course;
  else
    v_task := v_ts.task_id;
    select t.topic_id into v_topic
      from public.tasks t
     where t.id = v_task
       and t.user_id = v_user;
    select tp.course_id into v_course
      from public.topics tp
     where tp.id = v_topic
       and tp.user_id = v_user;
  end if;

  v_minutes := coalesce(p_minutes, v_ts.minutes);
  v_started := coalesce(p_started_at, v_ts.started_at);
  v_ended   := v_started + make_interval(mins => v_minutes);
  -- A stretch logged as "just now" that turns out longer grew backwards: keep its end, move its start.
  if p_started_at is null and v_ended > now() then
    v_ended   := least(coalesce(v_ts.ended_at, now()), now());
    v_started := v_ended - make_interval(mins => v_minutes);
  end if;

  if v_ended > now() + interval '5 minutes' or v_started < now() - interval '400 days' then
    raise exception 'the stretch must have ended by now and started within the last 400 days' using errcode = '22023';
  end if;

  update public.task_sessions
     set task_id    = v_task,
         minutes    = v_minutes,
         started_at = v_started,
         ended_at   = v_ended
   where id = p_session_id
     and user_id = v_user;

  v_after := jsonb_build_object(
    'task_id', v_task,
    'minutes', v_minutes,
    'started_at', v_started,
    'ended_at', v_ended
  );

  insert into public.study_session_edits (user_id, source, session_id, actor, before_data, after_data, note)
  values (v_user, 'task_sessions', p_session_id, v_actor, v_before, v_after, v_clean_note)
  returning id into v_edit_id;

  return jsonb_build_object(
    'edit_id', v_edit_id,
    'source', 'task_sessions',
    'id', p_session_id,
    'course_id', v_course,
    'topic_id', v_topic,
    'task_id', v_task,
    'minutes', v_minutes,
    'started_at', v_started,
    'ended_at', v_ended
  );
end;
$$;

revoke execute on function public.edit_study_session(text, uuid, uuid, uuid, uuid, boolean, integer, timestamptz, text, text) from public, anon;
grant execute on function public.edit_study_session(text, uuid, uuid, uuid, uuid, boolean, integer, timestamptz, text, text) to authenticated;

-- ===========================================================================
-- 2. 7.2 MAS undo batches (glass wall: MAS-only table + MAS-only revert RPC)
-- ===========================================================================
create table public.mas_undo_batches (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  actor       text not null default 'claude_chat',
  tool_name   text not null,
  label       text not null,
  snapshot    jsonb not null,
  reverted_at timestamptz,
  created_at  timestamptz not null default now(),

  constraint mas_undo_batches_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  ),
  constraint mas_undo_batches_tool_check check (
    tool_name in ('mas_change_tasks', 'mas_plan_goals', 'mas_manage_routines')
  ),
  constraint mas_undo_batches_label_length check (
    char_length(btrim(label)) between 1 and 240
  ),
  constraint mas_undo_batches_snapshot_shape check (
    jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 524288
  )
);

comment on table public.mas_undo_batches is
  'Before-state snapshots for MAS mutations (mas_change_tasks, mas_plan_goals, mas_manage_routines) reverted exclusively by revert_mas_change_set.';

create index mas_undo_batches_user_created_idx
  on public.mas_undo_batches (user_id, created_at desc);

alter table public.mas_undo_batches enable row level security;
revoke all on table public.mas_undo_batches from anon, authenticated;
-- Read-only to the student: the MCP server writes snapshots with the service role, so revert_mas_change_set
-- (SECURITY DEFINER) only ever replays a before-state the server itself recorded, never a forged one.
grant select on public.mas_undo_batches to authenticated;

create policy "mas_undo_batches_select_own" on public.mas_undo_batches
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Glass-wall-safe undo RPC: touches ONLY mas_* tables (zero study tables).
create or replace function public.revert_mas_change_set(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user              uuid := auth.uid();
  v_batch             public.mas_undo_batches%rowtype;
  v_snap              jsonb;
  v_created_tasks     uuid[];
  v_created_goals     uuid[];
  v_created_miles     uuid[];
  v_created_routines  uuid[];
  v_item              jsonb;
  v_project_id        uuid;
  v_page_id           uuid;
  v_milestone_id      uuid;
  v_routine_id        uuid;
  v_tasks_deleted     integer := 0;
  v_tasks_restored    integer := 0;
  v_goals_deleted     integer := 0;
  v_goals_restored    integer := 0;
  v_miles_deleted     integer := 0;
  v_miles_restored    integer := 0;
  v_routines_deleted  integer := 0;
  v_routines_restored integer := 0;
  v_rows              integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_batch
    from public.mas_undo_batches
   where id = p_batch_id
     and user_id = v_user
     for update;

  if not found then
    raise exception 'MAS undo batch not found' using errcode = 'P0002';
  end if;

  if v_batch.reverted_at is not null then
    raise exception 'MAS undo batch already reverted' using errcode = '22023';
  end if;

  v_snap := v_batch.snapshot;

  -- Extract created id arrays safely.
  select coalesce(array_agg(elem::uuid), '{}'::uuid[])
    into v_created_tasks
    from jsonb_array_elements_text(coalesce(v_snap -> 'tasks' -> 'createdIds', '[]'::jsonb)) elem;

  select coalesce(array_agg(elem::uuid), '{}'::uuid[])
    into v_created_routines
    from jsonb_array_elements_text(coalesce(v_snap -> 'routines' -> 'createdIds', '[]'::jsonb)) elem;

  select coalesce(array_agg(elem::uuid), '{}'::uuid[])
    into v_created_miles
    from jsonb_array_elements_text(coalesce(v_snap -> 'milestones' -> 'createdIds', '[]'::jsonb)) elem;

  select coalesce(array_agg(elem::uuid), '{}'::uuid[])
    into v_created_goals
    from jsonb_array_elements_text(coalesce(v_snap -> 'goals' -> 'createdIds', '[]'::jsonb)) elem;

  -- 1. Remove newly created tasks and open tasks spawned by newly created routines.
  if cardinality(v_created_tasks) > 0 then
    delete from public.mas_tasks
     where user_id = v_user
       and id = any(v_created_tasks);
    get diagnostics v_rows = row_count;
    v_tasks_deleted := v_tasks_deleted + v_rows;
  end if;

  if cardinality(v_created_routines) > 0 then
    delete from public.mas_tasks
     where user_id = v_user
       and routine_id = any(v_created_routines)
       and status = 'todo';
    get diagnostics v_rows = row_count;
    v_tasks_deleted := v_tasks_deleted + v_rows;

    delete from public.mas_routines
     where user_id = v_user
       and id = any(v_created_routines);
    get diagnostics v_routines_deleted = row_count;
  end if;

  -- 2. Restore modified / deleted routines before restoring routine tasks.
  for v_item in
    select value from jsonb_array_elements(coalesce(v_snap -> 'routines' -> 'before', '[]'::jsonb))
  loop
    v_project_id := nullif(v_item ->> 'project_id', '')::uuid;
    if v_project_id is not null and not exists (
      select 1 from public.mas_projects p where p.id = v_project_id and p.user_id = v_user
    ) then
      v_project_id := null;
    end if;

    insert into public.mas_routines (
      id, user_id, project_id, title, note, weekdays, start_time, estimated_minutes,
      consumes_capacity, priority, checklist, starts_on, ends_on, active
    )
    values (
      (v_item ->> 'id')::uuid,
      v_user,
      v_project_id,
      v_item ->> 'title',
      v_item ->> 'note',
      coalesce(
        (select array_agg(w::smallint) from jsonb_array_elements_text(v_item -> 'weekdays') w),
        array[1,2,3,4,5,6,7]::smallint[]
      ),
      nullif(v_item ->> 'start_time', '')::time,
      (v_item ->> 'estimated_minutes')::integer,
      coalesce((v_item ->> 'consumes_capacity')::boolean, false),
      coalesce((v_item ->> 'priority')::smallint, 0),
      coalesce(v_item -> 'checklist', '[]'::jsonb),
      (v_item ->> 'starts_on')::date,
      nullif(v_item ->> 'ends_on', '')::date,
      coalesce((v_item ->> 'active')::boolean, true)
    )
    on conflict (id) do update
       set project_id        = excluded.project_id,
           title             = excluded.title,
           note              = excluded.note,
           weekdays          = excluded.weekdays,
           start_time        = excluded.start_time,
           estimated_minutes = excluded.estimated_minutes,
           consumes_capacity = excluded.consumes_capacity,
           priority          = excluded.priority,
           checklist         = excluded.checklist,
           starts_on         = excluded.starts_on,
           ends_on           = excluded.ends_on,
           active            = excluded.active
     where public.mas_routines.user_id = v_user;

    v_routines_restored := v_routines_restored + 1;
  end loop;

  -- 3. Remove newly created milestones / goals, then restore previous goals & milestones.
  if cardinality(v_created_miles) > 0 then
    delete from public.mas_weekly_milestones
     where user_id = v_user
       and id = any(v_created_miles);
    get diagnostics v_miles_deleted = row_count;
  end if;

  if cardinality(v_created_goals) > 0 then
    delete from public.mas_monthly_goals
     where user_id = v_user
       and id = any(v_created_goals);
    get diagnostics v_goals_deleted = row_count;
  end if;

  for v_item in
    select value from jsonb_array_elements(coalesce(v_snap -> 'goals' -> 'before', '[]'::jsonb))
  loop
    v_project_id := (v_item ->> 'project_id')::uuid;
    if not exists (
      select 1 from public.mas_projects p where p.id = v_project_id and p.user_id = v_user
    ) then
      continue;
    end if;

    insert into public.mas_monthly_goals (
      id, user_id, project_id, month_date, title, description,
      target_total_minutes, status, strategy_note
    )
    values (
      (v_item ->> 'id')::uuid,
      v_user,
      v_project_id,
      (v_item ->> 'month_date')::date,
      v_item ->> 'title',
      v_item ->> 'description',
      (v_item ->> 'target_total_minutes')::integer,
      coalesce(v_item ->> 'status', 'active'),
      v_item ->> 'strategy_note'
    )
    on conflict (id) do update
       set project_id           = excluded.project_id,
           month_date           = excluded.month_date,
           title                = excluded.title,
           description          = excluded.description,
           target_total_minutes = excluded.target_total_minutes,
           status               = excluded.status,
           strategy_note        = excluded.strategy_note
     where public.mas_monthly_goals.user_id = v_user;

    v_goals_restored := v_goals_restored + 1;
  end loop;

  for v_item in
    select value from jsonb_array_elements(coalesce(v_snap -> 'milestones' -> 'before', '[]'::jsonb))
  loop
    if not exists (
      select 1 from public.mas_monthly_goals g
       where g.id = (v_item ->> 'monthly_goal_id')::uuid
         and g.user_id = v_user
    ) then
      continue;
    end if;

    insert into public.mas_weekly_milestones (
      id, user_id, monthly_goal_id, week_number, week_start, week_end,
      title, focus_note, weight_percent, allocated_minutes,
      is_exam_week, exam_summary, status
    )
    values (
      (v_item ->> 'id')::uuid,
      v_user,
      (v_item ->> 'monthly_goal_id')::uuid,
      (v_item ->> 'week_number')::smallint,
      (v_item ->> 'week_start')::date,
      (v_item ->> 'week_end')::date,
      v_item ->> 'title',
      v_item ->> 'focus_note',
      (v_item ->> 'weight_percent')::smallint,
      (v_item ->> 'allocated_minutes')::integer,
      coalesce((v_item ->> 'is_exam_week')::boolean, false),
      v_item ->> 'exam_summary',
      coalesce(v_item ->> 'status', 'pending')
    )
    on conflict (id) do update
       set week_start        = excluded.week_start,
           week_end          = excluded.week_end,
           title             = excluded.title,
           focus_note        = excluded.focus_note,
           weight_percent    = excluded.weight_percent,
           allocated_minutes = excluded.allocated_minutes,
           is_exam_week      = excluded.is_exam_week,
           exam_summary      = excluded.exam_summary,
           status            = excluded.status
     where public.mas_weekly_milestones.user_id = v_user;

    v_miles_restored := v_miles_restored + 1;
  end loop;

  -- 4. Restore modified / deleted tasks (after routines and milestones exist again).
  for v_item in
    select value from jsonb_array_elements(coalesce(v_snap -> 'tasks' -> 'before', '[]'::jsonb))
  loop
    v_project_id := nullif(v_item ->> 'project_id', '')::uuid;
    if v_project_id is not null and not exists (
      select 1 from public.mas_projects p where p.id = v_project_id and p.user_id = v_user
    ) then
      v_project_id := null;
    end if;

    v_page_id := nullif(v_item ->> 'page_id', '')::uuid;
    if v_page_id is not null and not exists (
      select 1 from public.mas_project_pages pg
       where pg.id = v_page_id and pg.user_id = v_user and pg.project_id = v_project_id
    ) then
      v_page_id := null;
    end if;

    v_milestone_id := nullif(v_item ->> 'milestone_id', '')::uuid;
    if v_milestone_id is not null and not exists (
      select 1 from public.mas_weekly_milestones m where m.id = v_milestone_id and m.user_id = v_user
    ) then
      v_milestone_id := null;
    end if;

    v_routine_id := nullif(v_item ->> 'routine_id', '')::uuid;
    if v_routine_id is not null and not exists (
      select 1 from public.mas_routines r where r.id = v_routine_id and r.user_id = v_user
    ) then
      v_routine_id := null;
    end if;

    -- Clear any re-generated open routine task occupying the same (routine_id, routine_date)
    -- under a different id so restoring the original task does not violate mas_tasks_routine_day_idx.
    if v_routine_id is not null and nullif(v_item ->> 'routine_date', '') is not null then
      delete from public.mas_tasks t
       where t.user_id = v_user
         and t.routine_id = v_routine_id
         and t.routine_date = (v_item ->> 'routine_date')::date
         and t.id <> (v_item ->> 'id')::uuid
         and t.status = 'todo';
    end if;

    insert into public.mas_tasks (
      id, user_id, project_id, page_id, milestone_id, routine_id, routine_date,
      title, note, scheduled_date, start_time, due_date, estimated_minutes,
      consumes_capacity, priority, checklist, status, completed_at, source_kind
    )
    values (
      (v_item ->> 'id')::uuid,
      v_user,
      v_project_id,
      v_page_id,
      v_milestone_id,
      v_routine_id,
      nullif(v_item ->> 'routine_date', '')::date,
      v_item ->> 'title',
      v_item ->> 'note',
      nullif(v_item ->> 'scheduled_date', '')::date,
      nullif(v_item ->> 'start_time', '')::time,
      nullif(v_item ->> 'due_date', '')::date,
      (v_item ->> 'estimated_minutes')::integer,
      coalesce((v_item ->> 'consumes_capacity')::boolean, false),
      coalesce((v_item ->> 'priority')::smallint, 0),
      coalesce(v_item -> 'checklist', '[]'::jsonb),
      coalesce(v_item ->> 'status', 'todo'),
      nullif(v_item ->> 'completed_at', '')::timestamptz,
      coalesce(v_item ->> 'source_kind', 'manual')
    )
    on conflict (id) do update
       set project_id        = excluded.project_id,
           page_id           = excluded.page_id,
           milestone_id      = excluded.milestone_id,
           routine_id        = excluded.routine_id,
           routine_date      = excluded.routine_date,
           title             = excluded.title,
           note              = excluded.note,
           scheduled_date    = excluded.scheduled_date,
           start_time        = excluded.start_time,
           due_date          = excluded.due_date,
           estimated_minutes = excluded.estimated_minutes,
           consumes_capacity = excluded.consumes_capacity,
           priority          = excluded.priority,
           checklist         = excluded.checklist,
           status            = excluded.status,
           completed_at      = excluded.completed_at,
           source_kind       = excluded.source_kind
     where public.mas_tasks.user_id = v_user;

    v_tasks_restored := v_tasks_restored + 1;
  end loop;

  update public.mas_undo_batches
     set reverted_at = now()
   where id = p_batch_id
     and user_id = v_user;

  return jsonb_build_object(
    'batch_id', p_batch_id,
    'tool_name', v_batch.tool_name,
    'tasks_deleted', v_tasks_deleted,
    'tasks_restored', v_tasks_restored,
    'goals_deleted', v_goals_deleted,
    'goals_restored', v_goals_restored,
    'milestones_deleted', v_miles_deleted,
    'milestones_restored', v_miles_restored,
    'routines_deleted', v_routines_deleted,
    'routines_restored', v_routines_restored
  );
end;
$$;

revoke execute on function public.revert_mas_change_set(uuid) from public, anon;
grant execute on function public.revert_mas_change_set(uuid) to authenticated;

-- ===========================================================================
-- 3. 7.4 Quiz & material generation preferences on profiles (quiz_settings)
-- ===========================================================================
create or replace function public.is_valid_quiz_settings(p_value jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  v_key text;
  v_val jsonb;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    return false;
  end if;
  if octet_length(p_value::text) > 4096 then
    return false;
  end if;

  for v_key, v_val in select * from jsonb_each(p_value) loop
    if v_key = 'noSubParts' then
      if jsonb_typeof(v_val) <> 'boolean' then return false; end if;
    elsif v_key = 'defaultQuestionCount' then
      if jsonb_typeof(v_val) <> 'number'
         or (v_val::text)::numeric <> floor((v_val::text)::numeric)
         or (v_val::text)::integer not between 3 and 24
      then
        return false;
      end if;
    elsif v_key = 'maxMinutes' then
      if jsonb_typeof(v_val) <> 'number'
         or (v_val::text)::numeric <> floor((v_val::text)::numeric)
         or (v_val::text)::integer not between 5 and 300
      then
        return false;
      end if;
    elsif v_key = 'language' then
      if jsonb_typeof(v_val) <> 'string' or (v_val #>> '{}') not in ('tr', 'en') then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return true;
end;
$$;

alter table public.profiles
  add column if not exists quiz_settings jsonb not null default '{}'::jsonb;

alter table public.profiles
  drop constraint if exists profiles_quiz_settings_valid,
  add constraint profiles_quiz_settings_valid check (
    public.is_valid_quiz_settings(quiz_settings)
  );

comment on column public.profiles.quiz_settings is
  'Student defaults for quiz and study material generation ({ noSubParts, defaultQuestionCount, maxMinutes, language }).';

-- Column-level grant only (preserves column-level profile guards).
grant update (quiz_settings) on public.profiles to authenticated;
