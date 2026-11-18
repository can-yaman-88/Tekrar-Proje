-- =============================================================================
-- One kind of review, and only after the loop.
--
-- A topic's life has two phases (see _shared/domain/study-loop.ts):
--
--   1. the loop: concept page → Feynman page → 10-question quiz;
--   2. reviews: once the loop is finished, one task of five questions on the
--      day the schedule says.
--
-- The review job used to give a topic whatever its loop was missing — a
-- Feynman page, a quiz, or both as a "short cycle" — as soon as a date came
-- due, even halfway through the loop. So the loop's own work came back
-- labelled as review, and a finished topic got two tasks every time.
--
-- Now a review is made only for a topic whose loop is finished: a Feynman
-- page and a quiz done, read with the same type lists as stepsDoneBy():
--   feynman ← feynman, derivation, learning
--   quiz    ← quiz, problem_set
-- and it is always the same single spaced_review task.
-- =============================================================================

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
       -- The loop is finished: reviews never stand in for its own steps.
       and exists (
         select 1 from public.tasks f
          where f.user_id = p_user_id and f.topic_id = tp.id and f.status = 'completed'
            and f.type in ('feynman', 'derivation', 'learning')
       )
       and exists (
         select 1 from public.tasks q
          where q.user_id = p_user_id and q.topic_id = tp.id and q.status = 'completed'
            and q.type in ('quiz', 'problem_set')
       )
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
-- The review push counts the same topics the job would make work for, and
-- says what is waiting: five questions (unchanged otherwise).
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
         and exists (
           select 1 from public.tasks f
            where f.user_id = v_profile.id and f.topic_id = t.id and f.status = 'completed'
              and f.type in ('feynman', 'derivation', 'learning')
         )
         and exists (
           select 1 from public.tasks q
            where q.user_id = v_profile.id and q.topic_id = t.id and q.status = 'completed'
              and q.type in ('quiz', 'problem_set')
         );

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
