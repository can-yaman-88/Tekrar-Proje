-- =============================================================================
-- Topics that are not study material.
--
-- A syllabus lists every week, and not every week teaches something: "Dersin
-- tanıtımı", the week the syllabus is read out, exam weeks, a holiday, project
-- presentations. Until now each of those became a topic like any other, and
-- once its week came round the planner gave it a concept page, a Feynman page,
-- a quiz and then a review schedule — work about nothing.
--
-- `in_study_cycle` is the student's say (or the syllabus reader's first guess)
-- on whether a topic belongs in that loop. Off means: no weekly-plan work, no
-- review tasks, no review push, no exam sprint, no exam-result review. The
-- topic itself stays — its week keeps the syllabus whole, a re-uploaded
-- syllabus will not bring it back as new, and switching it on again picks up
-- exactly where it was.
-- =============================================================================

alter table public.topics
  add column in_study_cycle boolean not null default true;

comment on column public.topics.in_study_cycle is
  'False for syllabus rows with nothing to study (course introduction, exam week, holiday). '
  'The planner, the review job, review pushes and exam sprints skip them.';

-- ----------------------------------------------------------------------------
-- 1. The switch, for one topic or several at once.
--
--    Taking topics out also clears the work the app made for them and nobody
--    has touched: the same "untouched" the weekly plan uses when it replaces
--    its own rows (pending, nothing solved, no note, no timed session), plus
--    anything else that shows a hand on it — an attachment, a check-in update,
--    a mistake, a priority mark. The student's own tasks and anything started
--    stay, and the count of those comes back so the app can say so.
-- ----------------------------------------------------------------------------
create or replace function public.set_topics_in_study_cycle(p_topic_ids uuid[], p_in_cycle boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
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

revoke execute on function public.set_topics_in_study_cycle(uuid[], boolean) from public, anon;
grant execute on function public.set_topics_in_study_cycle(uuid[], boolean) to authenticated;

comment on function public.set_topics_in_study_cycle(uuid[], boolean) is
  'Puts the caller''s topics in or out of the study loop; taking them out deletes untouched generated work.';

-- ----------------------------------------------------------------------------
-- 2. The review job skips them (unchanged otherwise).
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
  v_tasks    integer := 0;
  v_next_day date;
  v_topic    record;
begin
  select coalesce(blocked_weekdays, '{}'::smallint[]) into v_blocked from public.profiles where id = p_user_id;
  v_blocked := coalesce(v_blocked, '{}'::smallint[]);
  if extract(isodow from p_today)::smallint = any (v_blocked) or p_max_topics <= 0 then
    return jsonb_build_object('topics', 0, 'tasks', 0);
  end if;

  for v_topic in
    select tp.id, tp.title, tp.next_review_on,
           exists (
             select 1 from public.tasks q
              where q.user_id = p_user_id and q.topic_id = tp.id and q.status = 'completed' and q.type = 'quiz'
           ) as quiz_done,
           exists (
             select 1 from public.tasks f
              where f.user_id = p_user_id and f.topic_id = tp.id and f.status = 'completed'
                and f.type in ('feynman', 'spaced_review', 'derivation')
           ) as feynman_done
      from public.topics tp
     where tp.user_id = p_user_id
       and tp.in_study_cycle
       and tp.next_review_on is not null
       and tp.next_review_on <= p_today
       and tp.review_task_on is distinct from tp.next_review_on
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
    exit when p_budget_minutes is not null and v_topics > 0 and v_used + 20 > p_budget_minutes;

    update public.topics
       set review_task_on = next_review_on
     where id = v_topic.id and user_id = p_user_id and review_task_on is distinct from next_review_on;
    continue when not found;

    if v_topic.quiz_done and v_topic.feynman_done then
      insert into public.tasks
        (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
      values
        (p_user_id, v_topic.id, 'feynman',
         left('Tekrar: ' || v_topic.title || ' — Feynman sayfası', 200),
         'Boş kâğıda, konuyu ilk kez duyan birine anlatır gibi yaz; tıkandığın yeri işaretle.',
         null, 20, p_today, 'spaced_repetition');

      v_next_day := p_today + 1;
      while extract(isodow from v_next_day)::smallint = any (v_blocked) and v_next_day < p_today + 7 loop
        v_next_day := v_next_day + 1;
      end loop;

      insert into public.tasks
        (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
      values
        (p_user_id, v_topic.id, 'quiz',
         left('Tekrar: ' || v_topic.title || ' — sıradaki sınav', 200),
         'Otomasyondan gelen yeni sınavı çöz; yanlışlarını Feynman sayfandaki boşluklarla eşleştir.',
         10, 20, v_next_day, 'spaced_repetition');
      v_tasks := v_tasks + 2;
    elsif v_topic.feynman_done then
      insert into public.tasks
        (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
      values
        (p_user_id, v_topic.id, 'quiz',
         left(v_topic.title || ' — 10 soruluk sınavı çöz', 200),
         'Otomasyonla ürettiğin 10 soruluk sınavı çöz; her yanlışta eksik kavramı not al.',
         10, 25, p_today, 'spaced_repetition');
      v_tasks := v_tasks + 1;
    else
      insert into public.tasks
        (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
      values
        (p_user_id, v_topic.id, 'feynman',
         left('Tekrar: ' || v_topic.title || ' — Feynman sayfası', 200),
         'Boş kâğıda, konuyu ilk kez duyan birine anlatır gibi yaz; tıkandığın yeri işaretle.',
         null, 20, p_today, 'spaced_repetition');
      v_tasks := v_tasks + 1;
    end if;

    v_used := v_used + 20;
    v_topics := v_topics + 1;
  end loop;

  return jsonb_build_object('topics', v_topics, 'tasks', v_tasks);
end;
$$;

revoke execute on function public.create_due_review_tasks(uuid, date, integer, integer) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. The review push leaves them out of its count (unchanged otherwise).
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
         and t.next_review_on <= v_profile.local_today;

      if v_count > 0 then
        if v_count = 1 then
          v_title := 'Tekrar zamanı';
          v_body := v_titles[1] || ' — kısa bir Feynman sayfası ve sınav seni bekliyor.';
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
-- 4. An exam result moves the schedule of the topics it covered — the ones in
--    the loop. "Dersin tanıtımı" was on the midterm's weeks, not on the paper.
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
-- 5. Syllabus ingestion takes the reader's guess per topic, and says which of
--    the topics it actually added start outside the loop.
-- ----------------------------------------------------------------------------
create or replace function public.apply_syllabus_ingestion(
  p_user_id   uuid,
  p_upload_id uuid,
  p_llm_model text,
  p_payload   jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status         public.processing_status;
  v_course_id      uuid;
  v_course         jsonb := p_payload -> 'course';
  v_topics_added   integer := 0;
  v_out_of_cycle   text[] := '{}';
  v_exams_added    integer := 0;
  v_links_added    integer := 0;
begin
  select status into v_status
    from public.syllabus_uploads
   where id = p_upload_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'syllabus_upload % not found', p_upload_id using errcode = 'P0002';
  end if;
  if v_status <> 'processing' then
    raise exception 'syllabus_upload % is %, expected processing', p_upload_id, v_status
      using errcode = '55000';
  end if;

  -- 1. Course: reuse the user's existing course with the same name.
  select id into v_course_id
    from public.courses
   where user_id = p_user_id and lower(name) = lower(v_course ->> 'name');

  if v_course_id is null then
    insert into public.courses (user_id, name, code, color_hex, term_start_date)
    values (p_user_id, v_course ->> 'name', v_course ->> 'code', v_course ->> 'color_hex',
            (v_course ->> 'term_start_date')::date)
    returning id into v_course_id;
  else
    update public.courses
       set code            = coalesce(v_course ->> 'code', code),
           color_hex       = coalesce(v_course ->> 'color_hex', color_hex),
           term_start_date = coalesce((v_course ->> 'term_start_date')::date, term_start_date)
     where id = v_course_id;
  end if;

  -- 2. Topics: add only titles this course does not already have. A topic
  --    already there keeps whatever the student decided about it.
  with incoming as (
    select t.title, t.week_number, t.position, coalesce(t.in_study_cycle, true) as in_study_cycle
      from jsonb_to_recordset(coalesce(p_payload -> 'topics', '[]'::jsonb))
        as t(title text, week_number smallint, position smallint, in_study_cycle boolean)
  ), inserted as (
    insert into public.topics (user_id, course_id, title, week_number, position, in_study_cycle)
    select p_user_id, v_course_id, i.title, i.week_number, i.position, i.in_study_cycle
      from incoming i
     where not exists (
       select 1 from public.topics existing
        where existing.course_id = v_course_id and lower(existing.title) = lower(i.title)
     )
    on conflict (course_id, week_number, position) do nothing
    returning title, in_study_cycle
  )
  select count(*), coalesce(array_agg(title) filter (where not in_study_cycle), '{}')
    into v_topics_added, v_out_of_cycle
    from inserted;

  -- 3. Exams: keyed by (title, date) so re-ingesting is a no-op.
  with incoming as (
    select e.kind, e.title, e.exam_date, e.start_time, e.weight_percent
      from jsonb_to_recordset(coalesce(p_payload -> 'exams', '[]'::jsonb))
        as e(kind public.exam_kind, title text, exam_date date, start_time time, weight_percent numeric)
  ), inserted as (
    insert into public.exams (user_id, course_id, kind, title, exam_date, start_time, weight_percent)
    select p_user_id, v_course_id, i.kind, i.title, i.exam_date, i.start_time, i.weight_percent
      from incoming i
     where not exists (
       select 1 from public.exams existing
        where existing.course_id = v_course_id
          and lower(existing.title) = lower(i.title)
          and existing.exam_date = i.exam_date
     )
    returning 1
  )
  select count(*) into v_exams_added from inserted;

  -- 4. Link each exam to the topics of the weeks it covers.
  with incoming as (
    select e.title, e.exam_date, e.topic_weeks
      from jsonb_to_recordset(coalesce(p_payload -> 'exams', '[]'::jsonb))
        as e(title text, exam_date date, topic_weeks jsonb)
  ), pairs as (
    select ex.id as exam_id, tp.id as topic_id
      from incoming i
      join public.exams ex
        on ex.course_id = v_course_id and lower(ex.title) = lower(i.title) and ex.exam_date = i.exam_date
      join lateral jsonb_array_elements_text(coalesce(i.topic_weeks, '[]'::jsonb)) as w(week) on true
      join public.topics tp
        on tp.course_id = v_course_id and tp.week_number = w.week::smallint
  ), linked as (
    insert into public.exam_topics (exam_id, topic_id, user_id)
    select distinct p.exam_id, p.topic_id, p_user_id from pairs p
    on conflict (exam_id, topic_id) do nothing
    returning 1
  )
  select count(*) into v_links_added from linked;

  -- 5. Close the upload.
  update public.syllabus_uploads
     set status        = 'succeeded',
         course_id     = v_course_id,
         llm_model     = p_llm_model,
         error_message = null,
         processed_at  = now()
   where id = p_upload_id;

  return jsonb_build_object(
    'course_id', v_course_id,
    'topics_added', v_topics_added,
    'out_of_cycle_titles', to_jsonb(v_out_of_cycle),
    'exams_added', v_exams_added,
    'exam_topic_links_added', v_links_added
  );
end;
$$;
