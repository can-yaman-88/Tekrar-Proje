-- =============================================================================
-- Çalışma süreleri: every focused minute reaches Tekrar, and Tekrar can add one.
--
-- 1. focus_sessions.course_id may be null. Focus Timer time with no subject
--    (the picker's "No subject", the student's "konu dışı") is study time too;
--    it used to stay on the phone. A row with no course has no topic and no
--    task either (the topic trigger already refuses a topic of no course; the
--    check below says it outright).
-- 2. focus_sessions.origin says who wrote the row: 'timer' rows come from a
--    paired Focus Timer (focus-timer Edge Function, keyed by the phone's own
--    client_id); 'tekrar' rows were entered in Tekrar (log_study_time, used by
--    the outside AI). The focus-timer function never changes or deletes a
--    'tekrar' row: it hands them to the timer read-only, with the stopwatch's.
-- 3. log_study_time adds one finished stretch for the signed-in student.
--    There is deliberately no function that removes one: an outside AI may
--    enter study time, never delete it.
-- 4. The delete/update policies of both clocks' tables now refuse a token
--    issued to an outside AI (OAuth client_id claim), so that rule holds in
--    the database, not only in the MCP tools.
-- =============================================================================

alter table public.focus_sessions alter column course_id drop not null;

alter table public.focus_sessions
  add column origin text not null default 'timer',
  add constraint focus_sessions_origin check (origin in ('timer', 'tekrar')),
  add constraint focus_sessions_subject_chain
    check (course_id is not null or (topic_id is null and task_id is null));

comment on column public.focus_sessions.course_id is
  'Null: focus time filed under no course ("konu dışı"); it then has no topic and no task.';
comment on column public.focus_sessions.origin is
  'timer: sent by a paired Focus Timer; tekrar: entered in Tekrar (log_study_time). The timer never edits a tekrar row.';

-- -----------------------------------------------------------------------------
-- log_study_time: one finished stretch, entered in Tekrar.
--
-- The most specific subject decides the rest, as on the timer: a task brings
-- its topic and course, a topic its course. A subject that contradicts a more
-- specific one is refused rather than guessed. A group task is a container
-- (its steps carry the minutes), so time is never filed on it. The same
-- stretch entered twice (same start, minutes and subject) is stored once.
-- -----------------------------------------------------------------------------
create or replace function public.log_study_time(
  p_started_at timestamptz,
  p_minutes integer,
  p_course_id uuid default null,
  p_topic_id uuid default null,
  p_task_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_course uuid := p_course_id;
  v_topic uuid := p_topic_id;
  v_found_topic uuid;
  v_found_course uuid;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes < 1 or p_minutes > 720 then
    raise exception 'minutes must be between 1 and 720' using errcode = '22023';
  end if;
  if p_started_at is null
     or p_started_at < now() - interval '400 days'
     or p_started_at + make_interval(mins => p_minutes) > now() + interval '10 minutes' then
    raise exception 'the stretch must have ended by now and started within the last 400 days' using errcode = '22023';
  end if;

  if p_task_id is not null then
    select t.topic_id, tp.course_id into v_found_topic, v_found_course
      from public.tasks t
      join public.topics tp on tp.id = t.topic_id and tp.user_id = t.user_id
     where t.id = p_task_id and t.user_id = v_user;
    if not found then
      raise exception 'task not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.tasks s where s.parent_task_id = p_task_id and s.user_id = v_user) then
      raise exception 'a group task carries no time of its own: log it on one of its steps' using errcode = '22023';
    end if;
    if (p_topic_id is not null and p_topic_id <> v_found_topic)
       or (p_course_id is not null and p_course_id <> v_found_course) then
      raise exception 'the task is not in that topic or course' using errcode = '22023';
    end if;
    v_topic := v_found_topic;
    v_course := v_found_course;
  elsif p_topic_id is not null then
    select tp.course_id into v_found_course
      from public.topics tp
     where tp.id = p_topic_id and tp.user_id = v_user;
    if not found then
      raise exception 'topic not found' using errcode = 'P0002';
    end if;
    if p_course_id is not null and p_course_id <> v_found_course then
      raise exception 'the topic is not in that course' using errcode = '22023';
    end if;
    v_course := v_found_course;
  elsif p_course_id is not null then
    if not exists (select 1 from public.courses c where c.id = p_course_id and c.user_id = v_user) then
      raise exception 'course not found' using errcode = 'P0002';
    end if;
  end if;

  select f.id into v_id
    from public.focus_sessions f
   where f.user_id = v_user
     and f.origin = 'tekrar'
     and f.started_at = p_started_at
     and f.minutes = p_minutes
     and f.course_id is not distinct from v_course
     and f.topic_id is not distinct from v_topic
     and f.task_id is not distinct from p_task_id
   limit 1;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'duplicate', true, 'course_id', v_course, 'topic_id', v_topic,
                              'task_id', p_task_id, 'started_at', p_started_at, 'minutes', p_minutes);
  end if;

  -- An outside AI in a loop must not bury the real history.
  if (select count(*) from public.focus_sessions f
       where f.user_id = v_user and f.origin = 'tekrar' and f.created_at > now() - interval '1 day') >= 100 then
    raise exception 'too many entries today' using errcode = '54000';
  end if;

  insert into public.focus_sessions
    (user_id, client_id, course_id, topic_id, task_id, kind, origin, started_at, ended_at, minutes)
  values
    (v_user, gen_random_uuid(), v_course, v_topic, p_task_id, 'manual', 'tekrar',
     p_started_at, p_started_at + make_interval(mins => p_minutes), p_minutes)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'duplicate', false, 'course_id', v_course, 'topic_id', v_topic,
                            'task_id', p_task_id, 'started_at', p_started_at, 'minutes', p_minutes);
end;
$$;

revoke all on function public.log_study_time(timestamptz, integer, uuid, uuid, uuid) from public, anon;
grant execute on function public.log_study_time(timestamptz, integer, uuid, uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- An outside AI may read and add study time, never delete or change it.
--
-- The MCP server's callers hold an ordinary access token of the student's,
-- issued by Supabase Auth's OAuth server with a client_id claim naming the AI
-- (mcp-server/auth.ts). That token would pass the old "own row" policies, so
-- the MCP tools' own restraint was the only thing keeping a client that holds
-- it from deleting or rewriting measured time. The web app's own session
-- token has no client_id and keeps what it could do.
-- -----------------------------------------------------------------------------
drop policy "focus_sessions_delete_own" on public.focus_sessions;
create policy "focus_sessions_delete_own" on public.focus_sessions
  for delete to authenticated
  using ((select auth.uid()) = user_id and (select auth.jwt() ->> 'client_id') is null);

drop policy "task_sessions_delete_own" on public.task_sessions;
create policy "task_sessions_delete_own" on public.task_sessions
  for delete to authenticated
  using ((select auth.uid()) = user_id and (select auth.jwt() ->> 'client_id') is null);

drop policy "task_sessions_update_own" on public.task_sessions;
create policy "task_sessions_update_own" on public.task_sessions
  for update to authenticated
  using ((select auth.uid()) = user_id and (select auth.jwt() ->> 'client_id') is null)
  with check ((select auth.uid()) = user_id and (select auth.jwt() ->> 'client_id') is null);
