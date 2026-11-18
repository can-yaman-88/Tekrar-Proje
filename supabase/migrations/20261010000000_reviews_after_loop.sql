-- =============================================================================
-- Reviews come after the loop, and there is one kind of them.
--
-- A topic's life has two phases (see _shared/domain/study-loop.ts):
--
--   1. the loop: concept page → Feynman page → 10-question quiz (→ the harder
--      set). This is learning, not reviewing: finishing one of its tasks no
--      longer moves the review schedule.
--   2. reviews: the schedule starts the moment the loop is finished — the last
--      of its finishing steps done — and from then on it asks for one task
--      only, five questions on the topic.
--
-- Until now every ticked task was a review. A topic whose concept page and
-- Feynman page were done on Monday was "due" on Tuesday; the review job then
-- handed back whatever the loop was missing as review work, and a finished
-- topic got a Feynman page and a quiz every time it came round.
--
-- The loop is finished when a Feynman page and a quiz are done, read with the
-- same type lists as stepsDoneBy():
--   feynman ← feynman, derivation, learning
--   quiz    ← quiz, problem_set
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. The two questions everything below asks.
-- ----------------------------------------------------------------------------
create or replace function public.topic_loop_finished(
  p_user_id     uuid,
  p_topic_id    uuid,
  p_except_task uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.tasks f
            where f.user_id = p_user_id and f.topic_id = p_topic_id and f.status = 'completed'
              and f.type in ('feynman', 'derivation', 'learning')
              and f.id is distinct from p_except_task
         )
     and exists (
           select 1 from public.tasks q
            where q.user_id = p_user_id and q.topic_id = p_topic_id and q.status = 'completed'
              and q.type in ('quiz', 'problem_set')
              and q.id is distinct from p_except_task
         )
$$;

comment on function public.topic_loop_finished(uuid, uuid, uuid) is
  'True once the topic has a finished Feynman page and quiz (older kinds included); p_except_task leaves one task out.';

revoke execute on function public.topic_loop_finished(uuid, uuid, uuid) from public, anon, authenticated;

