-- Faz 1a · MCP ortak altyapı, sabitleme (2.3), ek görev (2.7), skor geçme (1.1/R14),
-- kısmi grup silme kök neden düzeltmesi (R8), idempotency (K8) ve aktör sütunları (K9).

-- ---------------------------------------------------------------------------
-- 1. Tasks: pinned (2.3), is_extra (2.7), score_passed (1.1/R14)
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column pinned boolean not null default false,
  add column is_extra boolean not null default false,
  add column score_passed boolean;

create index tasks_pinned_idx
  on public.tasks (user_id, due_date)
  where pinned;

grant update (pinned) on public.tasks to authenticated;

comment on column public.tasks.pinned is 'Pinned by the student or MCP: automatic planners, clearances, holds, backlog and tidy jobs leave it untouched.';
comment on column public.tasks.is_extra is 'Extra study work on a topic whose study loop is already finished (does not reopen the loop).';
comment on column public.tasks.score_passed is 'Outcome of a scored task: true when accuracy >= 60 %, false below 60 %, null when unscored.';

-- ---------------------------------------------------------------------------
-- 2. Check-in audit & actor columns (K9, 1.1)
-- ---------------------------------------------------------------------------
alter table public.daily_log_task_updates
  add column previous_score_passed boolean;

alter table public.daily_logs
  add column actor text not null default 'student'
  constraint daily_logs_actor_check
    check (actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system'));

comment on column public.daily_logs.actor is 'Who wrote this check-in or change set (student, claude_chat, claude_scheduled, tekrar_assistant, system).';

-- ---------------------------------------------------------------------------
-- 3. MCP session actor metadata (K9)
-- ---------------------------------------------------------------------------
alter table public.mcp_sessions
  add column actor_kind text not null default 'claude_chat'
    constraint mcp_sessions_actor_kind_check
      check (actor_kind in ('claude_chat', 'claude_scheduled')),
  add column actor_label text
    constraint mcp_sessions_actor_label_check
      check (actor_label is null or char_length(btrim(actor_label)) between 1 and 120),
  add column begun_at timestamptz;

comment on column public.mcp_sessions.actor_kind is 'Session actor declared via begin_session (claude_chat or claude_scheduled).';
comment on column public.mcp_sessions.actor_label is 'Optional human-readable session label from begin_session.';
comment on column public.mcp_sessions.begun_at is 'Timestamp when begin_session was called for this session.';

-- ---------------------------------------------------------------------------
-- 4. MCP idempotency keys (K8, 7-day retention, service_role only)
-- ---------------------------------------------------------------------------
create table public.mcp_idempotency_keys (
  user_id            uuid not null references public.profiles (id) on delete cascade,
  tool_name          text not null check (char_length(btrim(tool_name)) between 1 and 80),
  request_id         text not null check (char_length(btrim(request_id)) between 1 and 128),
  is_error           boolean not null default false,
  result_text        text not null check (char_length(result_text) <= 200000),
  structured_content jsonb,
  created_at         timestamptz not null default now(),
  primary key (user_id, tool_name, request_id)
);

create index mcp_idempotency_keys_created_idx
  on public.mcp_idempotency_keys (created_at);

create index mcp_idempotency_keys_user_created_idx
  on public.mcp_idempotency_keys (user_id, created_at desc);

alter table public.mcp_idempotency_keys enable row level security;

revoke all on public.mcp_idempotency_keys from public, anon, authenticated;
grant select, insert, update, delete on public.mcp_idempotency_keys to service_role;

create or replace function public.mcp_idempotency_keys_prune() returns trigger
  language plpgsql security definer
  set search_path to ''
as $$
begin
  delete from public.mcp_idempotency_keys
   where user_id = new.user_id
     and created_at < now() - interval '7 days';
  return null;
end;
$$;

create trigger mcp_idempotency_keys_prune
  after insert on public.mcp_idempotency_keys
  for each row execute function public.mcp_idempotency_keys_prune();

comment on table public.mcp_idempotency_keys is 'Idempotent replay cache for MCP tool calls keyed by (user_id, tool_name, request_id); retained 7 days, service_role only.';

-- ---------------------------------------------------------------------------
-- 5. Daily log ↔ focus_sessions link so undo reverses logTime entries (1.1)
-- ---------------------------------------------------------------------------
alter table public.focus_sessions
  add constraint focus_sessions_id_user_key unique (id, user_id);

create table public.daily_log_focus_sessions (
  daily_log_id     uuid not null,
  focus_session_id uuid not null,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  created_at       timestamptz not null default now(),
  primary key (daily_log_id, focus_session_id),
  constraint daily_log_focus_sessions_log_fk
    foreign key (daily_log_id, user_id) references public.daily_logs (id, user_id) on delete cascade,
  constraint daily_log_focus_sessions_session_fk
    foreign key (focus_session_id, user_id) references public.focus_sessions (id, user_id) on delete cascade
);

create index daily_log_focus_sessions_user_idx
  on public.daily_log_focus_sessions (user_id);

alter table public.daily_log_focus_sessions enable row level security;

revoke all on public.daily_log_focus_sessions from public, anon, authenticated;
grant select on public.daily_log_focus_sessions to authenticated;
grant select, insert, delete on public.daily_log_focus_sessions to service_role;

create policy daily_log_focus_sessions_select_own
  on public.daily_log_focus_sessions
  for select to authenticated
  using ((select auth.uid()) = user_id);

comment on table public.daily_log_focus_sessions is 'Links focus_sessions logged by record_task_results to their daily_log so revert_daily_checkin removes them on undo.';

-- ---------------------------------------------------------------------------
-- 6. apply_daily_checkin: R8 sequential §6 fix, score_passed, is_extra
--    Base: _girdi/SEMA.sql latest definition.
-- ---------------------------------------------------------------------------
create or replace function public.apply_daily_checkin(
  p_user_id uuid,
  p_daily_log_id uuid,
  p_llm_model text,
  p_summary text,
  p_task_updates jsonb,
  p_topic_reviews jsonb,
  p_new_tasks jsonb,
  p_topic_flags jsonb default '[]'::jsonb,
  p_task_removals jsonb default '[]'::jsonb,
  p_task_moves jsonb default '[]'::jsonb,
  p_block_weekdays jsonb default '[]'::jsonb
) returns jsonb
  language plpgsql
  set search_path to ''
as $_$
declare
  v_log_status           public.processing_status;
  v_expected             integer;
  v_affected             integer;
  v_created_ids          uuid[];
  v_child_ids            uuid[];
  v_rem_deleted_children uuid[] := '{}';
  v_rem_deleted_parents  uuid[] := '{}';
  v_rem_skipped_children uuid[] := '{}';
  v_rem_skipped_parents  uuid[] := '{}';
  v_removed_ids          uuid[] := '{}';
  v_moved_ids            uuid[];
  v_block                smallint[];
  v_blocked_now          smallint[];
begin
  select status into v_log_status
    from public.daily_logs
   where id = p_daily_log_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log_status <> 'processing' then
    raise exception 'daily_log % is %, expected processing', p_daily_log_id, v_log_status
      using errcode = '55000';
  end if;

  v_expected := jsonb_array_length(p_task_updates);

  insert into public.daily_log_task_updates
    (user_id, daily_log_id, task_id, previous_status, new_status,
     confidence_level, problems_solved, note, correct_count,
     previous_completed_count, previous_confidence_level, previous_completed_at,
     previous_correct_count, previous_score_passed)
  select p_user_id, p_daily_log_id, t.id, t.status, u.new_status,
         u.confidence_level, coalesce(u.problems_solved, u.completed_count), u.note, u.correct_count,
         t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
    from jsonb_to_recordset(p_task_updates) as u(
           task_id uuid, new_status public.task_status, confidence_level smallint,
           problems_solved smallint, completed_count smallint, note text, correct_count smallint)
    join public.tasks t on t.id = u.task_id and t.user_id = p_user_id;

  get diagnostics v_affected = row_count;
  if v_affected <> v_expected then
    raise exception 'task_updates reference % unknown task(s)', v_expected - v_affected
      using errcode = '23503';
  end if;

  insert into public.daily_log_topic_updates
    (user_id, daily_log_id, topic_id, previous_ease_factor, previous_interval_days,
     previous_repetitions, previous_next_review_on, previous_last_reviewed_at,
     previous_has_advanced_material)
  select p_user_id, p_daily_log_id, tp.id, tp.ease_factor, tp.interval_days,
         tp.repetitions, tp.next_review_on, tp.last_reviewed_at, tp.has_advanced_material
    from public.topics tp
   where tp.user_id = p_user_id
     and tp.id in (
       select r.topic_id from jsonb_to_recordset(p_topic_reviews) as r(topic_id uuid)
       union
       select f.topic_id from jsonb_to_recordset(coalesce(p_topic_flags, '[]'::jsonb)) as f(topic_id uuid)
     )
  on conflict (daily_log_id, topic_id) do nothing;

  update public.tasks t
     set status           = u.new_status,
         confidence_level = coalesce(u.confidence_level, t.confidence_level),
         completed_count  = greatest(
                              0,
                              least(
                                coalesce(u.completed_count, t.completed_count + coalesce(u.problems_solved, 0)),
                                32767
                              )
                            ),
         -- Only a reported number is stored, and only then is it clamped.
         correct_count    = case
                              when coalesce(u.correct_count, t.correct_count) is null then null
                              else least(
                                     coalesce(u.correct_count, t.correct_count),
                                     greatest(
                                       0,
                                       least(
                                         coalesce(
                                           u.completed_count,
                                           t.completed_count + coalesce(u.problems_solved, 0)
                                         ),
                                         32767
                                       )
                                     )
                                   )
                            end,
         score_passed     = case
                              when u.score_passed is not null then u.score_passed
                              when u.correct_count is not null
                               and greatest(
                                     0,
                                     least(
                                       coalesce(
                                         u.completed_count,
                                         t.completed_count + coalesce(u.problems_solved, 0)
                                       ),
                                       32767
                                     )
                                   ) > 0
                              then (
                                least(
                                  u.correct_count,
                                  greatest(
                                    0,
                                    least(
                                      coalesce(
                                        u.completed_count,
                                        t.completed_count + coalesce(u.problems_solved, 0)
                                      ),
                                      32767
                                    )
                                  )
                                ) * 10
                                >= greatest(
                                     0,
                                     least(
                                       coalesce(
                                         u.completed_count,
                                         t.completed_count + coalesce(u.problems_solved, 0)
                                       ),
                                       32767
                                     )
                                   ) * 6
                              )
                              when u.new_status in ('pending', 'in_progress') then null
                              else t.score_passed
                            end,
         completed_at     = case when u.new_status = 'completed'
                                 then coalesce(t.completed_at, now()) end
    from jsonb_to_recordset(p_task_updates) as u(
           task_id uuid, new_status public.task_status, confidence_level smallint,
           problems_solved smallint, completed_count smallint, correct_count smallint,
           score_passed boolean)
   where t.id = u.task_id and t.user_id = p_user_id;

  v_expected := jsonb_array_length(p_topic_reviews);

  update public.topics tp
     set ease_factor      = r.ease_factor,
         interval_days    = r.interval_days,
         repetitions      = r.repetitions,
         next_review_on   = r.next_review_on,
         last_reviewed_at = now()
    from jsonb_to_recordset(p_topic_reviews) as r(
           topic_id uuid, ease_factor numeric, interval_days integer,
           repetitions integer, next_review_on date)
   where tp.id = r.topic_id and tp.user_id = p_user_id;

  get diagnostics v_affected = row_count;
  if v_affected <> v_expected then
    raise exception 'topic_reviews reference % unknown topic(s)', v_expected - v_affected
      using errcode = '23503';
  end if;

  update public.topics tp
     set has_advanced_material = f.has_advanced_material
    from jsonb_to_recordset(coalesce(p_topic_flags, '[]'::jsonb)) as f(
           topic_id uuid, has_advanced_material boolean)
   where tp.id = f.topic_id and tp.user_id = p_user_id and f.has_advanced_material is not null;

  -- §6 Task removals (R8 fix): split into sequential statements so the AFTER
  -- UPDATE/DELETE trigger tasks_sync_parent never collides with a parent row
  -- modified in the same SQL statement (SQLSTATE 27000), and completed steps
  -- of a partially completed group are never overwritten to skipped.
  if jsonb_array_length(coalesce(p_task_removals, '[]'::jsonb)) > 0 then
    -- 6a. Clean child steps (directly requested or belonging to a requested parent).
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    clean_children as (
      select distinct on (t.id) t.id, to_jsonb(t) as snapshot, req.reason
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and t.parent_task_id is not null
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
       where t.completed_count = 0
         and t.status in ('pending', 'rescheduled')
         and not exists (select 1 from public.task_notes n where n.task_id = t.id)
         and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
    ),
    snapshotted as (
      insert into public.daily_log_task_deletions (user_id, daily_log_id, task_id, snapshot, reason)
      select p_user_id, p_daily_log_id, c.id, c.snapshot, left(c.reason, 200)
        from clean_children c
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    deleted as (
      delete from public.tasks t
       using clean_children c
       where t.id = c.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_deleted_children from deleted;

    -- 6b. Clean top-level tasks / containers that now have no remaining children.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    clean_parents as (
      select t.id, to_jsonb(t) as snapshot, req.reason
        from requested req
        join public.tasks t
          on t.id = req.task_id
         and t.user_id = p_user_id
         and t.parent_task_id is null
       where t.completed_count = 0
         and t.status in ('pending', 'rescheduled')
         and not exists (select 1 from public.task_notes n where n.task_id = t.id)
         and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
         and not exists (select 1 from public.tasks child where child.parent_task_id = t.id)
    ),
    snapshotted as (
      insert into public.daily_log_task_deletions (user_id, daily_log_id, task_id, snapshot, reason)
      select p_user_id, p_daily_log_id, p.id, p.snapshot, left(p.reason, 200)
        from clean_parents p
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    deleted as (
      delete from public.tasks t
       using clean_parents p
       where t.id = p.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_deleted_parents from deleted;

    -- 6c. Remaining non-clean, non-completed child steps: set aside as skipped.
    --     Completed sibling steps are never touched; tasks_sync_parent runs
    --     cleanly on the parent after this statement.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    aside_children as (
      select distinct on (t.id) t.id, t.status, t.completed_count, t.confidence_level,
             t.completed_at, t.correct_count, t.score_passed, req.reason
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and t.parent_task_id is not null
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
       where t.status not in ('completed', 'skipped')
    ),
    audited as (
      insert into public.daily_log_task_updates
        (user_id, daily_log_id, task_id, previous_status, new_status, note,
         previous_completed_count, previous_confidence_level, previous_completed_at,
         previous_correct_count, previous_score_passed)
      select p_user_id, p_daily_log_id, c.id, c.status, 'skipped', left(c.reason, 200),
             c.completed_count, c.confidence_level, c.completed_at, c.correct_count, c.score_passed
        from aside_children c
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    applied as (
      update public.tasks t
         set status = 'skipped'
        from aside_children c
       where t.id = c.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_skipped_children from applied;

    -- 6d. Remaining requested standalone tasks (no children left) that are not
    --     already skipped. Parents that still shelter children already had their
    --     status synced by tasks_sync_parent in 6a/6c.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    aside_parents as (
      select t.id, t.status, t.completed_count, t.confidence_level,
             t.completed_at, t.correct_count, t.score_passed, req.reason
        from requested req
        join public.tasks t
          on t.id = req.task_id
         and t.user_id = p_user_id
         and t.parent_task_id is null
       where t.status <> 'skipped'
         and not exists (select 1 from public.tasks child where child.parent_task_id = t.id)
    ),
    audited as (
      insert into public.daily_log_task_updates
        (user_id, daily_log_id, task_id, previous_status, new_status, note,
         previous_completed_count, previous_confidence_level, previous_completed_at,
         previous_correct_count, previous_score_passed)
      select p_user_id, p_daily_log_id, p.id, p.status, 'skipped', left(p.reason, 200),
             p.completed_count, p.confidence_level, p.completed_at, p.correct_count, p.score_passed
        from aside_parents p
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    applied as (
      update public.tasks t
         set status = 'skipped'
        from aside_parents p
       where t.id = p.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_skipped_parents from applied;

    v_removed_ids := v_rem_deleted_children || v_rem_deleted_parents
                     || v_rem_skipped_children || v_rem_skipped_parents;
  end if;

  -- Days the student cannot work.
  --
  -- "Pazar gününü boşalt, o günün görevlerini bugünden başlayarak dağıt" is a
  -- move, not a removal: the work is still theirs, it just cannot be on that
  -- day. Which day each task lands on was decided by the planner, where the
  -- student's real capacity is known; here it is only written down.
  --
  -- The previous day is snapshotted like any other change, so the undo puts
  -- every task back on the day it came from. Minutes the student had pinned to
  -- particular days are dropped with the move: those days were chosen for a
  -- deadline that now sits elsewhere.
  with moves as (
    select distinct on (m.task_id) m.task_id, m.due_date
      from jsonb_to_recordset(coalesce(p_task_moves, '[]'::jsonb)) as m(task_id uuid, due_date date)
     where m.task_id is not null and m.due_date is not null
  ),
  movable as (
    select m.task_id, m.due_date
      from moves m
      join public.tasks t on t.id = m.task_id and t.user_id = p_user_id
     where t.due_date <> m.due_date
  ),
  audited as (
    insert into public.daily_log_task_updates
      (user_id, daily_log_id, task_id, previous_status, new_status, note, previous_due_date,
       previous_starts_on, previous_completed_count, previous_confidence_level,
       previous_completed_at, previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, t.id, t.status, t.status, 'Gün boşaltıldı', t.due_date,
           t.starts_on, t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
      from movable m
      join public.tasks t on t.id = m.task_id and t.user_id = p_user_id
    -- The same task may already have an audit row from a status change in this
    -- very check-in ("5 soru çözdüm, pazarı boşalt"). One row per task is the
    -- rule, so the day it came from is added to the row that is already there.
    on conflict (daily_log_id, task_id) do update
      set previous_due_date  = excluded.previous_due_date,
          previous_starts_on = excluded.previous_starts_on
    returning task_id
  ),
  moved as (
    update public.tasks t
       set due_date        = m.due_date,
           starts_on       = case when t.starts_on > m.due_date then m.due_date else t.starts_on end,
           day_allocations = null
      from movable m
     where t.id = m.task_id and t.user_id = p_user_id
    returning t.id
  )
  select coalesce(array_agg(id), '{}') into v_moved_ids from moved;

  -- A weekday the student says they can never work is a standing fact, not a
  -- fact about this week: it is stored on the profile, where every planner
  -- reads it. The previous value rides along on the log so the undo can put it
  -- back.
  select coalesce(array_agg(distinct value::smallint), '{}') into v_block
    from jsonb_array_elements_text(coalesce(p_block_weekdays, '[]'::jsonb)) as value
   where value ~ '^[1-7]$';

  if array_length(v_block, 1) is not null then
    select coalesce(array_agg(distinct w), '{}') into v_blocked_now
      from (
        select unnest(p.blocked_weekdays) as w from public.profiles p where p.id = p_user_id
        union
        select unnest(v_block)
      ) as merged;

    -- Never every day of the week: a plan with nowhere to go is not a plan.
    if coalesce(array_length(v_blocked_now, 1), 0) <= 6 then
      update public.daily_logs
         set previous_blocked_weekdays = (select p.blocked_weekdays from public.profiles p where p.id = p_user_id)
       where id = p_daily_log_id and previous_blocked_weekdays is null;
      update public.profiles set blocked_weekdays = v_blocked_now where id = p_user_id;
    end if;
  end if;

  with inserted as (
    insert into public.tasks
      (id, user_id, topic_id, type, title, instructions, target_count, estimated_minutes,
       due_date, starts_on, source, rescheduled_from_task_id, origin_daily_log_id, is_extra)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'ai_checkin_reschedule'::public.task_source),
           n.rescheduled_from_task_id, p_daily_log_id, coalesce(n.is_extra, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid, is_extra boolean)
     where n.parent_task_id is null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_created_ids from inserted;

  with inserted_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, starts_on, source, origin_daily_log_id, is_extra)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.parent_task_id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'homework'::public.task_source), p_daily_log_id, coalesce(n.is_extra, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid, is_extra boolean)
      join public.tasks parent on parent.id = n.parent_task_id and parent.user_id = p_user_id
     where n.parent_task_id is not null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_child_ids from inserted_children;

  update public.daily_logs
     set status        = 'succeeded',
         summary       = left(p_summary, 500),
         llm_model     = p_llm_model,
         error_message = null,
         processed_at  = now()
   where id = p_daily_log_id;

  return jsonb_build_object(
    'created_task_ids', to_jsonb(v_created_ids || v_child_ids),
    'removed_task_ids', to_jsonb(v_removed_ids),
    'moved_task_ids', to_jsonb(v_moved_ids)
  );
end;
$_$;

-- ---------------------------------------------------------------------------
-- 7. apply_checkin_edits & restore_checkin_edits: pinned support + undo
--    Base: _girdi/SEMA.sql latest definitions.
-- ---------------------------------------------------------------------------
create or replace function public.apply_checkin_edits(
  p_user_id uuid,
  p_daily_log_id uuid,
  p_task_edits jsonb default '[]'::jsonb,
  p_task_groups jsonb default '[]'::jsonb,
  p_task_notes jsonb default '[]'::jsonb,
  p_time_logs jsonb default '[]'::jsonb,
  p_exam_changes jsonb default '[]'::jsonb,
  p_mistake_resolutions jsonb default '[]'::jsonb
) returns jsonb
  language plpgsql
  set search_path to ''
as $$
declare
  v_log        record;
  v_edited     integer := 0;
  v_grouped    integer := 0;
  v_noted      integer := 0;
  v_logged     integer := 0;
  v_exams      integer := 0;
  v_resolved   integer := 0;
begin
  select status, reverted_at into v_log
    from public.daily_logs
   where id = p_daily_log_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log.status <> 'succeeded' or v_log.reverted_at is not null then
    raise exception 'daily_log % is not an open, processed check-in', p_daily_log_id
      using errcode = '55000';
  end if;

  -- 1. Field edits. The request carries only the keys it wants changed, and
  --    the snapshot carries the same keys as they were: the undo needs no
  --    knowledge of which field meant what.
  with request as (
    select (x ->> 'task_id')::uuid as task_id,
           coalesce(x -> 'fields', '{}'::jsonb) as fields
      from jsonb_array_elements(coalesce(p_task_edits, '[]'::jsonb)) as x
     where x ? 'task_id'
  ),
  target as (
    select t.id,
           r.fields,
           jsonb_build_object(
             'title',             to_jsonb(t.title),
             'instructions',      to_jsonb(t.instructions),
             'type',              to_jsonb(t.type::text),
             'target_count',      to_jsonb(t.target_count),
             'estimated_minutes', to_jsonb(t.estimated_minutes),
             'starts_on',         to_jsonb(t.starts_on),
             'day_allocations',   coalesce(t.day_allocations, 'null'::jsonb),
             'pinned',            to_jsonb(t.pinned)
           ) as snapshot,
           t.status, t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
      from request r
      join public.tasks t on t.id = r.task_id and t.user_id = p_user_id
  ),
  audited as (
    insert into public.daily_log_task_updates as a
      (user_id, daily_log_id, task_id, previous_status, new_status, previous_fields,
       previous_completed_count, previous_confidence_level, previous_completed_at,
       previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, g.id, g.status, g.status, g.snapshot,
           g.completed_count, g.confidence_level, g.completed_at, g.correct_count, g.score_passed
      from target g
    on conflict (daily_log_id, task_id) do update
      set previous_fields = coalesce(a.previous_fields, excluded.previous_fields)
    returning a.task_id
  ),
  applied as (
    update public.tasks t
       set title = case when g.fields ? 'title'
                        then left(g.fields ->> 'title', 200) else t.title end,
           instructions = case when g.fields ? 'instructions'
                               then left(g.fields ->> 'instructions', 2000) else t.instructions end,
           type = case when g.fields ? 'type'
                       then (g.fields ->> 'type')::public.task_type else t.type end,
           target_count = case when g.fields ? 'target_count'
                               then (g.fields ->> 'target_count')::smallint else t.target_count end,
           estimated_minutes = case when g.fields ? 'estimated_minutes'
                                    then (g.fields ->> 'estimated_minutes')::smallint
                                    else t.estimated_minutes end,
           starts_on = case when g.fields ? 'starts_on'
                            then (g.fields ->> 'starts_on')::date else t.starts_on end,
           day_allocations = case
                               when not (g.fields ? 'day_allocations') then t.day_allocations
                               when g.fields -> 'day_allocations' = 'null'::jsonb then null
                               else g.fields -> 'day_allocations'
                             end,
           pinned = case when g.fields ? 'pinned'
                         then coalesce((g.fields ->> 'pinned')::boolean, t.pinned)
                         else t.pinned end
      from target g
     where t.id = g.id and t.user_id = p_user_id
    returning t.id
  )
  select count(*) into v_edited from applied;

  -- 2. Grouping. A task only becomes a step of another when the shape stays
  --    one level deep and neither row is the other's ancestor; anything else
  --    is dropped rather than raised, so one bad pair cannot lose a report.
  with request as (
    select (x ->> 'parent_task_id')::uuid as parent_id,
           child::uuid as child_id
      from jsonb_array_elements(coalesce(p_task_groups, '[]'::jsonb)) as x
      cross join lateral jsonb_array_elements_text(coalesce(x -> 'child_task_ids', '[]'::jsonb)) as child
  ),
  valid as (
    select distinct r.parent_id, c.id as child_id,
           jsonb_build_object('parent_task_id', to_jsonb(c.parent_task_id)) as snapshot,
           c.status, c.completed_count, c.confidence_level, c.completed_at, c.correct_count, c.score_passed
      from request r
      join public.tasks p on p.id = r.parent_id and p.user_id = p_user_id and p.parent_task_id is null
      join public.tasks c on c.id = r.child_id and c.user_id = p_user_id
     where c.id <> p.id
       and c.parent_task_id is distinct from p.id
       and not exists (select 1 from public.tasks g where g.parent_task_id = c.id)
  ),
  audited as (
    insert into public.daily_log_task_updates as a
      (user_id, daily_log_id, task_id, previous_status, new_status, previous_fields,
       previous_completed_count, previous_confidence_level, previous_completed_at,
       previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, v.child_id, v.status, v.status, v.snapshot,
           v.completed_count, v.confidence_level, v.completed_at, v.correct_count, v.score_passed
      from valid v
    on conflict (daily_log_id, task_id) do update
      set previous_fields = coalesce(a.previous_fields, '{}'::jsonb) || excluded.previous_fields
    returning a.task_id
  ),
  attached as (
    update public.tasks t
       set parent_task_id = v.parent_id
      from valid v
     where t.id = v.child_id and t.user_id = p_user_id
    returning t.id
  )
  select count(*) into v_grouped from attached;

  -- 3. Notes the report dictates for a task.
  with added as (
    insert into public.task_notes (user_id, task_id, body, source_daily_log_id)
    select p_user_id, t.id, left(n.body, 2000), p_daily_log_id
      from jsonb_to_recordset(coalesce(p_task_notes, '[]'::jsonb)) as n(task_id uuid, body text)
      join public.tasks t on t.id = n.task_id and t.user_id = p_user_id
     where char_length(trim(coalesce(n.body, ''))) > 0
    returning id
  )
  select count(*) into v_noted from added;

  -- 4. Time the student says they spent. Stored as a closed session on the day
  --    it happened, exactly like a session logged by hand.
  with added as (
    insert into public.task_sessions (user_id, task_id, started_at, ended_at, minutes, source_daily_log_id)
    select p_user_id, t.id,
           (l.on_date + time '12:00')::timestamptz,
           (l.on_date + time '12:00')::timestamptz + make_interval(mins => l.minutes),
           l.minutes, p_daily_log_id
      from jsonb_to_recordset(coalesce(p_time_logs, '[]'::jsonb))
             as l(task_id uuid, minutes smallint, on_date date)
      join public.tasks t on t.id = l.task_id and t.user_id = p_user_id
     where l.minutes between 1 and 1440 and l.on_date is not null
    returning id
  )
  select count(*) into v_logged from added;

  -- 5. Exams: added, moved or called off. Each one keeps the row it replaced.
  with request as (
    select x ->> 'action' as action,
           (x ->> 'exam_id')::uuid as exam_id,
           (x ->> 'course_id')::uuid as course_id,
           x ->> 'title' as title,
           x ->> 'kind' as kind,
           (x ->> 'exam_date')::date as exam_date
      from jsonb_array_elements(coalesce(p_exam_changes, '[]'::jsonb)) as x
  ),
  before as (
    select r.action, e.id, to_jsonb(e) as snapshot
      from request r
      join public.exams e on e.id = r.exam_id and e.user_id = p_user_id
  ),
  deleted as (
    delete from public.exams e
     using request r
     where r.action = 'delete' and e.id = r.exam_id and e.user_id = p_user_id
    returning e.id
  ),
  updated as (
    update public.exams e
       set title     = coalesce(left(r.title, 120), e.title),
           kind      = coalesce(r.kind::public.exam_kind, e.kind),
           exam_date = coalesce(r.exam_date, e.exam_date)
      from request r
     where r.action = 'update' and e.id = r.exam_id and e.user_id = p_user_id
    returning e.id
  ),
  inserted as (
    insert into public.exams (user_id, course_id, kind, title, exam_date)
    select p_user_id, c.id, coalesce(r.kind, 'other')::public.exam_kind,
           left(coalesce(r.title, 'Sınav'), 120), r.exam_date
      from request r
      join public.courses c on c.id = r.course_id and c.user_id = p_user_id
     where r.action = 'insert' and r.exam_date is not null
    returning id
  ),
  audited as (
    insert into public.daily_log_exam_changes (user_id, daily_log_id, exam_id, action, previous)
    select p_user_id, p_daily_log_id, b.id, b.action, b.snapshot
      from before b
     where b.action in ('delete', 'update')
       and (b.id in (select id from deleted) or b.id in (select id from updated))
    union all
    select p_user_id, p_daily_log_id, i.id, 'insert', null from inserted i
    returning exam_id
  )
  select count(*) into v_exams from audited;

  -- 6. Book entries the student says they have now.
  with closed as (
    update public.topic_mistakes m
       set resolved_at = now(),
           resolved_by_daily_log_id = p_daily_log_id
      from jsonb_to_recordset(coalesce(p_mistake_resolutions, '[]'::jsonb)) as r(mistake_id uuid)
     where m.id = r.mistake_id and m.user_id = p_user_id and m.resolved_at is null
    returning m.id
  )
  select count(*) into v_resolved from closed;

  return jsonb_build_object(
    'edited', v_edited, 'grouped', v_grouped, 'noted', v_noted,
    'logged', v_logged, 'exams', v_exams, 'resolved', v_resolved
  );
end;
$$;

create or replace function public.restore_checkin_edits() returns trigger
  language plpgsql security definer
  set search_path to ''
as $$
begin
  -- 1. Every edited field, back to the value the snapshot holds. A key that is
  --    absent was never touched; a key holding JSON null was null before.
  update public.tasks t
     set title = case when a.previous_fields ? 'title'
                      then coalesce(a.previous_fields ->> 'title', t.title) else t.title end,
         instructions = case when a.previous_fields ? 'instructions'
                             then a.previous_fields ->> 'instructions' else t.instructions end,
         type = case when a.previous_fields ? 'type'
                     then (a.previous_fields ->> 'type')::public.task_type else t.type end,
         target_count = case when a.previous_fields ? 'target_count'
                             then (a.previous_fields ->> 'target_count')::smallint
                             else t.target_count end,
         estimated_minutes = case when a.previous_fields ? 'estimated_minutes'
                                  then (a.previous_fields ->> 'estimated_minutes')::smallint
                                  else t.estimated_minutes end,
         starts_on = case when a.previous_fields ? 'starts_on'
                          then (a.previous_fields ->> 'starts_on')::date else t.starts_on end,
         day_allocations = case
                             when not (a.previous_fields ? 'day_allocations') then t.day_allocations
                             when a.previous_fields -> 'day_allocations' = 'null'::jsonb then null
                             else a.previous_fields -> 'day_allocations'
                           end,
         parent_task_id = case when a.previous_fields ? 'parent_task_id'
                               then (a.previous_fields ->> 'parent_task_id')::uuid
                               else t.parent_task_id end,
         pinned = case when a.previous_fields ? 'pinned'
                       then coalesce((a.previous_fields ->> 'pinned')::boolean, t.pinned)
                       else t.pinned end
    from public.daily_log_task_updates a
   where a.daily_log_id = new.id
     and a.user_id = new.user_id
     and a.previous_fields is not null
     and t.id = a.task_id
     and t.user_id = new.user_id;

  -- 2. Notes and time this check-in added. Anything the student wrote or timed
  --    themselves carries no source log and is left alone.
  delete from public.task_notes
   where source_daily_log_id = new.id and user_id = new.user_id;

  delete from public.task_sessions
   where source_daily_log_id = new.id and user_id = new.user_id;

  -- 3. Book entries it closed are open again; ones ticked off by hand stay shut.
  update public.topic_mistakes
     set resolved_at = null, resolved_by_daily_log_id = null
   where resolved_by_daily_log_id = new.id and user_id = new.user_id;

  -- 4. Exams, in the order that keeps the calendar consistent: take back what
  --    it added, then put back what it changed or called off.
  delete from public.exams e
   using public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'insert' and e.id = c.exam_id and e.user_id = new.user_id;

  update public.exams e
     set course_id      = (c.previous ->> 'course_id')::uuid,
         kind           = (c.previous ->> 'kind')::public.exam_kind,
         title          = c.previous ->> 'title',
         exam_date      = (c.previous ->> 'exam_date')::date,
         start_time     = (c.previous ->> 'start_time')::time,
         weight_percent = (c.previous ->> 'weight_percent')::numeric
    from public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'update' and e.id = c.exam_id and e.user_id = new.user_id;

  insert into public.exams
    (id, user_id, course_id, kind, title, exam_date, start_time, weight_percent, created_at)
  select (c.previous ->> 'id')::uuid, new.user_id, (c.previous ->> 'course_id')::uuid,
         (c.previous ->> 'kind')::public.exam_kind, c.previous ->> 'title',
         (c.previous ->> 'exam_date')::date, (c.previous ->> 'start_time')::time,
         (c.previous ->> 'weight_percent')::numeric,
         coalesce((c.previous ->> 'created_at')::timestamptz, now())
    from public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'delete'
     -- The course may have gone in the meantime; an exam cannot outlive it.
     and exists (
       select 1 from public.courses co
        where co.id = (c.previous ->> 'course_id')::uuid and co.user_id = new.user_id
     )
  on conflict (id) do nothing;

  -- 5. A container this check-in created to group existing work is empty now
  --    that its steps have been handed back. revert_daily_checkin could not
  --    remove it while it still sheltered them, so it goes here — and only if
  --    it is still untouched, which is the same test that function applies.
  delete from public.tasks t
   where t.user_id = new.user_id
     and t.origin_daily_log_id = new.id
     and t.status = 'pending'
     and t.completed_count = 0
     and not exists (select 1 from public.tasks c where c.parent_task_id = t.id)
     and not exists (select 1 from public.task_notes n where n.task_id = t.id)
     and not exists (select 1 from public.task_sessions s where s.task_id = t.id);

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. revert_daily_checkin: restore score_passed / pinned / is_extra + undo
--    linked focus_sessions logged via daily_log_focus_sessions (1.1).
--    Base: _girdi/SEMA.sql latest definition.
-- ---------------------------------------------------------------------------
create or replace function public.revert_daily_checkin(p_daily_log_id uuid) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user            uuid := auth.uid();
  v_log             record;
  v_tasks_restored  integer := 0;
  v_topics_restored integer := 0;
  v_tasks_deleted   integer := 0;
  v_tasks_recreated integer := 0;
  v_children_back   integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select id, status, reverted_at, previous_blocked_weekdays into v_log
    from public.daily_logs
   where id = p_daily_log_id and user_id = v_user
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log.status <> 'succeeded' then
    raise exception 'only a processed check-in can be undone' using errcode = '55000';
  end if;
  if v_log.reverted_at is not null then
    raise exception 'this check-in was already undone' using errcode = '55000';
  end if;

  update public.tasks t
     set status           = a.previous_status,
         -- A task this check-in moved to another day goes back to its own day,
         -- and to the day its window opened on before the move.
         due_date         = coalesce(a.previous_due_date, t.due_date),
         starts_on        = case when a.previous_due_date is null then t.starts_on else a.previous_starts_on end,
         completed_count  = coalesce(a.previous_completed_count, t.completed_count),
         correct_count    = a.previous_correct_count,
         confidence_level = a.previous_confidence_level,
         completed_at     = a.previous_completed_at,
         score_passed     = a.previous_score_passed
    from public.daily_log_task_updates a
   where a.daily_log_id = p_daily_log_id
     and a.user_id = v_user
     and t.id = a.task_id
     and t.user_id = v_user;
  get diagnostics v_tasks_restored = row_count;

  -- Deleted rows come back from their snapshots: parents first, so the steps
  -- have something to hang off.
  with restored as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, completed_at, created_at,
       pinned, is_extra, score_passed)
    select (d.snapshot ->> 'id')::uuid, v_user, (d.snapshot ->> 'topic_id')::uuid, null,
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
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
      from public.daily_log_task_deletions d
     where d.daily_log_id = p_daily_log_id
       and d.user_id = v_user
       and d.snapshot ->> 'parent_task_id' is null
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_tasks_recreated from restored;

  with restored_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, completed_at, created_at,
       pinned, is_extra, score_passed)
    select (d.snapshot ->> 'id')::uuid, v_user, (d.snapshot ->> 'topic_id')::uuid,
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
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
      from public.daily_log_task_deletions d
     where d.daily_log_id = p_daily_log_id
       and d.user_id = v_user
       and d.snapshot ->> 'parent_task_id' is not null
       -- Only when the parent is back (or never left).
       and exists (select 1 from public.tasks p where p.id = (d.snapshot ->> 'parent_task_id')::uuid)
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_children_back from restored_children;

  update public.topics tp
     set ease_factor           = s.previous_ease_factor,
         interval_days         = s.previous_interval_days,
         repetitions           = s.previous_repetitions,
         next_review_on        = s.previous_next_review_on,
         last_reviewed_at      = s.previous_last_reviewed_at,
         has_advanced_material = s.previous_has_advanced_material
    from public.daily_log_topic_updates s
   where s.daily_log_id = p_daily_log_id
     and s.user_id = v_user
     and tp.id = s.topic_id
     and tp.user_id = v_user;
  get diagnostics v_topics_restored = row_count;

  -- Work this check-in created, unless the student has since used it — and a
  -- parent counts as used when any of its steps has been.
  with removable as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = v_user
       and t.origin_daily_log_id = p_daily_log_id
       and t.status = 'pending'
       and t.completed_count = 0
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
  ),
  keepers as (
    select p.id
      from public.tasks p
     where p.user_id = v_user
       and exists (
         select 1 from public.tasks c
          where c.parent_task_id = p.id and c.id not in (select id from removable)
       )
  ),
  removed_children as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is not null and t.id not in (select id from keepers)
    returning 1
  ),
  removed_parents as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is null and t.id not in (select id from keepers)
    returning 1
  )
  select (select count(*) from removed_children) + (select count(*) from removed_parents)
    into v_tasks_deleted;

  delete from public.topic_mistakes
   where user_id = v_user and source_daily_log_id = p_daily_log_id;

  -- Study time recorded by this change set (record_task_results logTime:true).
  delete from public.focus_sessions f
   using public.daily_log_focus_sessions df
   where df.daily_log_id = p_daily_log_id
     and df.user_id = v_user
     and f.id = df.focus_session_id
     and f.user_id = v_user;

  delete from public.daily_log_focus_sessions
   where daily_log_id = p_daily_log_id and user_id = v_user;

  -- A weekday this check-in closed opens again.
  if v_log.previous_blocked_weekdays is not null then
    update public.profiles
       set blocked_weekdays = v_log.previous_blocked_weekdays
     where id = v_user;
  end if;

  update public.daily_logs set reverted_at = now() where id = p_daily_log_id;

  return jsonb_build_object(
    'tasks_restored', v_tasks_restored,
    'topics_restored', v_topics_restored,
    'tasks_deleted', v_tasks_deleted,
    'tasks_recreated', v_tasks_recreated + v_children_back
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Pinning guards in SQL automated processes (TASARIM B.7 #8, #9, #11, #12)
--    Base: _girdi/SEMA.sql latest definitions.
-- ---------------------------------------------------------------------------
create or replace function public.weekly_plan_removable_task_ids(
  p_user_id uuid,
  p_from date,
  p_to date
) returns uuid[]
  language sql stable
  set search_path to ''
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
       and not t.pinned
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

create or replace function public.apply_weekly_plan(
  p_user_id uuid,
  p_week_start date,
  p_week_end date,
  p_tasks jsonb
) returns jsonb
  language plpgsql
  set search_path to ''
as $$
declare
  v_deleted   integer := 0;
  v_inserted  integer := 0;
  v_children  integer := 0;
begin
  if p_week_end < p_week_start then
    raise exception 'week_end % precedes week_start %', p_week_end, p_week_start using errcode = '22007';
  end if;

  with candidate as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = p_user_id
       and t.source = 'ai_weekly_plan'
       and t.status = 'pending'
       and t.completed_count = 0
       and t.rescheduled_from_task_id is null
       and not t.pinned
       and t.due_date between p_week_start and p_week_end
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
  ),
  -- A container whose steps are not all replaceable stays, and shelters them.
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
    select c.id, c.parent_task_id
      from candidate c
     where c.id not in (select id from sheltering)
       -- A step goes only with its container; a half-emptied group would be
       -- rebuilt as a duplicate next time.
       and (
         c.parent_task_id is null
         or c.parent_task_id in (select id from candidate where id not in (select id from sheltering))
       )
  ),
  deleted_children as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is not null and t.user_id = p_user_id
    returning 1
  ),
  deleted_parents as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is null and t.user_id = p_user_id
    returning 1
  )
  select (select count(*) from deleted_children) + (select count(*) from deleted_parents)
    into v_deleted;

  -- Containers first: a step cannot reference a row that is not there yet.
  with inserted as (
    insert into public.tasks
      (id, user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes, n.due_date, 'ai_weekly_plan'
      from jsonb_to_recordset(p_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date)
     where n.parent_task_id is null
       and n.due_date between p_week_start and p_week_end
    returning 1
  )
  select count(*) into v_inserted from inserted;

  with inserted_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, source)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.parent_task_id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, n.due_date, 'ai_weekly_plan'
      from jsonb_to_recordset(p_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date)
      join public.tasks parent on parent.id = n.parent_task_id and parent.user_id = p_user_id
     where n.parent_task_id is not null
       and n.due_date between p_week_start and p_week_end
    returning 1
  )
  select count(*) into v_children from inserted_children;

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted + v_children);
end;
$$;

create or replace function public.undo_weekly_plan_run(p_user_id uuid, p_run_id uuid) returns jsonb
  language plpgsql
  set search_path to ''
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
       and not t.pinned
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
       completed_at, created_at, pinned, is_extra, score_passed)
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
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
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
       completed_at, created_at, pinned, is_extra, score_passed)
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
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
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

