-- Security report R-15 (CWE-770): RPCs that take an array had no upper
-- bound, so one call could make the database walk an arbitrarily long list.
-- Each definition below is the latest one, copied unchanged, with a single
-- length check added at the top of its body. create or replace keeps the
-- existing grants. Limits are far above what the app ever sends.
-- register_push_token also keeps at most 20 tokens per student (the oldest
-- seen are dropped), so the hourly push job's batch stays bounded.

-- move_tasks: from 20261002000000_hardening.sql
create or replace function public.move_tasks(p_task_ids uuid[], p_due_date date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date;
  v_count integer := 0;
begin
  if coalesce(cardinality(p_task_ids), 0) > 1000 then
    raise exception 'too many items in p_task_ids (max 1000)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_today := public.user_today(v_user);
  if p_due_date is null or p_due_date < v_today - 1 or p_due_date > v_today + 120 then
    raise exception 'due date out of range' using errcode = '22023';
  end if;
  with moved as (
    update public.tasks
       set due_date = p_due_date,
           status   = case when status = 'rescheduled' then 'pending'::public.task_status else status end
     where user_id = v_user
       and id = any (coalesce(p_task_ids, '{}'::uuid[]))
       and status in ('pending', 'in_progress', 'rescheduled')
    returning 1
  )
  select count(*) into v_count from moved;
  return v_count;
end;
$$;

-- skip_tasks: from 20261002000000_hardening.sql
create or replace function public.skip_tasks(p_task_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_count integer := 0;
begin
  if coalesce(cardinality(p_task_ids), 0) > 1000 then
    raise exception 'too many items in p_task_ids (max 1000)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  with skipped as (
    update public.tasks
       set status = 'skipped', completed_at = null
     where user_id = v_user
       and id = any (coalesce(p_task_ids, '{}'::uuid[]))
       and status in ('pending', 'in_progress', 'rescheduled')
    returning 1
  )
  select count(*) into v_count from skipped;
  return v_count;
end;
$$;

-- thaw_mas_project: from 20261029000000_mas_project_workshop.sql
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
  if p_restore is not null and jsonb_typeof(p_restore) = 'array' and jsonb_array_length(p_restore) > 2000 then
    raise exception 'too many items in p_restore (max 2000)' using errcode = '22023';
  end if;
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

-- complete_mixed_set: from 20261205000100_mcp_infra.sql
create or replace function public.complete_mixed_set(
  p_task_id uuid,
  p_results jsonb,
  p_on date default null::date
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user    uuid := auth.uid();
  v_result  record;
  v_step    record;
  v_done    integer := 0;
  v_reviews jsonb := '[]'::jsonb;
  v_status  jsonb;
begin
  if p_results is not null and jsonb_typeof(p_results) = 'array' and jsonb_array_length(p_results) > 200 then
    raise exception 'too many items in p_results (max 200)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'results must be a list' using errcode = '22023';
  end if;

  perform 1 from public.tasks
   where id = p_task_id and user_id = v_user and parent_task_id is null
     and exists (select 1 from public.tasks c where c.parent_task_id = p_task_id);
  if not found then
    raise exception 'mixed set % not found', p_task_id using errcode = 'P0002';
  end if;

  for v_result in
    select r.task_id, r.correct
      from jsonb_to_recordset(p_results) as r(task_id uuid, correct integer)
  loop
    select id, status, target_count into v_step
      from public.tasks
     where id = v_result.task_id and parent_task_id = p_task_id and user_id = v_user
       for update;
    if not found then
      continue;  -- not a step of this set
    end if;

    -- A second answer replaces the first: take the old review back first.
    if v_step.status in ('completed', 'failed') then
      perform public.set_task_status(v_step.id, 'pending', p_on, null);
    end if;

    update public.tasks
       set completed_count = coalesce(v_step.target_count, 0),
           correct_count   = case
                               when v_step.target_count is null or v_result.correct is null then null
                               else least(v_step.target_count, greatest(0, v_result.correct))
                             end,
           score_passed    = case
                               when v_step.target_count is null or v_step.target_count <= 0 or v_result.correct is null then null
                               else (least(v_step.target_count, greatest(0, v_result.correct)) * 10 >= v_step.target_count * 6)
                             end
     where id = v_step.id and user_id = v_user;

    -- Accuracy decides the quality (recall_quality): below 60 % the topic
    -- starts over and is back tomorrow; the step itself is done either way.
    v_status := public.set_task_status(v_step.id, 'completed', p_on, null);
    v_reviews := v_reviews || jsonb_build_array(v_status);
    v_done := v_done + 1;
  end loop;

  return jsonb_build_object('task_id', p_task_id, 'completed', v_done, 'reviews', v_reviews);
end;
$$;

-- apply_exam_cram_plan: from 20261205000100_mcp_infra.sql
create or replace function public.apply_exam_cram_plan(p_exam_id uuid, p_tasks jsonb) returns jsonb
  language plpgsql
  set search_path to ''
as $$
declare
  v_user     uuid := auth.uid();
  v_exam     record;
  v_deleted  integer := 0;
  v_inserted integer := 0;
  v_children integer := 0;
begin
  if p_tasks is not null and jsonb_typeof(p_tasks) = 'array' and jsonb_array_length(p_tasks) > 1000 then
    raise exception 'too many items in p_tasks (max 1000)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select id, exam_date into v_exam from public.exams where id = p_exam_id and user_id = v_user;
  if not found then
    raise exception 'exam % not found', p_exam_id using errcode = 'P0002';
  end if;

  -- Only untouched work goes, and a group goes whole or not at all: its steps
  -- leave with it (cascade), never one by one; one started step keeps the set.
  with doomed as (
    select t.id
      from public.tasks t
     where t.user_id = v_user
       and t.origin_exam_id = p_exam_id
       and t.source = 'exam_cram'
       and t.parent_task_id is null
       and t.status = 'pending'
       and t.completed_count = 0
       and not t.pinned
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (
         select 1 from public.tasks c
          where c.parent_task_id = t.id
            and (c.status <> 'pending'
                 or c.completed_count > 0
                 or c.pinned
                 or exists (select 1 from public.task_notes n where n.task_id = c.id)
                 or exists (select 1 from public.task_sessions s where s.task_id = c.id)))
  ),
  removed as (
    delete from public.tasks t using doomed d where t.id = d.id and t.user_id = v_user returning 1
  )
  select count(*) into v_deleted from removed;

  -- Containers and standalone work first, so every step finds its parent.
  with added as (
    insert into public.tasks
      (id, user_id, topic_id, type, title, instructions, target_count, estimated_minutes,
       due_date, source, origin_exam_id)
    select coalesce(n.id, gen_random_uuid()), v_user, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes,
           least(greatest(n.due_date, current_date), v_exam.exam_date),
           'exam_cram'::public.task_source, p_exam_id
      from jsonb_to_recordset(p_tasks) as n(
             id uuid, parent_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date)
      join public.topics tp on tp.id = n.topic_id and tp.user_id = v_user
     where n.parent_id is null
    returning 1
  )
  select count(*) into v_inserted from added;

  -- Steps: only under a container this very call created for this exam.
  with added as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, source, origin_exam_id)
    select coalesce(n.id, gen_random_uuid()), v_user, n.topic_id, parent.id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, parent.due_date,
           'exam_cram'::public.task_source, p_exam_id
      from jsonb_to_recordset(p_tasks) as n(
             id uuid, parent_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date)
      join public.topics tp on tp.id = n.topic_id and tp.user_id = v_user
      join public.tasks parent
        on parent.id = n.parent_id
       and parent.user_id = v_user
       and parent.origin_exam_id = p_exam_id
       and parent.parent_task_id is null
     where n.parent_id is not null
    returning 1
  )
  select count(*) into v_children from added;

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted + v_children, 'steps', v_children);
end;
$$;

