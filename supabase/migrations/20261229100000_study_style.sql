-- Çalışma düzeni seçimi (Asil'in 14 Aralık listesinde 11).
--
-- Until now everyone studied the way the app's first student does: concept
-- page, Feynman page, ten-question quiz. From here on a student picks one of
-- three shapes, in the first run or in Ayarlar:
--
--   standard  çalış → 10 soru                         first review after 3 days
--   feynman   konsept sayfası → Feynman → 10 soru     first review after 6 days
--   simple    tek oturum: çalış, aklında kalanı yaz   first review after 2 days
--
-- The same rules live in supabase/functions/_shared/domain/study-style.ts for
-- everything that plans or judges outside the database; study-style.test.ts
-- and study_style.test.sql hold the two together.
--
-- Nobody's data changes here: every account that exists stays on `feynman`,
-- the loop it has today. Only accounts made from now on start on `standard`.

-- ---------------------------------------------------------------------------
-- 1. The student's choice, and what a finished topic was finished under
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column study_style text not null default 'feynman'
    constraint profiles_study_style_check check (study_style in ('standard', 'feynman', 'simple'));
-- The rows above are the accounts from before the choice; a new one starts here.
alter table public.profiles alter column study_style set default 'standard';

comment on column public.profiles.study_style is
  'How the student studies a topic: which steps, when it is finished, how reviews come. Written by set_study_style only, which keeps finished topics finished.';

alter table public.topics
  add column loop_style text
    constraint topics_loop_style_check check (loop_style in ('standard', 'feynman', 'simple')),
  add column loop_credited_at timestamptz,
  add column loop_credited_review_on date;

comment on column public.topics.loop_style is
  'Set when the student changes study style: the style this topic was already finished under. It keeps the topic finished and asks for nothing. Null for every other topic.';

comment on column public.topics.loop_credited_at is
  'When a change of study style, not the student''s work, made this topic count as finished. Changing back undoes it unless a review came since. Null for every other topic.';
comment on column public.topics.loop_credited_review_on is
  'The first review that change planned; null when it planned none.';

-- ---------------------------------------------------------------------------
-- 2. The rules, by style
-- ---------------------------------------------------------------------------
create function public.loop_finished_by(p_style text, p_steps text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_style
    when 'standard' then p_steps && array['concept_note', 'feynman'] and 'quiz' = any (p_steps)
    when 'feynman'  then 'feynman' = any (p_steps) and 'quiz' = any (p_steps)
    when 'simple'   then p_steps && array['concept_note', 'feynman', 'quiz']
    else false
  end
$$;

comment on function public.loop_finished_by(text, text[]) is
  'Is a topic with these steps done finished in this study style? Same groups as STUDY_STYLE[…].finishing in study-style.ts.';

create function public.first_review_of(p_style text, out days integer, out repetitions integer)
language sql
immutable
set search_path = ''
as $$
  select case p_style when 'standard' then 3 when 'simple' then 2 else 6 end,
         case p_style when 'feynman' then 2 else 1 end
$$;

comment on function public.first_review_of(text) is
  'Days from the end of a topic''s loop to its first review, and the SM-2 repetitions the loop is worth (firstReview in study-style.ts).';

create function public.review_task_copy(
  p_style text, p_topic_title text,
  out title text, out instructions text, out questions integer, out minutes integer
)
language sql
immutable
set search_path = ''
as $$
  select case p_style
           when 'simple' then left('Tekrar: ' || p_topic_title || ' — aklında kalanı yaz', 200)
           else left('Tekrar: ' || p_topic_title || ' — 5 soru', 200)
         end,
         case p_style
           when 'simple' then
             'Notlara bakmadan konudan aklında kalanı yaz, sonra notunla karşılaştır. '
               || 'Eksik kalanı "Takıldığın yerler"e yaz.'
           else
             'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. '
               || 'Takıldığın soruyu "Takıldığın yerler"e yaz.'
         end,
         case p_style when 'simple' then null else 5 end,
         case p_style when 'simple' then 10 else 15 end
$$;

comment on function public.review_task_copy(text, text) is
  'The review task as the review job writes it: the same words, count and minutes as reviewCopy() in study-loop.ts.';

revoke all on function public.loop_finished_by(text, text[]) from public, anon, authenticated;
revoke all on function public.first_review_of(text) from public, anon, authenticated;
revoke all on function public.review_task_copy(text, text) from public, anon, authenticated;
grant execute on function public.loop_finished_by(text, text[]) to service_role;
grant execute on function public.first_review_of(text) to service_role;
grant execute on function public.review_task_copy(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Is this topic finished?
--    Base: 20261205000200_exams_topics_courses_loop.sql.
-- ---------------------------------------------------------------------------
create or replace function public.topic_loop_finished(p_user_id uuid, p_topic_id uuid, p_except_task uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with done as (
    select coalesce(array_agg(distinct d.step), '{}'::text[]) as steps
      from (
        select s.step
          from public.tasks t
          cross join lateral unnest(
                 public.task_loop_steps(t.type::text, t.source::text, t.parent_task_id, t.is_extra)
               ) as s(step)
         where t.user_id = p_user_id and t.topic_id = p_topic_id and t.status = 'completed'
           and t.id is distinct from p_except_task
        union all
        select s.step
          from public.topics tp
          cross join lateral unnest(tp.loop_preserved_steps) as s(step)
         where tp.user_id = p_user_id and tp.id = p_topic_id
      ) d
  )
  -- By the student's own style, or by the one it was finished under before a change.
  select coalesce(
    (select public.loop_finished_by(p.study_style, done.steps) or public.loop_finished_by(tp.loop_style, done.steps)
       from public.topics tp
       join public.profiles p on p.id = tp.user_id
      where tp.id = p_topic_id and tp.user_id = p_user_id),
    false)
    from done
$$;

comment on function public.topic_loop_finished(uuid, uuid, uuid) is
  'True once the topic''s loop is done in the student''s study style, or was done in the style it was finished under; p_except_task leaves one task out.';

-- The check-in and the assistant read the steps themselves; in two of the
-- styles the study sitting is one that counts.
drop function public.topic_loop_steps();
create function public.topic_loop_steps()
returns table (topic_id uuid, feynman_done boolean, quiz_done boolean, concept_done boolean)
language sql
stable
set search_path = ''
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
         coalesce(bool_or(d.step = 'quiz'), false) as quiz_done,
         coalesce(bool_or(d.step = 'concept_note'), false) as concept_done
    from public.topics tp
    join done d on d.topic_id = tp.id
   where tp.user_id = (select auth.uid())
   group by tp.id
  having bool_or(d.step in ('feynman', 'quiz', 'concept_note'))
$$;

revoke all on function public.topic_loop_steps() from public, anon;
grant execute on function public.topic_loop_steps() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. When the schedule starts
--    Bases: 20261010000000_reviews_after_loop.sql, 20261205000200.
-- ---------------------------------------------------------------------------
drop function public.sm2_after_loop(numeric, integer);
create function public.sm2_after_loop(
  p_ease numeric, p_quality integer, p_style text default 'feynman',
  out ease_factor numeric, out interval_days integer, out repetitions integer
)
language sql
immutable
set search_path = ''
as $$
  select s.ease_factor,
         case when p_quality < 3 then 1 else f.days end,
         case when p_quality < 3 then 0 else f.repetitions end
    from public.sm2_next(p_ease, 0, 0, p_quality) s
    cross join lateral public.first_review_of(p_style) f
$$;

revoke all on function public.sm2_after_loop(numeric, integer, text) from public, anon, authenticated;
grant execute on function public.sm2_after_loop(numeric, integer, text) to service_role;

CREATE OR REPLACE FUNCTION public.apply_topic_review(p_user_id uuid, p_topic_id uuid, p_quality integer, p_on date, p_source text, p_confidence smallint DEFAULT NULL::smallint, p_correct integer DEFAULT NULL::integer, p_attempted integer DEFAULT NULL::integer, p_task_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_style           text;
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
    -- The loop ends here, so the schedule starts here, on the study style's
    -- first review day. A step that finishes after the quiz (a Feynman page, a
    -- study sitting) has no score of its own: the quiz's counts. An old homework
    -- score is not the quiz's: in one sitting there is no quiz at all, and a
    -- hard homework must not cut its first review to a day. The original loop
    -- reads any scored set of the topic, as it always has.
    select p.study_style into v_style from public.profiles p where p.id = p_user_id;
    if p_correct is null then
      select public.recall_quality(false, p_confidence, q.correct_count, q.completed_count)
        into v_scored
        from public.tasks q
       where q.user_id = p_user_id and q.topic_id = p_topic_id and q.status = 'completed'
         and q.type in ('quiz', 'problem_set') and q.correct_count is not null and q.completed_count > 0
         and (v_style = 'feynman'
              or 'quiz' = any (public.task_loop_steps(q.type::text, q.source::text, q.parent_task_id, q.is_extra)))
       order by q.completed_at desc nulls last
       limit 1;
      if v_scored is not null then
        v_quality := least(5, greatest(0, v_scored));
      end if;
    end if;

    select s.ease_factor, s.interval_days, s.repetitions
      into v_ease, v_interval, v_reps
      from public.sm2_after_loop(v_topic.ease_factor, v_quality, v_style) s;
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
$function$;

-- ---------------------------------------------------------------------------
-- 5. What the review job and the reminder say
--    Base: 20261229090000_modules_on_server.sql.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_due_review_tasks(p_user_id uuid, p_today date, p_max_topics integer, p_budget_minutes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_blocked  smallint[];
  v_used     integer := 0;
  v_topics   integer := 0;
  v_topic    record;
  v_style    text;
  v_minutes  integer;
begin
  select coalesce(blocked_weekdays, '{}'::smallint[]), study_style into v_blocked, v_style
    from public.profiles where id = p_user_id;
  -- What a review asks for, and how long it takes, is the student's study style.
  select c.minutes into v_minutes from public.review_task_copy(v_style, '') c;
  v_blocked := coalesce(v_blocked, '{}'::smallint[]);
  if extract(isodow from p_today)::smallint = any (v_blocked) or p_max_topics <= 0 then
    return jsonb_build_object('topics', 0, 'tasks', 0);
  end if;
  -- Aralıklı tekrar turned off: no review work. The schedule itself stays, so
  -- turning it on again goes on from where it was.
  if not public.module_open(p_user_id, 'spaced_review') then
    return jsonb_build_object('topics', 0, 'tasks', 0);
  end if;

  for v_topic in
    select tp.id, tp.title, tp.next_review_on
      from public.topics tp
      join public.courses c on c.id = tp.course_id and c.user_id = p_user_id
     where tp.user_id = p_user_id
       and c.archived_at is null
       and tp.in_study_cycle
       and not tp.not_covered
       and not tp.is_general
       and (tp.review_suppressed_until is null or tp.review_suppressed_until <= p_today)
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
    exit when p_budget_minutes is not null and v_topics > 0 and v_used + v_minutes > p_budget_minutes;

    update public.topics
       set review_task_on = next_review_on
     where id = v_topic.id and user_id = p_user_id and review_task_on is distinct from next_review_on;
    continue when not found;

    insert into public.tasks
      (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    select p_user_id, v_topic.id, 'spaced_review', c.title, c.instructions, c.questions, c.minutes, p_today, 'spaced_repetition'
      from public.review_task_copy(v_style, v_topic.title) c;

    v_used := v_used + v_minutes;
    v_topics := v_topics + 1;
  end loop;

  return jsonb_build_object('topics', v_topics, 'tasks', v_topics);
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_review_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select p.id, p.study_style, (now() at time zone p.timezone)::date as local_today
      from public.profiles p
     where p.review_push_hour is not null
       and extract(hour from (now() at time zone p.timezone))::smallint = p.review_push_hour
       and p.review_push_sent_on is distinct from (now() at time zone p.timezone)::date
       and public.module_open(p.id, 'spaced_review')
       and exists (select 1 from public.push_tokens t where t.user_id = p.id)
  loop
    begin
      select count(*), (array_agg(t.title order by t.ease_factor, t.next_review_on))[1:2]
        into v_count, v_titles
        from public.topics t
        join public.courses c on c.id = t.course_id and c.user_id = v_profile.id
       where t.user_id = v_profile.id
         -- The same topics create_due_review_tasks makes work for: a reminder
         -- about an archived course would point at a list with nothing on it.
         and c.archived_at is null
         and t.in_study_cycle
         and not t.not_covered
         and not t.is_general
         and (t.review_suppressed_until is null or t.review_suppressed_until <= v_profile.local_today)
         and t.next_review_on is not null
         and t.next_review_on <= v_profile.local_today
         and public.topic_loop_finished(v_profile.id, t.id);

      if v_count > 0 then
        if v_count = 1 then
          v_title := 'Tekrar zamanı';
          v_body := v_titles[1] || case v_profile.study_style
                      when 'simple' then ' — aklında kalanı yazacağın kısa bir tekrar seni bekliyor.'
                      else ' — 5 soruluk kısa bir tekrar seni bekliyor.'
                    end;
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
$function$;

-- ---------------------------------------------------------------------------
-- 6. Smaller readers
-- ---------------------------------------------------------------------------
-- Base: 20261215130000_rpc_array_limits.sql.
CREATE OR REPLACE FUNCTION public.group_learning_pair(p_child_ids uuid[], p_title text, p_due_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user   uuid := auth.uid();
  v_topic  uuid;
  v_count  integer;
  v_topics integer;
  v_parent uuid;
  v_style  text;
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

  select p.study_style into v_style from public.profiles p where p.id = v_user;

  insert into public.tasks
    (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
  values
    (v_user, v_topic, 'learning', left(p_title, 200),
     case v_style
       when 'feynman' then
         'Konsept sayfası ve Feynman anlatımı aynı oturum: önce sayfaya ekle, sonra kapat ve boş kâğıda anlat.'
       else
         'Aynı oturumda ikisi arka arkaya: önce konuyu çalış, sonra kapat ve kendi cümlelerinle yaz.'
     end,
     null, null, p_due_date, 'ai_weekly_plan')
  returning id into v_parent;

  update public.tasks
     set parent_task_id = v_parent
   where id = any(p_child_ids) and user_id = v_user;

  return v_parent;
end;
$function$;

-- Base: 20261205000200_exams_topics_courses_loop.sql.
CREATE OR REPLACE FUNCTION public.undo_batches_revert_loop_reset()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_step jsonb;
begin
  for v_step in
    select x from jsonb_array_elements(coalesce(new.before_state -> 'steps', '[]'::jsonb)) as x
     where x ->> 'op' = 'topic_loop_reset'
  loop
    update public.topics
       set loop_preserved_steps = coalesce(array(select jsonb_array_elements_text(v_step -> 'before' -> 'loop_preserved_steps')), '{}'::text[]),
           loop_skipped_steps   = coalesce(array(select jsonb_array_elements_text(v_step -> 'before' -> 'loop_skipped_steps')), '{}'::text[]),
           loop_style           = coalesce(v_step -> 'before' ->> 'loop_style', loop_style)
     where id = (v_step ->> 'topic_id')::uuid and user_id = new.user_id;
  end loop;
  -- A deleted or merged topic that comes back keeps how it was finished.
  update public.topics tp
     set loop_style = back.topic ->> 'loop_style',
         loop_credited_at = (back.topic ->> 'loop_credited_at')::timestamptz,
         loop_credited_review_on = (back.topic ->> 'loop_credited_review_on')::date
    from (
      select x -> 'topic' as topic
        from jsonb_array_elements(coalesce(new.before_state -> 'steps', '[]'::jsonb)) as x
       where x ->> 'op' = 'topic_delete'
      union all
      select s -> 'topic'
        from jsonb_array_elements(coalesce(new.before_state -> 'steps', '[]'::jsonb)) as x
        cross join lateral jsonb_array_elements(coalesce(x -> 'sources', '[]'::jsonb)) as s
       where x ->> 'op' = 'topic_merge'
    ) back
   where tp.id = (back.topic ->> 'id')::uuid
     and tp.user_id = new.user_id
     and coalesce(back.topic ->> 'loop_style', back.topic ->> 'loop_credited_at') is not null;
  return new;
end;
$function$;

-- Base: 20261214090000_loop_skipped_not_done.sql. The undo of a reset gives the
-- mark back with the steps, so the reset has to remember it.
CREATE OR REPLACE FUNCTION public.reset_topic_loop_steps(p_items jsonb, p_label text, p_actor text DEFAULT 'student'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'loop_skipped_steps', to_jsonb(v_topic.loop_skipped_steps),
        'loop_style', v_topic.loop_style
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
$function$;

-- ---------------------------------------------------------------------------
-- 7. How long the mark lives
--
-- topics.loop_style only ever KEEPS a topic finished. Once the student takes
-- back the work it was finished by — unticks it, deletes it, resets the step —
-- the topic is open again and goes on in today's style. A mark left behind
-- would finish it a second time with a single sitting.
-- ---------------------------------------------------------------------------
create function public.drop_stale_loop_style()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic uuid;
begin
  if tg_table_name = 'topics' then
    v_topic := old.id;
  else
    v_topic := old.topic_id;
  end if;
  update public.topics tp
     set loop_style = null
   where tp.id = v_topic
     and tp.user_id = old.user_id
     and tp.loop_style is not null
     and not public.loop_finished_by(tp.loop_style, (
           select coalesce(array_agg(distinct s.step), '{}'::text[])
             from (
               select unnest(public.task_loop_steps(t.type::text, t.source::text, t.parent_task_id, t.is_extra)) as step
                 from public.tasks t
                where t.user_id = tp.user_id and t.topic_id = tp.id and t.status = 'completed'
               union all
               select unnest(tp.loop_preserved_steps)
             ) s
         ));
  return null;
end;
$$;

revoke all on function public.drop_stale_loop_style() from public, anon, authenticated;

-- At commit, not in between: a removal that first deletes a finished task and
-- then writes its step down as kept leaves the topic finished.
create constraint trigger tasks_drop_stale_loop_style
  after update or delete on public.tasks
  deferrable initially deferred
  for each row when (old.status = 'completed')
  execute function public.drop_stale_loop_style();

create constraint trigger topics_drop_stale_loop_style
  after update of loop_preserved_steps on public.topics
  deferrable initially deferred
  for each row when (old.loop_preserved_steps is distinct from new.loop_preserved_steps)
  execute function public.drop_stale_loop_style();

-- The app writes these columns (set_study_style, an undo); the student's own
-- session never does, like the finished status of a task.
create function public.guard_topic_loop_style()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' and (new.loop_style is not null or new.loop_credited_at is not null
                             or new.loop_credited_review_on is not null)
     or tg_op = 'UPDATE' and (new.loop_style is distinct from old.loop_style
                              or new.loop_credited_at is distinct from old.loop_credited_at
                              or new.loop_credited_review_on is distinct from old.loop_credited_review_on) then
    raise exception 'how a topic was finished is written by set_study_style' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_topic_loop_style() from public, anon, authenticated;

create trigger topics_guard_loop_style
  before insert or update on public.topics
  for each row execute function public.guard_topic_loop_style();

-- ---------------------------------------------------------------------------
-- 8. Changing style
--
-- The rule the student is told: a finished topic stays finished, a half-done
-- one keeps what is done and goes on in the new style. So:
--
--   finished before, not in the new style  → keeps the old style's name
--                                            (topics.loop_style); its reviews go on
--   not finished before, finished now      → its reviews start, three topics a day
--   the rest                               → nothing to write
--
-- "Finished" means the student finished it. A topic that only a change of
-- style called finished carries the moment that happened (loop_credited_at):
-- if no review came of it since, changing on undoes it. So trying a style and
-- going back leaves every topic as it was — no mark, and the first review the
-- change planned is taken back. What was there before the change says nothing:
-- topics from before the loop have old reviews without being finished.
--
-- Topics that get no reviews (an archived course, outside the study cycle,
-- "işlenmedi") start none here and take no place in the three a day.
-- Open tasks are left alone; the next plan is made in the new style.
-- ---------------------------------------------------------------------------
create function public.set_study_style(p_style text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_old     text;
  v_today   date;
  v_topic   record;
  v_first   record;
  v_review  date;
  v_kept    integer := 0;
  v_started integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_style is null or p_style not in ('standard', 'feynman', 'simple') then
    raise exception 'unknown study style' using errcode = '22023';
  end if;

  select study_style into v_old from public.profiles where id = v_user for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;
  if v_old = p_style then
    return jsonb_build_object('style', p_style, 'changed', false, 'kept', 0, 'started', 0);
  end if;

  v_today := public.user_today(v_user);
  select * into v_first from public.first_review_of(p_style);

  for v_topic in
    select tp.id, tp.loop_style, tp.loop_credited_at, tp.next_review_on,
           c.archived_at is null as active,
           c.archived_at is null and tp.in_study_cycle and not tp.not_covered as reviewed,
           public.loop_finished_by(v_old, d.steps) or coalesce(public.loop_finished_by(tp.loop_style, d.steps), false) as before,
           public.loop_finished_by(p_style, d.steps) as after
      from public.topics tp
      join public.courses c on c.id = tp.course_id and c.user_id = v_user
      cross join lateral (
        select coalesce(array_agg(distinct s.step), '{}'::text[]) as steps
          from (
            select unnest(public.task_loop_steps(t.type::text, t.source::text, t.parent_task_id, t.is_extra)) as step
              from public.tasks t
             where t.user_id = v_user and t.topic_id = tp.id and t.status = 'completed'
            union all
            select unnest(tp.loop_preserved_steps)
          ) s
      ) d
     where tp.user_id = v_user
       and not tp.is_general
       and cardinality(d.steps) > 0
     order by tp.course_id, tp.week_number nulls last, tp."position", tp.id
       for update of tp
  loop
    if v_topic.before and not v_topic.after then
      if v_topic.loop_credited_at is not null
         and not exists (select 1 from public.topic_review_events e
                          where e.user_id = v_user and e.topic_id = v_topic.id
                            and e.created_at >= v_topic.loop_credited_at)
         and not exists (select 1 from public.tasks t
                          where t.user_id = v_user and t.topic_id = v_topic.id and t.type = 'spaced_review'
                            and t.source <> 'ai_checkin_reschedule' -- a drill, asked for by a struggle
                            and t.created_at >= v_topic.loop_credited_at)
      then
        -- Finished by an earlier change alone, and nothing came of it yet.
        update public.topics
           set next_review_on = null, interval_days = 0, repetitions = 0
         where id = v_topic.id and next_review_on = loop_credited_review_on;
        update public.topics set loop_credited_at = null, loop_credited_review_on = null where id = v_topic.id;
      else
        update public.topics
           set loop_style = coalesce(loop_style, v_old), loop_credited_at = null, loop_credited_review_on = null
         where id = v_topic.id;
        if v_topic.active then
          v_kept := v_kept + 1;
        end if;
      end if;
    elsif v_topic.after then
      if v_topic.loop_style is not null then
        update public.topics set loop_style = null where id = v_topic.id; -- finished by its own style again
      end if;
      if not v_topic.before then
        v_review := case when v_topic.next_review_on is null and v_topic.reviewed
                         then v_today + v_first.days + (v_started / 3) end;
        update public.topics
           set loop_credited_at = now(), loop_credited_review_on = v_review
         where id = v_topic.id;
        if v_review is not null then
          update public.topics
             set next_review_on = v_review, interval_days = v_first.days, repetitions = v_first.repetitions
           where id = v_topic.id;
          v_started := v_started + 1;
        end if;
      end if;
    end if;
  end loop;

  update public.profiles set study_style = p_style where id = v_user;

  return jsonb_build_object('style', p_style, 'changed', true, 'kept', v_kept, 'started', v_started);
end;
$$;

comment on function public.set_study_style(text) is
  'Changes how the student studies. Finished topics stay finished (kept), topics the new style counts as finished get their first review (started), open tasks are left alone.';

revoke all on function public.set_study_style(text) from public, anon;
grant execute on function public.set_study_style(text) to authenticated;