create or replace function public.task_untouched(p_task_id uuid) returns boolean
  language sql stable security definer
  set search_path to ''
as $$
  select exists (
    select 1 from public.tasks t
     where t.id = p_task_id
       and t.status = 'pending'
       and t.completed_count = 0
       and not t.is_priority
       and not t.pinned
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (select 1 from public.focus_sessions f where f.task_id = t.id)
       and not exists (select 1 from public.attachments a where a.task_id = t.id)
       and not exists (select 1 from public.daily_log_task_updates u where u.task_id = t.id)
       and not exists (select 1 from public.topic_mistakes m where m.task_id = t.id)
  )
$$;

create or replace function public.tidy_generated_tasks(p_user_id uuid default null::uuid) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_renamed   integer := 0;
  v_grouped   integer := 0;
  v_reviewed  integer := 0;
  v_removed   integer := 0;
  v_pair      record;
  v_container uuid;
  v_keeper    uuid;
  v_reviews   uuid[];
  v_topic     record;
begin
  -- 3. Reviews first: what they become decides what they are named. A
  --    review is an open task from the review job, or from an old plan's
  --    review pair. On a finished topic whose open reviews are all untouched,
  --    the earliest stays as the one review and the rest go.
  for v_topic in
    select r.user_id, r.topic_id, tp.title as topic_title
      from public.tasks r
      join public.topics tp on tp.id = r.topic_id and tp.user_id = r.user_id
     where (p_user_id is null or r.user_id = p_user_id)
       and r.status in ('pending', 'in_progress')
       and r.parent_task_id is null
       and (r.source = 'spaced_repetition'
            or (r.source = 'ai_weekly_plan' and (r.type = 'spaced_review' or r.title like 'Tekrar:%')))
     group by r.user_id, r.topic_id, tp.title
    having bool_and(public.task_untouched(r.id))
       and (count(*) > 1 or bool_or(r.type <> 'spaced_review' or r.target_count is distinct from 5))
       and public.topic_loop_finished(r.user_id, r.topic_id)
  loop
    select array_agg(r.id order by r.due_date, r.created_at, r.id)
      into v_reviews
      from public.tasks r
     where r.user_id = v_topic.user_id and r.topic_id = v_topic.topic_id
       and r.status in ('pending', 'in_progress')
       and r.parent_task_id is null
       and (r.source = 'spaced_repetition'
            or (r.source = 'ai_weekly_plan' and (r.type = 'spaced_review' or r.title like 'Tekrar:%')));
    v_keeper := v_reviews[1];

    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, case when t.id = v_keeper then 'reviewed' else 'removed' end
      from public.tasks t
     where t.id = any (v_reviews)
    on conflict (task_id) do nothing;

    with gone as (
      delete from public.tasks t
       where t.id = any (v_reviews) and t.id <> v_keeper
      returning 1
    )
    select v_removed + count(*) into v_removed from gone;

    -- Same task as create_due_review_tasks makes (reviewCopy in study-loop.ts).
    update public.tasks
       set type              = 'spaced_review',
           title             = left('Tekrar: ' || v_topic.topic_title || ' — 5 soru', 200),
           instructions      = 'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. '
                                 || 'Takıldığın soruyu "Takıldığın yerler"e yaz.',
           target_count      = 5,
           estimated_minutes = 15
     where id = v_keeper;
    v_reviewed := v_reviewed + 1;
  end loop;

  -- 1. Names. Planner and sprint tasks by kind; the old job's "reviews" on a
  --    topic still in its loop by the step they really are.
  with renamed as (
    select t.id,
           left(case
             when t.type = 'concept_note' then tp.title || ' — konsept sayfasına ekle'
             when t.type = 'feynman' then tp.title || ' — Feynman sayfası yaz'
             when t.type = 'quiz' and t.title ilike '%hoca%' then tp.title || ' — hocanın sorularını çöz'
             when t.type = 'quiz' then tp.title || ' — ' || coalesce(t.target_count, 10) || ' soruluk sınavı çöz'
             when t.type = 'advanced_problems' then tp.title || ' — ileri seviye problemler'
             when t.type = 'learning' then tp.title || ' — öğrenme görevi'
             when t.type = 'spaced_review' then 'Tekrar: ' || tp.title || ' — ' || coalesce(t.target_count, 5) || ' soru'
           end, 200) as title
      from public.tasks t
      join public.topics tp on tp.id = t.topic_id and tp.user_id = t.user_id
     where (p_user_id is null or t.user_id = p_user_id)
       and not t.pinned
       and (
         (t.source in ('ai_weekly_plan', 'exam_cram')
            and t.type in ('concept_note', 'feynman', 'quiz', 'advanced_problems', 'learning', 'spaced_review')
            -- An old plan's review pair ("Tekrar: … — Feynman sayfası") is not a loop step.
            and not (t.type <> 'spaced_review' and t.title like 'Tekrar:%'))
         or (t.source = 'spaced_repetition'
            and t.status in ('pending', 'in_progress')
            and t.type in ('concept_note', 'feynman', 'quiz')
            and not public.topic_loop_finished(t.user_id, t.topic_id))
       )
  ),
  changed as (
    select r.id, r.title from renamed r
      join public.tasks t on t.id = r.id
     where r.title is not null and t.title is distinct from r.title
  ),
  saved as (
    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, 'renamed'
      from public.tasks t join changed c on c.id = t.id
    on conflict (task_id) do nothing
    returning 1
  ),
  updated as (
    update public.tasks t set title = c.title from changed c where t.id = c.id
    returning 1
  )
  select v_renamed + (select count(*) from updated) into v_renamed;

  -- 2. Groups. One open, loose concept page and one open, loose Feynman page of
  --    a topic, both from the weekly plan: one sitting, so one learning task.
  for v_pair in
    select c.user_id, c.topic_id, tp.title as topic_title, c.id as concept_id, f.id as feynman_id,
           greatest(c.due_date, f.due_date) as due_date
      from public.tasks c
      join public.tasks f
        on f.user_id = c.user_id and f.topic_id = c.topic_id
       and f.type = 'feynman' and f.source = 'ai_weekly_plan'
       and f.status in ('pending', 'in_progress') and f.parent_task_id is null
       and not f.pinned
      join public.topics tp on tp.id = c.topic_id and tp.user_id = c.user_id
     where (p_user_id is null or c.user_id = p_user_id)
       and c.type = 'concept_note' and c.source = 'ai_weekly_plan'
       and c.status in ('pending', 'in_progress') and c.parent_task_id is null
       and not c.pinned
       -- Exactly one of each: anything else is not a pair to guess at.
       and (select count(*) from public.tasks x
             where x.user_id = c.user_id and x.topic_id = c.topic_id and x.type = 'concept_note'
               and x.source = 'ai_weekly_plan' and x.status in ('pending', 'in_progress')
               and x.parent_task_id is null) = 1
       and (select count(*) from public.tasks x
             where x.user_id = c.user_id and x.topic_id = c.topic_id and x.type = 'feynman'
               and x.source = 'ai_weekly_plan' and x.status in ('pending', 'in_progress')
               and x.parent_task_id is null) = 1
  loop
    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, 'regrouped'
      from public.tasks t
     where t.id in (v_pair.concept_id, v_pair.feynman_id)
    on conflict (task_id) do nothing;

    -- Same container the weekly plan builds (buildPlanRows): no minutes, no count.
    insert into public.tasks
      (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    values
      (v_pair.user_id, v_pair.topic_id, 'learning', left(v_pair.topic_title || ' — öğrenme görevi', 200),
       'Konsept sayfası ve Feynman anlatımı aynı oturum: önce sayfaya ekle, sonra kapat ve boş kâğıda anlat.',
       null, null, v_pair.due_date, 'ai_weekly_plan')
    returning id into v_container;

    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    values
      (v_container, v_pair.user_id, left(v_pair.topic_title || ' — öğrenme görevi', 200), null, 'learning',
       'ai_weekly_plan', 'pending', null, null, null, 'created');

    -- The parent's status follows its steps (sync_parent_task_status).
    update public.tasks set parent_task_id = v_container where id in (v_pair.concept_id, v_pair.feynman_id);
    v_grouped := v_grouped + 1;
  end loop;

  return jsonb_build_object(
    'renamed', v_renamed,
    'grouped', v_grouped,
    'reviews', v_reviewed,
    'removed', v_removed
  );
end;
$$;

create or replace function public.set_topics_in_study_cycle(
  p_topic_ids uuid[],
  p_in_cycle boolean
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user    uuid := auth.uid();
  v_topics  uuid[];
  v_removed integer := 0;
  v_kept    integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_in_cycle is null then
    raise exception 'p_in_cycle must not be null' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_topic_ids), 0) > 300 then
    raise exception 'too many topics' using errcode = '22023';
  end if;

  -- Only the caller's own topics; anything else in the list is ignored.
  with changed as (
    update public.topics
       set in_study_cycle = p_in_cycle
     where user_id = v_user
       and id = any (coalesce(p_topic_ids, '{}'::uuid[]))
    returning id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into v_topics from changed;

  if p_in_cycle or cardinality(v_topics) = 0 then
    return jsonb_build_object('topics', cardinality(v_topics), 'tasks_removed', 0, 'tasks_kept', 0);
  end if;

  with candidate as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = v_user
       and t.topic_id = any (v_topics)
       and t.source in ('ai_weekly_plan', 'spaced_repetition', 'exam_cram')
       and t.status = 'pending'
       and t.completed_count = 0
       and not t.is_priority
       and not t.pinned
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (select 1 from public.focus_sessions f where f.task_id = t.id)
       and not exists (select 1 from public.attachments a where a.task_id = t.id)
       and not exists (select 1 from public.daily_log_task_updates u where u.task_id = t.id)
       and not exists (select 1 from public.topic_mistakes m where m.task_id = t.id)
  ),
  -- Group-aware, exactly like apply_weekly_plan: a container with a step that
  -- is not removable stays and shelters its steps, and a step goes only with
  -- its container.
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
    select c.id, c.parent_task_id
      from candidate c
     where c.id not in (select id from sheltering)
       and (
         c.parent_task_id is null
         or c.parent_task_id in (select id from candidate where id not in (select id from sheltering))
       )
  ),
  deleted_children as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is not null and t.user_id = v_user
    returning 1
  ),
  deleted_parents as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is null and t.user_id = v_user
    returning 1
  )
  select (select count(*) from deleted_children) + (select count(*) from deleted_parents)
    into v_removed;

  select count(*) into v_kept
    from public.tasks t
   where t.user_id = v_user
     and t.topic_id = any (v_topics)
     and t.status in ('pending', 'in_progress');

  return jsonb_build_object('topics', cardinality(v_topics), 'tasks_removed', v_removed, 'tasks_kept', v_kept);