-- group_learning_pair: from 20260928000900_weekly_plan_groups.sql
create or replace function public.group_learning_pair(
  p_child_ids uuid[],
  p_title     text,
  p_due_date  date
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_topic  uuid;
  v_count  integer;
  v_topics integer;
  v_parent uuid;
begin
  if coalesce(cardinality(p_child_ids), 0) > 50 then
    raise exception 'too many items in p_child_ids (max 50)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if coalesce(array_length(p_child_ids, 1), 0) < 2 then
    raise exception 'a learning task needs at least two steps' using errcode = '23514';
  end if;

  -- No min() for uuid; the first of the aggregate is enough once the distinct
  -- count below has proved there is only one topic.
  select count(*), count(distinct t.topic_id), (array_agg(t.topic_id))[1]
    into v_count, v_topics, v_topic
    from public.tasks t
   where t.id = any(p_child_ids)
     and t.user_id = v_user
     and t.parent_task_id is null
     and t.status in ('pending', 'in_progress')
     and t.completed_count = 0
     and not exists (select 1 from public.tasks c where c.parent_task_id = t.id);

  if v_count <> array_length(p_child_ids, 1) then
    raise exception 'tasks are not groupable' using errcode = '23514';
  end if;
  if v_topics <> 1 then
    raise exception 'tasks belong to different topics' using errcode = '23514';
  end if;

  insert into public.tasks
    (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
  values
    (v_user, v_topic, 'learning', left(p_title, 200),
     'Konsept sayfası ve Feynman anlatımı aynı oturum: önce sayfaya ekle, sonra kapat ve boş kâğıda anlat.',
     null, null, p_due_date, 'ai_weekly_plan')
  returning id into v_parent;

  update public.tasks
     set parent_task_id = v_parent
   where id = any(p_child_ids) and user_id = v_user;

  return v_parent;
end;
$$;

-- set_exam_topics: from 20261015000000_checkin_files_and_exam_topics.sql
create or replace function public.set_exam_topics(p_exam_id uuid, p_topic_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_course uuid;
  v_asked  integer;
  v_wanted uuid[];
begin
  if coalesce(cardinality(p_topic_ids), 0) > 500 then
    raise exception 'too many items in p_topic_ids (max 500)' using errcode = '22023';
  end if;
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select e.course_id into v_course
    from public.exams e
   where e.id = p_exam_id and e.user_id = v_user;
  if not found then
    raise exception 'exam % not found', p_exam_id using errcode = 'P0002';
  end if;

  select count(distinct x) into v_asked from unnest(coalesce(p_topic_ids, '{}'::uuid[])) as x;
  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_wanted
    from public.topics t
   where t.id = any(coalesce(p_topic_ids, '{}'::uuid[]))
     and t.user_id = v_user
     and t.course_id = v_course;
  if cardinality(v_wanted) <> v_asked then
    raise exception 'Seçilen konulardan biri bu sınavın dersine ait değil.' using errcode = '23503';
  end if;

  delete from public.exam_topics et
   where et.exam_id = p_exam_id and et.user_id = v_user
     and et.topic_id <> all(v_wanted);

  insert into public.exam_topics (exam_id, topic_id, user_id)
  select p_exam_id, w, v_user from unnest(v_wanted) as w
  on conflict (exam_id, topic_id) do nothing;

  return cardinality(v_wanted);
end;
$$;

-- register_push_token: from 20261002000000_hardening.sql, plus the cap.
create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_\-]{8,180}\]$' then
    raise exception 'not an Expo push token' using errcode = '22023';
  end if;
  if p_platform not in ('ios', 'android') then
    raise exception 'unknown platform' using errcode = '22023';
  end if;

  insert into public.push_tokens (token, user_id, platform, created_at, last_seen_at)
  values (p_token, v_user, p_platform, clock_timestamp(), clock_timestamp())
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = clock_timestamp();

  -- R-15: at most 20 devices per student; the ones seen longest ago go.
  delete from public.push_tokens t
   where t.user_id = v_user
     and t.token not in (
       select k.token from public.push_tokens k
        where k.user_id = v_user
        order by k.last_seen_at desc, k.created_at desc
        limit 20);
end;
$$;
