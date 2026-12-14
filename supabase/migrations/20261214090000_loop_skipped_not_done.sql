-- A skipped loop step is not a done one; a part of a mixed set, homework and
-- extra work never stand in for a loop step (bug report H1 + H2, Dec 14 2026).
--
-- topics.loop_preserved_steps: steps DONE on a task the student later removed
--   (taskRemovals keepLoop, the task was completed). They count as done.
-- topics.loop_skipped_steps: steps removed WITHOUT being done (taskRemovals
--   keepLoop, the task was open). They are NOT done: the loop is not finished
--   by them and no review comes from them. Automatic planners leave them alone;
--   a task added for the step again (addWork) takes it off the list.
--
-- 1. task_loop_steps(): the one rule for which loop steps a task does the job
--    of. Mirrors loopStepsOf() in supabase/functions/_shared/domain/study-loop.ts.
-- 2. topic_loop_finished() / topic_loop_steps(): count only real work and
--    preserved steps; skipped steps no longer count.
-- 3. apply_daily_checkin(): removing homework or a mixed set's part keeps or
--    skips no step (only that branch of §6 changes).
-- 4. Trigger: a new task for a skipped step takes the step off the skipped list.
-- 5. reset_topic_loop_steps(): clear wrongly kept or skipped steps, undoable
--    through undo_batches (manage_topics resetLoop).

comment on column public.topics.loop_preserved_steps is
  'Study-loop steps DONE on a task the student later removed (taskRemovals keepLoop=true, task was completed). Count as done.';
comment on column public.topics.loop_skipped_steps is
  'Study-loop steps removed WITHOUT being done (taskRemovals keepLoop=true, task was open). NOT done: the loop is not finished by them; automatic planners leave them alone; a new task for the step removes it from this list.';

-- ---------------------------------------------------------------------------
-- 1. task_loop_steps
-- ---------------------------------------------------------------------------
create or replace function public.task_loop_steps(
  p_type text,
  p_source text,
  p_parent_task_id uuid,
  p_is_extra boolean
) returns text[]
  language sql immutable
  set search_path to ''
as $$
  select case
           when coalesce(p_is_extra, false) then '{}'::text[]
           when p_source = 'homework' then '{}'::text[]
           when p_type = 'problem_set' and p_parent_task_id is not null then '{}'::text[]
           when p_type in ('concept_note', 'concept_review') then array['concept_note']
           when p_type in ('feynman', 'derivation') then array['feynman']
           when p_type in ('quiz', 'problem_set') then array['quiz']
           when p_type = 'advanced_problems' then array['advanced_problems']
           when p_type = 'learning' then array['concept_note', 'feynman']
           else '{}'::text[]
         end
$$;

