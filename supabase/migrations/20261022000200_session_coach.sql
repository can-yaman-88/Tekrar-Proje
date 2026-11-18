-- =============================================================================
-- Yarış Mühendisi: what the student says, right after the clock stops.
--
-- When a session clearly overran its estimate, or the work was left half done,
-- the app asks the student — before anyone guesses for them — what slowed them
-- down. Their answer is a chip ("İşlem / formül adımı") and/or one sentence in
-- their own words. It is kept here as a note of that study day, so the evening
-- check-in can read it, and a concrete sentence about the topic also goes into
-- the mistake book under the book's own rules:
--   · the same sentence, still open on the topic, is not written twice;
--   · a topic keeps at most three open entries — a fourth is kept as a note;
--   · a note about the session (distracted, the estimate was low) or a sentence
--     that only says something was hard never becomes an entry.
-- The app chooses the note's id (and the new entry's), so a write replayed
-- from the offline queue lands once, and the entry it already shows is real. A model may later add a short label; the sentence is never
-- changed.
-- =============================================================================
create table public.session_debriefs (
  id                uuid primary key,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  /** The task or step the clock ran for. */
  task_id           uuid,
  topic_id          uuid not null,
  /** The mistake-book entry the sentence went into, or matched. */
  mistake_id        uuid,
  /** The student's study day (before 04:00 it is still the evening before). */
  local_date        date not null,
  reason            text not null check (reason in ('overrun', 'unfinished', 'both')),
  estimate_minutes  smallint check (estimate_minutes is null or estimate_minutes between 0 and 1440),
  actual_minutes    smallint not null check (actual_minutes between 0 and 1440),
  cause             text check (cause is null or cause in (
                      'procedure', 'concept', 'prerequisite', 'careless', 'unfamiliar', 'distraction', 'estimate')),
  /** The student's own sentence, word for word. */
  body              text check (body is null or char_length(body) between 2 and 300),
  /** 2–4 words for grouping, added by a model afterwards; never a rewrite of the sentence. */
  label             text check (label is null or char_length(label) between 2 and 60),
  /** The question they were asked. */
  question          text check (question is null or char_length(question) <= 300),
  book              text not null check (book in ('added', 'duplicate', 'topic_full', 'note_only')),
  created_at        timestamptz not null default now(),

  constraint session_debriefs_id_user_key unique (id, user_id),
  constraint session_debriefs_said_something check (body is not null or cause is not null),
  constraint session_debriefs_task_fk
    foreign key (task_id, user_id) references public.tasks (id, user_id) on delete set null (task_id),
  constraint session_debriefs_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete cascade,
  constraint session_debriefs_mistake_fk
    foreign key (mistake_id, user_id) references public.topic_mistakes (id, user_id) on delete set null (mistake_id)
);

comment on table public.session_debriefs is
  'Yarış Mühendisi: the student''s own words when a session overran or was left unfinished. Written by record_session_debrief.';

create index session_debriefs_day_idx on public.session_debriefs (user_id, local_date, created_at);
create index session_debriefs_topic_idx on public.session_debriefs (user_id, topic_id, created_at desc);
create index session_debriefs_task_idx on public.session_debriefs (task_id) where task_id is not null;
create index session_debriefs_mistake_idx on public.session_debriefs (mistake_id) where mistake_id is not null;

alter table public.session_debriefs enable row level security;

-- Read and delete their own; writes go through record_session_debrief (and
-- the label through the session-coach function's service role).
create policy "session_debriefs_select_own" on public.session_debriefs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "session_debriefs_delete_own" on public.session_debriefs
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke insert, update on public.session_debriefs from anon, authenticated;

-- ----------------------------------------------------------------------------
-- The one way a note is written.
-- ----------------------------------------------------------------------------
create or replace function public.record_session_debrief(
  p_id                uuid,
  p_task_id           uuid,
  p_on                date,
  p_reason            text,
  p_actual_minutes    integer,
  p_estimate_minutes  integer default null,
  p_cause             text default null,
  p_body              text default null,
  p_question          text default null,
  p_to_book           boolean default false,
  p_mistake_id        uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  if coalesce(p_to_book, false) and v_body is not null then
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

revoke execute on function public.record_session_debrief(uuid, uuid, date, text, integer, integer, text, text, text, boolean, uuid)
  from public, anon;
grant execute on function public.record_session_debrief(uuid, uuid, date, text, integer, integer, text, text, text, boolean, uuid)
  to authenticated;
