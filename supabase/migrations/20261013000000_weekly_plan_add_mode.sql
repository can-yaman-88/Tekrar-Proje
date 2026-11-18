-- =============================================================================
-- A weekly plan that only adds.
--
-- "Bu haftaya daha fazla diferansiyel görevi ekle, diğer görevlere dokunma"
-- was previewed as a plan that would replace all 22 tasks of the week: the
-- planner knew one way to plan, and that way clears the untouched plan first.
--
-- A run now has a mode. In add mode nothing in range is replaceable: the
-- planner counts everything already there as work that stays, plans in what
-- is left of each day, and applying writes the new rows without deleting a
-- single one. Undo is unchanged — it removes what the run wrote, and an add
-- run deleted nothing, so nothing comes back.
-- =============================================================================

alter table public.weekly_plan_runs
  add column mode text not null default 'replace' check (mode in ('replace', 'add'));

comment on column public.weekly_plan_runs.mode is
  'replace: untouched plan work in range makes way for the plan. add: nothing is removed.';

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
  -- "Üstüne ekle" replaces nothing: the run's own rows are all it writes.
  v_removable := case
    when v_run.mode = 'add' then '{}'::uuid[]
    else public.weekly_plan_removable_task_ids(p_user_id, v_from, v_to)
  end;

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
  'Writes a previewed weekly plan: snapshots and deletes exactly the tasks the preview promised to replace (none in add mode), inserts the plan.';

revoke execute on function public.apply_weekly_plan_run(uuid, uuid) from public, anon, authenticated;
grant execute on function public.apply_weekly_plan_run(uuid, uuid) to service_role;