revoke all on function public.task_loop_steps(text, text, uuid, boolean) from public, anon;
grant execute on function public.task_loop_steps(text, text, uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. topic_loop_finished / topic_loop_steps
-- ---------------------------------------------------------------------------
create or replace function public.topic_loop_finished(
  p_user_id uuid,
  p_topic_id uuid,
  p_except_task uuid default null::uuid
) returns boolean
  language sql stable security definer
  set search_path to ''
as $$
  with done as (
    select distinct s.step
      from public.tasks t
      cross join lateral unnest(
             public.task_loop_steps(t.type::text, t.source::text, t.parent_task_id, t.is_extra)
           ) as s(step)
     where t.user_id = p_user_id and t.topic_id = p_topic_id and t.status = 'completed'
       and t.id is distinct from p_except_task
    union
    select s.step
      from public.topics tp
      cross join lateral unnest(tp.loop_preserved_steps) as s(step)
     where tp.user_id = p_user_id and tp.id = p_topic_id
  )
  select exists (select 1 from done where step = 'feynman')
     and exists (select 1 from done where step = 'quiz')
$$;

create or replace function public.topic_loop_steps()
  returns table(topic_id uuid, feynman_done boolean, quiz_done boolean)
  language sql stable
  set search_path to ''
as $$
  with done as (
    select t.topic_id, s.step
      from public.tasks t
      cross join lateral unnest(
             public.task_loop_steps(t.type::text, t.source::text, t.parent_task_id, t.is_extra)
           ) as s(step)
     where t.user_id = (select auth.uid()) and t.status = 'completed' and t.topic_id is not null
    union
    select tp.id, s.step
      from public.topics tp
      cross join lateral unnest(tp.loop_preserved_steps) as s(step)
     where tp.user_id = (select auth.uid())
  )
  select tp.id as topic_id,
         coalesce(bool_or(d.step = 'feynman'), false) as feynman_done,
         coalesce(bool_or(d.step = 'quiz'), false) as quiz_done
    from public.topics tp
    join done d on d.topic_id = tp.id
   where tp.user_id = (select auth.uid())
   group by tp.id
  having bool_or(d.step in ('feynman', 'quiz'))
$$;

-- ---------------------------------------------------------------------------
-- 3. apply_daily_checkin: §6 step_effects follows task_loop_steps for
--    homework and mixed-set parts. Everything else is unchanged.
--    Base: supabase/migrations/20261205000200_exams_topics_courses_loop.sql.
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
     previous_has_advanced_material, previous_loop_preserved_steps,
     previous_loop_skipped_steps, previous_review_suppressed_until)
  select p_user_id, p_daily_log_id, tp.id, tp.ease_factor, tp.interval_days,
         tp.repetitions, tp.next_review_on, tp.last_reviewed_at, tp.has_advanced_material,
         tp.loop_preserved_steps, tp.loop_skipped_steps, tp.review_suppressed_until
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

  -- §6 Task removals (R8 fix + 2.6 keepLoop/suppressUntil): split into sequential
  -- statements so the AFTER UPDATE/DELETE trigger tasks_sync_parent never collides
  -- with a parent row modified in the same SQL statement (SQLSTATE 27000), and
  -- completed steps of a partially completed group are never overwritten to skipped.
  if jsonb_array_length(coalesce(p_task_removals, '[]'::jsonb)) > 0 then
    -- 6.0 Record topic loop preservation / skip & review suppression before deleting tasks.
    with requested as (
      select distinct on (r.task_id)
             r.task_id,
             coalesce(r.keep_loop, true) as keep_loop,
             r.suppress_until
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb))
               as r(task_id uuid, reason text, keep_loop boolean, suppress_until date)
       where r.task_id is not null
    ),
    affected_tasks as (
      select distinct on (t.id)
             t.id, t.topic_id, t.type, t.status, t.is_extra, t.source, t.parent_task_id,
             req.keep_loop, req.suppress_until
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
    ),
    step_effects as (
      select a.topic_id,
             case
               when a.is_extra or not a.keep_loop then null
               -- H2: homework and a mixed set's part never stand in for a loop step
               -- (public.task_loop_steps), so removing one keeps or skips nothing.
               when a.source::text = 'homework' then null
               when a.type = 'problem_set' and a.parent_task_id is not null then null
               when a.type = 'concept_note' then 'concept_note'
               when a.type in ('feynman', 'derivation') then 'feynman'
               when a.type = 'learning' and not exists (select 1 from public.tasks c where c.parent_task_id = a.id) then 'feynman'
               when a.type in ('quiz', 'problem_set') then 'quiz'
               when a.type = 'advanced_problems' then 'advanced_problems'
               else null
             end as step_name,
             (a.status = 'completed') as was_completed,
             a.suppress_until
        from affected_tasks a
    ),
    topic_effects as (
      select se.topic_id,
             coalesce(array_agg(distinct se.step_name) filter (where se.step_name is not null and se.was_completed), '{}'::text[]) as add_preserved,
             coalesce(array_agg(distinct se.step_name) filter (where se.step_name is not null and not se.was_completed), '{}'::text[]) as add_skipped,
             max(se.suppress_until) as suppress_until
        from step_effects se
       group by se.topic_id
      having count(se.step_name) > 0 or max(se.suppress_until) is not null
    ),
    snapshotted_topics as (
      insert into public.daily_log_topic_updates
        (user_id, daily_log_id, topic_id, previous_ease_factor, previous_interval_days,
         previous_repetitions, previous_next_review_on, previous_last_reviewed_at,
         previous_has_advanced_material, previous_loop_preserved_steps,
         previous_loop_skipped_steps, previous_review_suppressed_until)
      select p_user_id, p_daily_log_id, tp.id, tp.ease_factor, tp.interval_days,
             tp.repetitions, tp.next_review_on, tp.last_reviewed_at, tp.has_advanced_material,
             tp.loop_preserved_steps, tp.loop_skipped_steps, tp.review_suppressed_until
        from topic_effects te
        join public.topics tp on tp.id = te.topic_id and tp.user_id = p_user_id
      on conflict (daily_log_id, topic_id) do nothing
      returning topic_id
    )
    update public.topics tp
       set loop_preserved_steps    = array(select distinct s from unnest(tp.loop_preserved_steps || te.add_preserved) as s order by s),
           loop_skipped_steps      = array(select distinct s from unnest(tp.loop_skipped_steps || te.add_skipped) as s order by s),
           review_suppressed_until = case
                                       when te.suppress_until is null then tp.review_suppressed_until
                                       when tp.review_suppressed_until is null then te.suppress_until
                                       else greatest(tp.review_suppressed_until, te.suppress_until)
                                     end
      from topic_effects te
     where tp.id = te.topic_id and tp.user_id = p_user_id;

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
       due_date, starts_on, source, rescheduled_from_task_id, origin_daily_log_id, is_extra,
       is_priority)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'ai_checkin_reschedule'::public.task_source),
           n.rescheduled_from_task_id, p_daily_log_id, coalesce(n.is_extra, false),
           coalesce(n.is_priority, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid,
             is_extra boolean, is_priority boolean)
     where n.parent_task_id is null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_created_ids from inserted;

  with inserted_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, starts_on, source, origin_daily_log_id, is_extra,
       is_priority)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.parent_task_id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'homework'::public.task_source), p_daily_log_id, coalesce(n.is_extra, false),
           coalesce(n.is_priority, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid,
             is_extra boolean, is_priority boolean)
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
-- 4. A new task for a skipped step takes the step off the skipped list.
-- ---------------------------------------------------------------------------
create or replace function public.tasks_unskip_loop_steps() returns trigger
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_steps text[];
begin
  if new.topic_id is null or new.status = 'skipped' then
    return new;
  end if;
  v_steps := public.task_loop_steps(new.type::text, new.source::text, new.parent_task_id, new.is_extra);
  if cardinality(v_steps) = 0 then
    return new;
  end if;
  update public.topics tp
     set loop_skipped_steps = array(
           select s from unnest(tp.loop_skipped_steps) as s where s <> all (v_steps) order by s
         )
   where tp.id = new.topic_id
     and tp.user_id = new.user_id
     and tp.loop_skipped_steps && v_steps;
  return new;