-- Which finishing steps each of the caller's topics has done: the check-in
-- reads it, so a report can tell a loop step from a review as a tap does.
create or replace function public.topic_loop_steps()
returns table (topic_id uuid, feynman_done boolean, quiz_done boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  select t.topic_id,
         bool_or(t.type in ('feynman', 'derivation', 'learning')),
         bool_or(t.type in ('quiz', 'problem_set'))
    from public.tasks t
   where t.user_id = (select auth.uid()) and t.status = 'completed'
   group by t.topic_id
$$;

revoke execute on function public.topic_loop_steps() from public, anon;
grant execute on function public.topic_loop_steps() to authenticated;

-- The schedule a finished loop starts with. The loop holds two recalls — the
-- Feynman page and the quiz — so a loop that went well starts where SM-2's
-- second repetition does, six days out; one that went badly is back the next
-- day, as any failure is. Mirrors startAfterLoop() in spaced-repetition.ts.
create or replace function public.sm2_after_loop(
  p_ease    numeric,
  p_quality integer,
  out ease_factor   numeric,
  out interval_days integer,
  out repetitions   integer
)
language sql
immutable
set search_path = ''
as $$
  select s.ease_factor,
         case when p_quality < 3 then 1 else 6 end,
         case when p_quality < 3 then 0 else 2 end
    from public.sm2_next(p_ease, 0, 0, p_quality) s
$$;

revoke execute on function public.sm2_after_loop(numeric, integer) from public, anon;

-- ----------------------------------------------------------------------------
-- 2. The review engine knows the two phases.
--
--    set_task_status writes the task's new status before it calls this, so
--    "before" leaves the task itself out. Three cases:
--      · still in the loop → nothing moves, nothing is written;
--      · this finishes the loop → the schedule starts here (logged, so taking
--        the tick back restores the topic exactly);
--      · the loop was already finished → a review, by the old rules.
-- ----------------------------------------------------------------------------
create or replace function public.apply_topic_review(
  p_user_id    uuid,
  p_topic_id   uuid,
  p_quality    integer,
  p_on         date,
  p_source     text,
  p_confidence smallint default null,
  p_correct    integer default null,
  p_attempted  integer default null,
  p_task_id    uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic    record;
  v_today    date := public.user_today(p_user_id);
  v_last     date;
  v_quality  integer := least(5, greatest(0, p_quality));
  v_scored   integer;
  v_early    boolean;
  v_ease     numeric;
  v_interval integer;
  v_reps     integer;
  v_next     date;
  v_event    uuid;
  v_finished_before boolean;
  v_finished_after  boolean;
begin
  select id, ease_factor, interval_days, repetitions, next_review_on, last_reviewed_at
    into v_topic
    from public.topics
   where id = p_topic_id and user_id = p_user_id
     for update;
  if not found then
    return null;
  end if;

  v_finished_after := public.topic_loop_finished(p_user_id, p_topic_id);
  v_finished_before := case
                         when p_task_id is null then v_finished_after
                         else public.topic_loop_finished(p_user_id, p_topic_id, p_task_id)
                       end;

  -- Still in the loop: its steps are learning, not reviews.
  if not v_finished_after then
    return jsonb_build_object('counted', false, 'phase', 'loop', 'next_review_on', v_topic.next_review_on);
  end if;

  if not v_finished_before then
    -- The loop ends here, so the schedule starts here. A Feynman page that
    -- finishes after the quiz has no score of its own: the quiz's counts.
    if p_correct is null then
      select public.recall_quality(false, p_confidence, q.correct_count, q.completed_count)
        into v_scored
        from public.tasks q
       where q.user_id = p_user_id and q.topic_id = p_topic_id and q.status = 'completed'
         and q.type in ('quiz', 'problem_set') and q.correct_count is not null and q.completed_count > 0
       order by q.completed_at desc nulls last
       limit 1;
      if v_scored is not null then
        v_quality := least(5, greatest(0, v_scored));
      end if;
    end if;

    select s.ease_factor, s.interval_days, s.repetitions
      into v_ease, v_interval, v_reps
      from public.sm2_after_loop(v_topic.ease_factor, v_quality) s;
    v_early := false;
    v_next := p_on + v_interval;
  else
    select max(e.reviewed_on) into v_last
      from public.topic_review_events e
     where e.topic_id = p_topic_id and e.user_id = p_user_id;
    v_last := coalesce(v_last, v_topic.last_reviewed_at::date);

    if v_last is not null and (v_last > p_on or (v_last = p_on and v_quality >= 3)) then
      return jsonb_build_object('counted', false, 'next_review_on', v_topic.next_review_on);
    end if;

    v_early := v_quality >= 3 and v_topic.next_review_on is not null and p_on < v_topic.next_review_on;

    if v_early then
      v_ease := v_topic.ease_factor;
      v_interval := v_topic.interval_days;
      v_reps := v_topic.repetitions;
      v_next := greatest(p_on + greatest(1, v_topic.interval_days), v_topic.next_review_on);
    else
      select s.ease_factor, s.interval_days, s.repetitions
        into v_ease, v_interval, v_reps
        from public.sm2_next(v_topic.ease_factor, v_topic.interval_days, v_topic.repetitions, v_quality) s;
      v_next := p_on + v_interval;
    end if;
  end if;
  v_next := least(v_today + 365, greatest(v_next, v_today));

  update public.topics
     set ease_factor      = v_ease,
         interval_days    = v_interval,
         repetitions      = v_reps,
         next_review_on   = v_next,
         last_reviewed_at = now()
   where id = p_topic_id and user_id = p_user_id;

  insert into public.topic_review_events
    (user_id, topic_id, reviewed_on, source, quality, confidence, correct_count, attempted_count,
     was_early, ease_before, ease_after, interval_before, interval_after,
     repetitions_before, repetitions_after, next_review_before, next_review_on,
     last_reviewed_before, task_id)
  values
    (p_user_id, p_topic_id, p_on, p_source, v_quality, p_confidence,
     least(32767, greatest(0, p_correct))::smallint, least(32767, greatest(0, p_attempted))::smallint,
     v_early, v_topic.ease_factor, v_ease, v_topic.interval_days, v_interval,
     v_topic.repetitions, v_reps, v_topic.next_review_on, v_next,
     v_topic.last_reviewed_at, p_task_id)
  returning id into v_event;

  return jsonb_build_object(
    'counted', true,
    'event_id', v_event,
    'started', not v_finished_before,
    'early', v_early,
    'interval_days', v_interval,
    'next_review_on', v_next
  );
end;
$$;

revoke execute on function public.apply_topic_review(uuid, uuid, integer, date, text, smallint, integer, integer, uuid)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. The review job: only finished loops, and only the one kind of task.
-- ----------------------------------------------------------------------------
create or replace function public.create_due_review_tasks(
  p_user_id        uuid,
  p_today          date,
  p_max_topics     integer,
  p_budget_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_blocked  smallint[];
  v_used     integer := 0;
  v_topics   integer := 0;
  v_topic    record;
begin
  select coalesce(blocked_weekdays, '{}'::smallint[]) into v_blocked from public.profiles where id = p_user_id;
  v_blocked := coalesce(v_blocked, '{}'::smallint[]);
  if extract(isodow from p_today)::smallint = any (v_blocked) or p_max_topics <= 0 then
    return jsonb_build_object('topics', 0, 'tasks', 0);
  end if;

  for v_topic in
    select tp.id, tp.title, tp.next_review_on
      from public.topics tp
     where tp.user_id = p_user_id
       and tp.in_study_cycle
       and tp.next_review_on is not null
       and tp.next_review_on <= p_today
       and tp.review_task_on is distinct from tp.next_review_on
       -- Reviews never stand in for the loop's own steps.
       and public.topic_loop_finished(p_user_id, tp.id)
       and not exists (
         select 1 from public.tasks o
          where o.user_id = p_user_id
            and o.topic_id = tp.id
            and o.status in ('pending', 'in_progress')
            and o.due_date <= p_today + 7
       )
     order by tp.next_review_on, tp.ease_factor, tp.id
     limit 20
  loop
    exit when v_topics >= p_max_topics;
    -- The first review always fits: a due review must never starve.
    exit when p_budget_minutes is not null and v_topics > 0 and v_used + 15 > p_budget_minutes;

    update public.topics
       set review_task_on = next_review_on
     where id = v_topic.id and user_id = p_user_id and review_task_on is distinct from next_review_on;
    continue when not found;

    -- Same wording as reviewCopy() in study-loop.ts.
    insert into public.tasks
      (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    values
      (p_user_id, v_topic.id, 'spaced_review',
       left('Tekrar: ' || v_topic.title || ' — 5 soru', 200),
       'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. '
         || 'Takıldığın soruyu "Takıldığın yerler"e yaz.',
       5, 15, p_today, 'spaced_repetition');

    v_used := v_used + 15;
    v_topics := v_topics + 1;
  end loop;

  return jsonb_build_object('topics', v_topics, 'tasks', v_topics);
end;
$$;

revoke execute on function public.create_due_review_tasks(uuid, date, integer, integer) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. The review push counts the topics the job would make work for, and says
--    what is waiting: five questions (unchanged otherwise).
-- ----------------------------------------------------------------------------
create or replace function public.send_review_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_access  text;
  v_profile record;
  v_count   integer;
  v_titles  text[];
  v_title   text;
  v_body    text;
  v_msgs    jsonb;
  v_sent    integer := 0;
begin
  delete from public.rate_limit_hits where created_at < now() - interval '2 days';
  delete from public.app_error_reports where created_at < now() - interval '90 days';

  begin
    select decrypted_secret into v_access from vault.decrypted_secrets where name = 'expo_access_token';
  exception when others then
    v_access := null;
  end;

  for v_profile in
    select p.id, (now() at time zone p.timezone)::date as local_today
      from public.profiles p
     where p.review_push_hour is not null
       and extract(hour from (now() at time zone p.timezone))::smallint = p.review_push_hour
       and p.review_push_sent_on is distinct from (now() at time zone p.timezone)::date
       and exists (select 1 from public.push_tokens t where t.user_id = p.id)
  loop
    begin
      select count(*), (array_agg(t.title order by t.ease_factor, t.next_review_on))[1:2]
        into v_count, v_titles
        from public.topics t
       where t.user_id = v_profile.id
         and t.in_study_cycle
         and t.next_review_on is not null
         and t.next_review_on <= v_profile.local_today
         and public.topic_loop_finished(v_profile.id, t.id);

      if v_count > 0 then
        if v_count = 1 then
          v_title := 'Tekrar zamanı';
          v_body := v_titles[1] || ' — 5 soruluk kısa bir tekrar seni bekliyor.';
        else
          v_title := 'Tekrar zamanı: ' || v_count || ' konu';
          v_body := v_titles[1] || ', ' || v_titles[2]
                    || case when v_count > 2 then ' ve ' || (v_count - 2) || ' konu daha' else '' end
                    || '. Görevler listende.';
        end if;

        select jsonb_agg(jsonb_build_object(
                 'to', pt.token,
                 'title', v_title,
                 'body', v_body,
                 'sound', 'default',
                 'channelId', 'reminders',
                 'data', jsonb_build_object('route', '/notebook')))
          into v_msgs
          from public.push_tokens pt
         where pt.user_id = v_profile.id;

        perform net.http_post(
          url     := 'https://exp.host/--/api/v2/push/send',
          body    := v_msgs,
          headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json')
                     || case when v_access is null then '{}'::jsonb
                             else jsonb_build_object('Authorization', 'Bearer ' || v_access) end,
          timeout_milliseconds := 10000
        );
        v_sent := v_sent + 1;
      end if;

      update public.profiles set review_push_sent_on = v_profile.local_today where id = v_profile.id;
    exception when others then
      -- One student's failure must not cost everyone else their reminder.
      raise warning 'review reminder for % failed: %', v_profile.id, sqlerrm;
    end;
  end loop;

  return v_sent;
end;
$$;

revoke execute on function public.send_review_reminders() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. An exam result moves the schedule of the covered topics whose loop is
--    finished; a topic still in its loop has no schedule yet to move.
-- ----------------------------------------------------------------------------
create or replace function public.apply_exam_retro(
  p_exam_id           uuid,
  p_outcome           smallint,
  p_note              text,
  p_flagged_topic_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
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

revoke execute on function public.apply_exam_retro(uuid, smallint, text, uuid[]) from public, anon;
grant execute on function public.apply_exam_retro(uuid, smallint, text, uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Topics still in their loop carry schedules the old rule gave them — every
--    ticked step was a review. Under the new one they have none yet: the
--    schedule starts when the loop ends. Ease stays: a step that went badly
--    is still a signal. The history of what was ticked stays too.
-- ----------------------------------------------------------------------------
update public.topics tp
   set next_review_on = null,
       interval_days  = 0,
       repetitions    = 0,
       review_task_on = null
 where tp.next_review_on is not null
   and not public.topic_loop_finished(tp.user_id, tp.id);