end;
$$;

create or replace function public.apply_exam_retro(
  p_exam_id uuid,
  p_outcome smallint,
  p_note text,
  p_flagged_topic_ids uuid[] default '{}'::uuid[]
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user    uuid := auth.uid();
  v_today   date;
  v_updated integer := 0;
  v_closed  integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome < 1 or p_outcome > 5 then
    raise exception 'outcome must be between 1 and 5' using errcode = '22023';
  end if;

  perform 1 from public.exams where id = p_exam_id and user_id = v_user;
  if not found then
    raise exception 'exam % not found', p_exam_id using errcode = 'P0002';
  end if;

  v_today := public.user_today(v_user);

  with covered as (
    select tp.id, tp.ease_factor, tp.interval_days, tp.repetitions, tp.next_review_on, tp.last_reviewed_at,
           case when tp.id = any (coalesce(p_flagged_topic_ids, '{}'::uuid[])) then 2 else p_outcome end as quality
      from public.topics tp
      join public.exam_topics et on et.topic_id = tp.id and et.exam_id = p_exam_id and et.user_id = v_user
     where tp.user_id = v_user
       and tp.in_study_cycle
       and public.topic_loop_finished(v_user, tp.id)
  ),
  computed as (
    select c.*,
           least(3.00, greatest(1.30, s.ease_factor)) as new_ease,
           least(365, greatest(1, s.interval_days)) as new_interval,
           least(999, greatest(0, s.repetitions)) as new_reps
      from covered c
      cross join lateral public.sm2_next(c.ease_factor, c.interval_days, c.repetitions, c.quality) s
  ),
  logged as (
    insert into public.topic_review_events
      (user_id, topic_id, reviewed_on, source, quality, confidence,
       ease_before, ease_after, interval_before, interval_after,
       repetitions_before, repetitions_after, next_review_before, next_review_on,
       last_reviewed_before, exam_id)
    select v_user, c.id, v_today, 'exam', c.quality, p_outcome,
           c.ease_factor, c.new_ease, c.interval_days, c.new_interval,
           c.repetitions, c.new_reps, c.next_review_on, v_today + c.new_interval,
           c.last_reviewed_at, p_exam_id
      from computed c
    returning 1
  ),
  updated as (
    update public.topics tp
       set ease_factor      = c.new_ease,
           interval_days    = c.new_interval,
           repetitions      = c.new_reps,
           next_review_on   = v_today + c.new_interval,
           last_reviewed_at = now()
      from computed c
     where tp.id = c.id and tp.user_id = v_user
    returning 1
  )
  select (select count(*) from updated) into v_updated;

  with closed as (
    update public.tasks t
       set status = 'skipped'
     where t.user_id = v_user
       and t.origin_exam_id = p_exam_id
       and t.source = 'exam_cram'
       and t.status in ('pending', 'in_progress')
       and not t.pinned
    returning 1
  )
  select count(*) into v_closed from closed;

  update public.exams
     set outcome      = p_outcome,
         outcome_note = left(p_note, 500),
         reviewed_at  = now()
   where id = p_exam_id and user_id = v_user;

  return jsonb_build_object('topics_updated', v_updated, 'tasks_closed', v_closed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. complete_mixed_set: record score_passed consistently (1.1/R14)
--     Base: _girdi/SEMA.sql latest definition.
-- ---------------------------------------------------------------------------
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