end;
$$;

revoke all on function public.tasks_unskip_loop_steps() from public, anon, authenticated;

drop trigger if exists tasks_unskip_loop_steps on public.tasks;
create trigger tasks_unskip_loop_steps
  after insert on public.tasks
  for each row execute function public.tasks_unskip_loop_steps();

-- ---------------------------------------------------------------------------
-- 5. reset_topic_loop_steps: take steps off a topic's kept (preserved) and
--    skipped lists, as one undoable batch (manage_topics resetLoop).
--    p_items: [{ "topic_id": uuid, "steps": ["quiz", ...] }]
-- ---------------------------------------------------------------------------
create or replace function public.reset_topic_loop_steps(
  p_items jsonb,
  p_label text,
  p_actor text default 'student'
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user   uuid := auth.uid();
  v_item   record;
  v_topic  public.topics%rowtype;
  v_steps  jsonb := '[]'::jsonb;
  v_reset  jsonb := '[]'::jsonb;
  v_batch  uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'p_items must be a non-empty array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 40 then
    raise exception 'at most 40 topics per reset' using errcode = '22023';
  end if;

  for v_item in
    select (x ->> 'topic_id')::uuid as topic_id,
           coalesce(array(select jsonb_array_elements_text(coalesce(x -> 'steps', '[]'::jsonb))), '{}'::text[]) as steps
      from jsonb_array_elements(p_items) as x
  loop
    if not (v_item.steps <@ array['concept_note', 'feynman', 'quiz', 'advanced_problems']) or cardinality(v_item.steps) = 0 then
      raise exception 'invalid loop steps for topic %', v_item.topic_id using errcode = '22023';
    end if;
    select * into v_topic
      from public.topics
     where id = v_item.topic_id and user_id = v_user
       for update;
    if not found then
      raise exception 'topic % not found', v_item.topic_id using errcode = 'P0002';
    end if;
    if not (v_topic.loop_preserved_steps && v_item.steps or v_topic.loop_skipped_steps && v_item.steps) then
      continue;
    end if;
    v_steps := v_steps || jsonb_build_array(jsonb_build_object(
      'op', 'topic_loop_reset',
      'topic_id', v_topic.id,
      'before', jsonb_build_object(
        'loop_preserved_steps', to_jsonb(v_topic.loop_preserved_steps),
        'loop_skipped_steps', to_jsonb(v_topic.loop_skipped_steps)
      )
    ));
    update public.topics
       set loop_preserved_steps = array(select s from unnest(loop_preserved_steps) as s where s <> all (v_item.steps) order by s),
           loop_skipped_steps   = array(select s from unnest(loop_skipped_steps) as s where s <> all (v_item.steps) order by s)
     where id = v_topic.id and user_id = v_user;
    v_reset := v_reset || jsonb_build_array(jsonb_build_object('topic_id', v_topic.id, 'steps', to_jsonb(v_item.steps)));
  end loop;

  if jsonb_array_length(v_steps) = 0 then
    return jsonb_build_object('batch_id', null, 'reset', '[]'::jsonb);
  end if;

  insert into public.undo_batches (user_id, actor, kind, label, before_state, after_summary)
  values (v_user, coalesce(p_actor, 'student'), 'manage_topics', left(coalesce(nullif(btrim(p_label), ''), 'Döngü adımlarını sıfırla'), 240),
          jsonb_build_object('steps', v_steps), jsonb_build_object('reset_loop', v_reset))
  returning id into v_batch;

  return jsonb_build_object('batch_id', v_batch, 'reset', v_reset);
end;
$$;

revoke all on function public.reset_topic_loop_steps(jsonb, text, text) from public, anon;
grant execute on function public.reset_topic_loop_steps(jsonb, text, text) to authenticated, service_role;

-- Undo: revert_undo_batch skips ops it does not know and then stamps
-- reverted_at; this trigger restores the topic_loop_reset steps at that moment.
create or replace function public.undo_batches_revert_loop_reset() returns trigger
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_step jsonb;
begin
  for v_step in
    select x from jsonb_array_elements(coalesce(new.before_state -> 'steps', '[]'::jsonb)) as x
     where x ->> 'op' = 'topic_loop_reset'
  loop
    update public.topics
       set loop_preserved_steps = coalesce(array(select jsonb_array_elements_text(v_step -> 'before' -> 'loop_preserved_steps')), '{}'::text[]),
           loop_skipped_steps   = coalesce(array(select jsonb_array_elements_text(v_step -> 'before' -> 'loop_skipped_steps')), '{}'::text[])
     where id = (v_step ->> 'topic_id')::uuid and user_id = new.user_id;
  end loop;
  return new;
end;
$$;

revoke all on function public.undo_batches_revert_loop_reset() from public, anon, authenticated;

drop trigger if exists undo_batches_revert_loop_reset on public.undo_batches;
create trigger undo_batches_revert_loop_reset
  after update of reverted_at on public.undo_batches
  for each row
  when (old.reverted_at is null and new.reverted_at is not null)
  execute function public.undo_batches_revert_loop_reset();

