-- Modül kapatma, sunucuda da (Asil'in 14 Aralık listesinde 10).
--
-- Until now a hidden part only left the menu and its pages; the server went on
-- making work for it. From here on every server-side reader asks one question,
-- module_open(user, module), and a part that is off gets no work:
--
--   spaced_review  no review task (create_due_review_tasks, and through it
--                  ensure_review_tasks) and no review reminder
--   notebook       a check-in and a session note write nothing into the book
--   notes          the search leaves notes out
--
-- The planners and the outside AI's tools ask the same question in
-- supabase/functions/_shared/domain/modules.ts.
--
-- `spaced_review` is a new part, on for everyone. It is not folded into
-- `notebook` on purpose: a student who had hidden the Defter page while hiding
-- was display only must not lose their reviews without a word.
-- Nobody's list changes here, and nothing is deleted when a part is off.

-- ---------------------------------------------------------------------------
-- 1. The new part
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_hidden_modules_check;

alter table public.profiles
  add constraint profiles_hidden_modules_check check (
    hidden_modules <@ array[
      'outside_assistant', 'notes', 'note_graph', 'cards', 'note_automation', 'mas', 'radar', 'gmail_radar',
      'exam_analysis', 'study_time', 'notebook', 'review_radar', 'focus_timer', 'spaced_review'
    ]::text[]
  );

comment on column public.profiles.hidden_modules is
  'Parts of the app the student turned off: hidden from the web, and no work is made for them on the server (module_open). A new account starts with the advanced ones off.';

-- ---------------------------------------------------------------------------
-- 2. The one check
-- ---------------------------------------------------------------------------
create or replace function public.module_open(p_user_id uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select not (p_module = any (p.hidden_modules)) from public.profiles p where p.id = p_user_id),
    true
  )
$$;

comment on function public.module_open(uuid, text) is
  'Is this part of the app on for this student? The one check every server-side job asks before it makes work for a part.';

-- Not the student's to call: it answers for any account. The site reads the
-- student's own list from their profile.
revoke all on function public.module_open(uuid, text) from public, anon, authenticated;
grant execute on function public.module_open(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. The review job
--    Base: 20261205000200_exams_topics_courses_loop.sql.
-- ---------------------------------------------------------------------------
create or replace function public.create_due_review_tasks(p_user_id uuid, p_today date, p_max_topics integer, p_budget_minutes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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

-- ---------------------------------------------------------------------------
-- 4. The review reminder
--    Base: 20261010000000_reviews_after_loop.sql.
-- ---------------------------------------------------------------------------
create or replace function public.send_review_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
       and public.module_open(p.id, 'spaced_review')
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

-- ---------------------------------------------------------------------------
-- 5. The mistake book: a report and a session note
-- ---------------------------------------------------------------------------
create or replace function public.apply_checkin_mistakes(p_user_id uuid, p_daily_log_id uuid, p_mistakes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $$
declare
  v_added integer := 0;
begin
  -- Defter turned off: a report is still read, nothing goes into the book.
  if not public.module_open(p_user_id, 'notebook') then
    return 0;
  end if;

  with candidate as (
    select distinct on (m.topic_id, lower(btrim(m.body)))
           m.topic_id,
           btrim(m.body) as body,
           nullif(btrim(coalesce(m.concept, '')), '') as concept,
           coalesce(m.resolved, false) as resolved,
           m.task_id
      from jsonb_to_recordset(coalesce(p_mistakes, '[]'::jsonb))
             as m(topic_id uuid, body text, concept text, resolved boolean, task_id uuid)
     where btrim(coalesce(m.body, '')) <> ''
  ),
  added as (
    insert into public.topic_mistakes
      (user_id, topic_id, body, concept, source_daily_log_id, task_id, resolved_at)
    select p_user_id, c.topic_id, left(c.body, 300), left(c.concept, 120), p_daily_log_id, c.task_id,
           case when c.resolved then now() end
      from candidate c
      join public.topics t on t.id = c.topic_id and t.user_id = p_user_id
     where not exists (
       select 1 from public.topic_mistakes existing
        where existing.user_id = p_user_id
          and existing.topic_id = c.topic_id
          and existing.resolved_at is null
          and lower(existing.body) = lower(left(c.body, 300))
     )
    returning 1
  )
  select count(*) into v_added from added;

  return v_added;
end;
$$;

create or replace function public.record_session_debrief(p_id uuid, p_task_id uuid, p_on date, p_reason text, p_actual_minutes integer, p_estimate_minutes integer DEFAULT NULL::integer, p_cause text DEFAULT NULL::text, p_body text DEFAULT NULL::text, p_question text DEFAULT NULL::text, p_to_book boolean DEFAULT false, p_mistake_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_user      uuid := auth.uid();
  v_existing  record;
  v_task      record;
  v_today     date;
  v_on        date;
  v_cause     text;
  v_body      text;
  v_question  text;
  v_mistake   uuid;
  v_book      text := 'note_only';
  v_open      integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'a note needs its id' using errcode = '22023';
  end if;

  -- The same note again (a retry after a lost reply, the offline queue
  -- draining): it already landed, so say what happened then.
  select d.id, d.mistake_id, d.book, d.topic_id into v_existing
    from public.session_debriefs d
   where d.id = p_id and d.user_id = v_user;
  if found then
    select count(*) into v_open
      from public.topic_mistakes m
     where m.user_id = v_user and m.topic_id = v_existing.topic_id and m.resolved_at is null;
    return jsonb_build_object('debrief_id', v_existing.id, 'mistake_id', v_existing.mistake_id,
                              'book', v_existing.book, 'open_count', v_open);
  end if;

  if p_reason is null or p_reason not in ('overrun', 'unfinished', 'both') then
    raise exception 'reason must be overrun, unfinished or both' using errcode = '22023';
  end if;
  if p_actual_minutes is null or p_actual_minutes not between 0 and 1440 then
    raise exception 'actual minutes must be between 0 and 1440' using errcode = '22023';
  end if;
  if p_estimate_minutes is not null and p_estimate_minutes not between 0 and 1440 then
    raise exception 'estimate minutes must be between 0 and 1440' using errcode = '22023';
  end if;

  v_cause := nullif(btrim(coalesce(p_cause, '')), '');
  if v_cause is not null and v_cause not in
     ('procedure', 'concept', 'prerequisite', 'careless', 'unfamiliar', 'distraction', 'estimate') then
    raise exception 'unknown cause %', v_cause using errcode = '22023';
  end if;
  v_body := left(btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g')), 300);
  if char_length(v_body) < 2 then
    v_body := null;
  end if;
  if v_body is null and v_cause is null then
    raise exception 'Bir neden seç ya da bir cümle yaz.' using errcode = '22023';
  end if;
  v_question := nullif(left(btrim(coalesce(p_question, '')), 300), '');

  select t.id, t.topic_id into v_task
    from public.tasks t
   where t.id = p_task_id and t.user_id = v_user;
  if not found then
    raise exception 'task % not found', p_task_id using errcode = 'P0002';
  end if;

  -- The app sends the study day it saw; a clock far off is pulled back in.
  v_today := public.user_today(v_user);
  v_on := least(v_today, greatest(v_today - 1, coalesce(p_on, v_today)));

  -- One writer per topic at a time: two notes must not both take the last open place.
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':' || v_task.topic_id::text, 0));

  -- Defter turned off: the note is kept, the book stays as it is.
  if coalesce(p_to_book, false) and v_body is not null and public.module_open(v_user, 'notebook') then
    select m.id into v_mistake
      from public.topic_mistakes m
     where m.user_id = v_user
       and m.topic_id = v_task.topic_id
       and m.resolved_at is null
       and lower(m.body) = lower(v_body)
     limit 1;
    if v_mistake is not null then
      v_book := 'duplicate';
    else
      select count(*) into v_open
        from public.topic_mistakes m
       where m.user_id = v_user and m.topic_id = v_task.topic_id and m.resolved_at is null;
      if v_open >= 3 then
        v_book := 'topic_full';
      else
        -- Under the id the app chose, when it chose one: the entry it already shows is this one.
        insert into public.topic_mistakes (id, user_id, topic_id, body, task_id)
        values (coalesce(p_mistake_id, gen_random_uuid()), v_user, v_task.topic_id, v_body, v_task.id)
        returning id into v_mistake;
        v_book := 'added';
      end if;
    end if;
  end if;

  insert into public.session_debriefs
    (id, user_id, task_id, topic_id, mistake_id, local_date, reason, estimate_minutes, actual_minutes,
     cause, body, question, book)
  values
    (p_id, v_user, v_task.id, v_task.topic_id, v_mistake, v_on, p_reason, p_estimate_minutes, p_actual_minutes,
     v_cause, v_body, v_question, v_book);

  select count(*) into v_open
    from public.topic_mistakes m
   where m.user_id = v_user and m.topic_id = v_task.topic_id and m.resolved_at is null;

  return jsonb_build_object('debrief_id', p_id, 'mistake_id', v_mistake, 'book', v_book, 'open_count', v_open);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Search: a note opens on a page of Notlar, so with Notlar turned off the
--    search (Ctrl+K and an outside AI's) does not find notes either.
--    Base: 20261205000200_exams_topics_courses_loop.sql.
-- ---------------------------------------------------------------------------
create or replace function public.search_everything(p_query text)
  returns table(kind text, id uuid, title text, detail text, snippet text, in_title boolean, changed timestamp with time zone)
  language plpgsql stable
  set search_path to ''
as $_$
declare
  v_words text[];
  -- The student's own row (RLS); module_open is the server's.
  v_notes boolean := not exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and 'notes' = any (p.hidden_modules)
  );
begin
  v_words := array(
    select w from regexp_split_to_table(public.fold_tr(btrim(coalesce(p_query, ''))), '[[:space:]]+') w
     where char_length(w) > 0
     limit 8
  );
  if cardinality(v_words) = 0 then
    return;
  end if;

  return query
  with found as (
    -- Notes: the title, the text, the tags.
    select 'note'::text as kind, n.id, n.title,
           case
             when n.kind = 'daily' then 'günlük not'
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || nullif(case when coalesce(t.is_general, false) then '' else t.title end, ''), '')
           end as detail,
           n.body as body, public.fold_tr(n.body) as body_folded,
           (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ')), w) > 0) from unnest(v_words) w) as in_title,
           n.updated_at as changed
      from public.notes n
      left join public.courses c on c.id = n.course_id
      left join public.topics t on t.id = n.topic_id
      left join public.mas_projects mp on mp.id = n.mas_project_id
      left join public.mas_project_pages pp on pp.id = n.mas_page_id
     where v_notes and n.archived_at is null
       and (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ') || ' ' || n.body), w) > 0) from unnest(v_words) w)
    union all
    -- Tasks: open or recent work.
    select 'task', k.id, k.title,
           case when t.is_general
                then coalesce(c.name, '') || ' · ' || to_char(k.due_date, 'DD.MM.YYYY')
                else coalesce(c.name, '') || ' › ' || coalesce(t.title, '') || ' · ' || to_char(k.due_date, 'DD.MM.YYYY')
           end,
           coalesce(k.instructions, ''), public.fold_tr(coalesce(k.instructions, '')),
           (select bool_and(strpos(public.fold_tr(k.title), w) > 0) from unnest(v_words) w),
           k.updated_at
      from public.tasks k
      join public.topics t on t.id = k.topic_id
      join public.courses c on c.id = t.course_id
     where k.parent_task_id is null
       and c.archived_at is null
       and (k.status in ('pending', 'in_progress') or k.due_date >= current_date - 60)
       and (select bool_and(strpos(public.fold_tr(k.title || ' ' || coalesce(k.instructions, '') || ' ' || case when t.is_general then '' else t.title end || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'topic', t.id, t.title, c.name || coalesce(' · ' || t.week_number || '. hafta', ''), '', '', true, t.updated_at
      from public.topics t
      join public.courses c on c.id = t.course_id
     where c.archived_at is null
       and not t.is_general
       and (select bool_and(strpos(public.fold_tr(t.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'course', c.id, c.name, coalesce(c.code, 'ders'), '', '', true, c.updated_at
      from public.courses c
     where c.archived_at is null
       and (select bool_and(strpos(public.fold_tr(c.name || ' ' || coalesce(c.code, '')), w) > 0) from unnest(v_words) w)
    union all
    select 'exam', e.id, e.title, c.name || ' · ' || to_char(e.exam_date, 'DD.MM.YYYY'), '', '', true, e.updated_at
      from public.exams e
      join public.courses c on c.id = e.course_id
     where c.archived_at is null
       and (select bool_and(strpos(public.fold_tr(e.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'file', a.id, a.title,
           case
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || nullif(case when coalesce(t.is_general, false) then '' else t.title end, ''), '')
           end,
           coalesce(f.snippet, ''), '', f.in_title, a.updated_at
      from public.search_files(p_query) f
      join public.attachments a on a.id = f.attachment_id
      left join public.courses c on c.id = a.course_id
      left join public.topics t on t.id = a.topic_id
      left join public.mas_projects mp on mp.id = a.mas_project_id
      left join public.mas_project_pages pp on pp.id = a.mas_page_id
  ),
  shaped as (
    select f.*,
           (select min(nullif(strpos(f.body_folded, w), 0)) from unnest(v_words) w) as first_at
      from found f
  )
  select s.kind, s.id, s.title, s.detail,
         case
           when s.kind = 'file' then nullif(s.body, '')
           when s.first_at is null then null
           else btrim(regexp_replace(
             regexp_replace(substr(s.body, greatest(1, s.first_at - 60), 180), '[[:space:]]+', ' ', 'g'),
             case when s.first_at > 61 then '^[^ ]* ' else '^$' end, ''))
         end,
         s.in_title, s.changed
    from shaped s
   order by s.in_title desc,
            case s.kind when 'note' then 0 when 'topic' then 1 when 'task' then 2 when 'course' then 3 when 'exam' then 4 else 5 end,
            s.changed desc nulls last
   limit 40;
end;
$_$;
