-- Faz 2b · Claude yalnız çalışırken (Bölüm 6: 6.1–6.5, R16, R17)
--
-- 1. mcp_last_sessions: durable "last_claude_session" marker surviving mcp_sessions pruning (6.1)
-- 2. change_events + lightweight study-side triggers (6.1, B.5, KARARLAR #9; ZERO MAS triggers)
-- 3. apply_weekly_plan_run: remove 1-hour plan_expired lock, keep plan_stale (6.2, Kilitli Karar #6)
-- 4. student_questions (Y<8hex>) + answer_student_question + read_expo_access_token (6.3)
-- 5. mcp_handoffs queue (open/claimed/done) + create_mcp_handoff without expiry deletion (6.4, R16)
-- 6. claude_boards + claude_board_versions pinned single board with history (6.5)

-- ===========================================================================
-- 1. Durable last Claude session marker (6.1)
-- ===========================================================================
create table public.mcp_last_sessions (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  last_session_id  uuid,
  last_at          timestamptz not null,
  last_kind        text not null,
  last_label       text,
  prev_session_id  uuid,
  prev_at          timestamptz,
  prev_kind        text,
  prev_label       text,
  updated_at       timestamptz not null default now(),

  constraint mcp_last_sessions_last_kind_check
    check (last_kind in ('claude_chat', 'claude_scheduled')),
  constraint mcp_last_sessions_prev_kind_check
    check (prev_kind is null or prev_kind in ('claude_chat', 'claude_scheduled')),
  constraint mcp_last_sessions_last_label_length
    check (last_label is null or char_length(last_label) <= 120),
  constraint mcp_last_sessions_prev_label_length
    check (prev_label is null or char_length(prev_label) <= 120)
);

comment on table public.mcp_last_sessions is
  'Durable record of the student''s latest and previous begin_session markers so changes_since("last_claude_session") survives mcp_sessions pruning.';

alter table public.mcp_last_sessions enable row level security;
revoke all on table public.mcp_last_sessions from anon, authenticated;
-- Service role only (same as mcp_sessions).

-- ===========================================================================
-- 2. Change history: change_events + lightweight triggers (6.1, B.5, KARARLAR #9)
-- ===========================================================================
create table public.change_events (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  at        timestamptz not null default now(),
  actor     text not null,
  kind      text not null,
  summary   text not null,
  row_refs  jsonb not null default '[]'::jsonb,
  card_ref  text,
  meta      jsonb not null default '{}'::jsonb,

  constraint change_events_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  ),
  constraint change_events_kind_check check (
    kind in (
      'task_completed',
      'task_moved',
      'task_added',
      'task_removed',
      'card_applied',
      'card_dismissed',
      'card_undone',
      'note_edited',
      'exam_changed',
      'quiz_finished',
      'mistake_changed',
      'study_time_logged',
      'checkin_submitted'
    )
  ),
  constraint change_events_summary_length check (char_length(btrim(summary)) between 1 and 400),
  constraint change_events_row_refs_shape check (
    jsonb_typeof(row_refs) = 'array' and octet_length(row_refs::text) <= 8192
  ),
  constraint change_events_card_ref_length check (
    card_ref is null or char_length(card_ref) <= 100
  ),
  constraint change_events_meta_shape check (
    jsonb_typeof(meta) = 'object' and octet_length(meta::text) <= 8192
  )
);

comment on table public.change_events is
  'Meaningful study-side change events (student, Claude, assistant, system). Kept for 90 days; read by changes_since.';

create index change_events_user_at_idx on public.change_events (user_id, at desc, id desc);

alter table public.change_events enable row level security;
revoke all on table public.change_events from anon, authenticated;
grant select on public.change_events to authenticated;

create policy "change_events_select_own" on public.change_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- 90-day retention pruning (never fails the insert).
create or replace function public.change_events_prune()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.change_events e
   where e.user_id = new.user_id
     and e.at < now() - interval '90 days';
  return null;
exception when others then
  return null;
end;
$$;

create trigger change_events_prune
  after insert on public.change_events
  for each row execute function public.change_events_prune();

revoke all on function public.change_events_prune() from public, anon, authenticated;

-- Derives the actor from GUC `tekrar.actor`, else role / JWT `client_id`.
create or replace function public.tekrar_resolve_actor()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_guc       text;
  v_role      text;
  v_client_id text;
begin
  v_guc := nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '');
  if v_guc in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system') then
    return v_guc;
  end if;

  v_role := coalesce(current_setting('role', true), '');
  if v_role = 'service_role' then
    return 'system';
  end if;

  if auth.uid() is not null then
    v_client_id := nullif(btrim(coalesce(auth.jwt() ->> 'client_id', '')), '');
    if v_client_id is not null then
      return 'claude_chat';
    end if;
    return 'student';
  end if;

  return 'system';
exception when others then
  return 'system';
end;
$$;

revoke all on function public.tekrar_resolve_actor() from public, anon, authenticated;
grant execute on function public.tekrar_resolve_actor() to service_role;

-- Safe best-effort logger: NEVER throws and NEVER aborts the surrounding write.
create or replace function public.tekrar_log_change_event(
  p_user_id  uuid,
  p_kind     text,
  p_summary  text,
  p_row_refs jsonb default '[]'::jsonb,
  p_card_ref text default null,
  p_actor    text default null,
  p_meta     jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor   text;
  v_summary text;
  v_refs    jsonb;
  v_meta    jsonb;
begin
  if p_user_id is null then
    return;
  end if;

  v_actor := nullif(btrim(coalesce(p_actor, '')), '');
  if v_actor is null or v_actor not in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system') then
    v_actor := public.tekrar_resolve_actor();
  end if;

  v_summary := left(btrim(coalesce(p_summary, '')), 400);
  if char_length(v_summary) = 0 then
    v_summary := p_kind;
  end if;

  v_refs := case when p_row_refs is not null and jsonb_typeof(p_row_refs) = 'array' then p_row_refs else '[]'::jsonb end;
  v_meta := case when p_meta is not null and jsonb_typeof(p_meta) = 'object' then p_meta else '{}'::jsonb end;

  insert into public.change_events (user_id, actor, kind, summary, row_refs, card_ref, meta)
  values (p_user_id, v_actor, p_kind, v_summary, v_refs, left(p_card_ref, 100), v_meta);
exception when others then
  -- KARARLAR #9: a trigger/log write must never break the underlying mutation.
  return;
end;
$$;

revoke all on function public.tekrar_log_change_event(uuid, text, text, jsonb, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.tekrar_log_change_event(uuid, text, text, jsonb, text, text, jsonb) to service_role;

-- Propagate daily_logs.actor into transaction-local GUC `tekrar.actor` during
-- apply_daily_checkin / apply_checkin_edits so task/mistake/time triggers keep
-- the true caller actor (student, claude_chat, claude_scheduled, tekrar_assistant).
create or replace function public.daily_log_propagate_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text;
begin
  if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
     and new.daily_log_id is not null then
    select dl.actor into v_actor
      from public.daily_logs dl
     where dl.id = new.daily_log_id;
    if v_actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system') then
      perform set_config('tekrar.actor', v_actor, true);
    end if;
  end if;
  return new;
exception when others then
  return new;
end;
$$;

create trigger daily_log_task_updates_propagate_actor
  before insert on public.daily_log_task_updates
  for each row execute function public.daily_log_propagate_actor();

create trigger daily_log_task_deletions_propagate_actor
  before insert on public.daily_log_task_deletions
  for each row execute function public.daily_log_propagate_actor();

revoke all on function public.daily_log_propagate_actor() from public, anon, authenticated;

-- 2a. Tasks trigger: added / completed / moved (due_date) / removed (delete or skipped)
create or replace function public.change_events_on_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text;
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if tg_op = 'INSERT' then
    if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
       and new.origin_daily_log_id is not null then
      select dl.actor into v_actor from public.daily_logs dl where dl.id = new.origin_daily_log_id;
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'task_added',
      'Görev eklendi: ' || new.title,
      jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.id)),
      null,
      v_actor
    );
  elsif tg_op = 'DELETE' then
    perform public.tekrar_log_change_event(
      old.user_id,
      'task_removed',
      'Görev silindi: ' || old.title,
      jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', old.id))
    );
  elsif tg_op = 'UPDATE' then
    if new.status = 'completed' and old.status is distinct from 'completed' then
      perform public.tekrar_log_change_event(
        new.user_id,
        'task_completed',
        'Görev tamamlandı: ' || new.title,
        jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.id))
      );
    end if;
    if new.due_date is distinct from old.due_date then
      perform public.tekrar_log_change_event(
        new.user_id,
        'task_moved',
        'Görev taşındı: ' || new.title || ' (' || coalesce(old.due_date::text, 'tarihsiz') || ' → '
          || coalesce(new.due_date::text, 'tarihsiz') || ')',
        jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.id))
      );
    end if;
    if new.status = 'skipped' and old.status is distinct from 'skipped' then
      perform public.tekrar_log_change_event(
        new.user_id,
        'task_removed',
        'Görev kaldırıldı: ' || new.title,
        jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.id))
      );
    end if;
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger tasks_change_events
  after insert or update or delete on public.tasks
  for each row execute function public.change_events_on_tasks();

revoke all on function public.change_events_on_tasks() from public, anon, authenticated;

-- 2b. Exams trigger: insert / meaningful update / delete
create or replace function public.change_events_on_exams()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if tg_op = 'INSERT' then
    perform public.tekrar_log_change_event(
      new.user_id,
      'exam_changed',
      'Sınav eklendi: ' || new.title || ' (' || new.exam_date::text || ')',
      jsonb_build_array(jsonb_build_object('prefix', 'S', 'id', new.id))
    );
  elsif tg_op = 'DELETE' then
    perform public.tekrar_log_change_event(
      old.user_id,
      'exam_changed',
      'Sınav silindi: ' || old.title,
      jsonb_build_array(jsonb_build_object('prefix', 'S', 'id', old.id))
    );
  elsif tg_op = 'UPDATE' then
    if new.title is distinct from old.title
       or new.exam_date is distinct from old.exam_date
       or new.start_time is distinct from old.start_time
       or new.kind is distinct from old.kind
       or new.duration_minutes is distinct from old.duration_minutes
       or new.location is distinct from old.location
       or new.format is distinct from old.format
       or new.point_table is distinct from old.point_table
       or new.weight_percent is distinct from old.weight_percent
       or new.outcome is distinct from old.outcome then
      perform public.tekrar_log_change_event(
        new.user_id,
        'exam_changed',
        'Sınav güncellendi: ' || new.title || ' (' || new.exam_date::text || ')',
        jsonb_build_array(jsonb_build_object('prefix', 'S', 'id', new.id))
      );
    end if;
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger exams_change_events
  after insert or update or delete on public.exams
  for each row execute function public.change_events_on_exams();

revoke all on function public.change_events_on_exams() from public, anon, authenticated;

-- 2c. Notes trigger: study notes only (glass wall: skip MAS project notes!)
create or replace function public.change_events_on_notes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if tg_op = 'INSERT' then
    if new.mas_project_id is not null then
      return null;
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'note_edited',
      'Not oluşturuldu: ' || new.title,
      jsonb_build_array(jsonb_build_object('prefix', 'N', 'id', new.id))
    );
  elsif tg_op = 'DELETE' then
    if old.mas_project_id is not null then
      return null;
    end if;
    perform public.tekrar_log_change_event(
      old.user_id,
      'note_edited',
      'Not silindi: ' || old.title,
      jsonb_build_array(jsonb_build_object('prefix', 'N', 'id', old.id))
    );
  elsif tg_op = 'UPDATE' then
    if new.mas_project_id is not null or old.mas_project_id is not null then
      return null;
    end if;
    if new.title is distinct from old.title
       or new.body is distinct from old.body
       or new.archived_at is distinct from old.archived_at then
      perform public.tekrar_log_change_event(
        new.user_id,
        'note_edited',
        'Not düzenlendi: ' || new.title,
        jsonb_build_array(jsonb_build_object('prefix', 'N', 'id', new.id))
      );
    end if;
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger notes_change_events
  after insert or update or delete on public.notes
  for each row execute function public.change_events_on_notes();

revoke all on function public.change_events_on_notes() from public, anon, authenticated;

-- 2d. Topic mistakes trigger: insert / meaningful update / delete
create or replace function public.change_events_on_mistakes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text;
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if tg_op = 'INSERT' then
    if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
       and new.source_daily_log_id is not null then
      select dl.actor into v_actor from public.daily_logs dl where dl.id = new.source_daily_log_id;
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'mistake_changed',
      'Hata eklendi: ' || left(new.body, 140),
      jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', new.id)),
      null,
      v_actor
    );
  elsif tg_op = 'DELETE' then
    perform public.tekrar_log_change_event(
      old.user_id,
      'mistake_changed',
      'Hata silindi: ' || left(old.body, 140),
      jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', old.id))
    );
  elsif tg_op = 'UPDATE' then
    if new.body is distinct from old.body
       or new.concept is distinct from old.concept
       or new.correction is distinct from old.correction
       or new.resolved_at is distinct from old.resolved_at then
      if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
         and new.resolved_by_daily_log_id is not null then
        select dl.actor into v_actor from public.daily_logs dl where dl.id = new.resolved_by_daily_log_id;
      end if;
      perform public.tekrar_log_change_event(
        new.user_id,
        'mistake_changed',
        case
          when new.resolved_at is not null and old.resolved_at is null then 'Hata çözüldü: ' || left(new.body, 140)
          else 'Hata güncellendi: ' || left(new.body, 140)
        end,
        jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', new.id)),
        null,
        v_actor
      );
    end if;
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger topic_mistakes_change_events
  after insert or update or delete on public.topic_mistakes
  for each row execute function public.change_events_on_mistakes();

revoke all on function public.change_events_on_mistakes() from public, anon, authenticated;

-- 2e. Study time triggers: task_sessions (when minutes recorded) & focus_sessions (on insert)
create or replace function public.change_events_on_task_sessions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text;
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if new.minutes is not null and new.minutes > 0
     and (tg_op = 'INSERT' or old.minutes is null) then
    if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
       and new.source_daily_log_id is not null then
      select dl.actor into v_actor from public.daily_logs dl where dl.id = new.source_daily_log_id;
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'study_time_logged',
      'Çalışma süresi kaydedildi: ' || new.minutes::text || ' dk',
      jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.task_id)),
      null,
      v_actor
    );
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger task_sessions_change_events
  after insert or update on public.task_sessions
  for each row execute function public.change_events_on_task_sessions();

revoke all on function public.change_events_on_task_sessions() from public, anon, authenticated;

create or replace function public.change_events_on_focus_sessions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refs jsonb := '[]'::jsonb;
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if new.minutes is not null and new.minutes > 0 then
    if new.task_id is not null then
      v_refs := jsonb_build_array(jsonb_build_object('prefix', 'T', 'id', new.task_id));
    elsif new.topic_id is not null then
      v_refs := jsonb_build_array(jsonb_build_object('prefix', 'K', 'id', new.topic_id));
    elsif new.course_id is not null then
      v_refs := jsonb_build_array(jsonb_build_object('prefix', 'D', 'id', new.course_id));
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'study_time_logged',
      'Çalışma süresi kaydedildi: ' || new.minutes::text || ' dk',
      v_refs
    );
  end if;

  return null;
exception when others then
  return null;
end;
$$;

create trigger focus_sessions_change_events
  after insert on public.focus_sessions
  for each row execute function public.change_events_on_focus_sessions();

revoke all on function public.change_events_on_focus_sessions() from public, anon, authenticated;

-- ===========================================================================
-- 3. apply_weekly_plan_run: remove 1-hour expiry lock, keep plan_stale (6.2)
--    Base: _girdi/SEMA.sql latest definition (lines 1758-1886).
-- ===========================================================================
create or replace function public.apply_weekly_plan_run(p_user_id uuid, p_run_id uuid) returns jsonb
  language plpgsql
  set search_path to ''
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

  -- Composite card_applied event is written by the caller with the true actor;
  -- suppress per-row task triggers during bulk plan replacement.
  perform set_config('tekrar.suppress_event_trigger', '1', true);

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

  -- The flag is transaction-local: switch it off again so later writes in the
  -- same transaction (a test, a caller's own follow-up) are recorded as usual.
  perform set_config('tekrar.suppress_event_trigger', '', true);

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted + v_children);
end;
$$;

-- ===========================================================================
-- 4. Questions left for the student: student_questions (Y<8hex>) (6.3)
-- ===========================================================================
create table public.student_questions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  text             text not null,
  options          jsonb not null default '[]'::jsonb,
  row_refs         jsonb not null default '[]'::jsonb,
  urgent           boolean not null default false,
  actor            text not null default 'claude_chat',
  answer_text      text,
  answered_option  text,
  answered_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint student_questions_text_length check (char_length(btrim(text)) between 1 and 2000),
  constraint student_questions_options_shape check (
    jsonb_typeof(options) = 'array'
    and jsonb_array_length(options) <= 12
    and octet_length(options::text) <= 4096
  ),
  constraint student_questions_row_refs_shape check (
    jsonb_typeof(row_refs) = 'array'
    and jsonb_array_length(row_refs) <= 20
    and octet_length(row_refs::text) <= 4096
  ),
  constraint student_questions_actor_check check (
    actor in ('claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  ),
  constraint student_questions_answer_text_length check (
    answer_text is null or char_length(answer_text) <= 4000
  ),
  constraint student_questions_answered_option_length check (
    answered_option is null or char_length(answered_option) <= 300
  )
);

comment on table public.student_questions is
  'Async questions Claude leaves for the student ("Claude soruyor", permanent handle Y<8hex>).';

create index student_questions_user_created_idx
  on public.student_questions (user_id, created_at desc);
create index student_questions_open_idx
  on public.student_questions (user_id, created_at desc)
  where answered_at is null;

alter table public.student_questions enable row level security;
revoke all on table public.student_questions from anon, authenticated;
grant select on public.student_questions to authenticated;

create policy "student_questions_select_own" on public.student_questions
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Permanent-handle tombstone on delete (Y<8hex>, B.6).
create or replace function public.student_questions_record_tombstone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deleted_code_tombstones (user_id, kind, hex8, deleted_at)
  values (old.user_id, 'Y', left(replace(old.id::text, '-', ''), 8), now())
  on conflict (user_id, kind, hex8) do update
    set deleted_at = excluded.deleted_at;
  return old;
exception when others then
  return old;
end;
$$;

create trigger student_questions_record_tombstone
  after delete on public.student_questions
  for each row execute function public.student_questions_record_tombstone();

revoke all on function public.student_questions_record_tombstone() from public, anon, authenticated;

-- Student-only RPC to answer a question (refuses OAuth client_id tokens).
create or replace function public.answer_student_question(
  p_question_id     uuid,
  p_answer_text     text default null,
  p_answered_option text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_row     public.student_questions;
  v_text    text := nullif(btrim(coalesce(p_answer_text, '')), '');
  v_option  text := nullif(btrim(coalesce(p_answered_option, '')), '');
  v_now     timestamptz := now();
begin
  if v_user is null then
    raise exception 'Oturum gerekli.' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(auth.jwt() ->> 'client_id', '')), '') is not null then
    raise exception 'Öğrenci sorularını yalnızca öğrenci kendi oturumundan cevaplayabilir.' using errcode = '42501';
  end if;
  if v_text is null and v_option is null then
    raise exception 'Cevap metni ya da seçenek gerekli.' using errcode = '22023';
  end if;
  if v_text is not null and char_length(v_text) > 4000 then
    raise exception 'Cevap en fazla 4000 karakter olabilir.' using errcode = '22023';
  end if;
  if v_option is not null and char_length(v_option) > 300 then
    raise exception 'Seçenek en fazla 300 karakter olabilir.' using errcode = '22023';
  end if;

  select * into v_row
    from public.student_questions q
   where q.id = p_question_id
     and q.user_id = v_user
     for update;

  if not found then
    raise exception 'Soru bulunamadı.' using errcode = 'P0002';
  end if;

  if v_option is not null and jsonb_array_length(v_row.options) > 0 then
    if not exists (
      select 1
        from jsonb_array_elements_text(v_row.options) as opt(val)
       where opt.val = v_option
    ) then
      raise exception 'Geçersiz seçenek.' using errcode = '22023';
    end if;
  end if;

  update public.student_questions
     set answer_text     = v_text,
         answered_option = v_option,
         answered_at     = v_now,
         updated_at      = v_now
   where id = p_question_id
     and user_id = v_user;

  return jsonb_build_object(
    'id', p_question_id,
    'answer_text', v_text,
    'answered_option', v_option,
    'answered_at', v_now
  );
end;
$$;

revoke all on function public.answer_student_question(uuid, text, text) from public, anon;
grant execute on function public.answer_student_question(uuid, text, text) to authenticated;

-- Service-only helper to read optional Expo Push access token from Vault (matches send_review_reminders).
create or replace function public.read_expo_access_token()
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret
    from vault.decrypted_secrets
   where name = 'expo_access_token'
   limit 1;
$$;

revoke all on function public.read_expo_access_token() from public, anon, authenticated;
grant execute on function public.read_expo_access_token() to service_role;

-- ===========================================================================
-- 5. Handoff queue: mcp_handoffs status + create_mcp_handoff without expiry (6.4, R16)
-- ===========================================================================
alter table public.mcp_handoffs
  alter column expires_at drop not null,
  alter column expires_at drop default,
  add column if not exists status text not null default 'open',
  add column if not exists claimed_by_label text,
  add column if not exists done_summary text,
  add column if not exists done_at timestamptz;

update public.mcp_handoffs
   set status = 'claimed'
 where claimed_at is not null
   and status = 'open';

alter table public.mcp_handoffs
  drop constraint if exists mcp_handoffs_status_check,
  add constraint mcp_handoffs_status_check check (status in ('open', 'claimed', 'done')),
  drop constraint if exists mcp_handoffs_claimed_by_label_length,
  add constraint mcp_handoffs_claimed_by_label_length check (
    claimed_by_label is null or char_length(claimed_by_label) <= 120
  ),
  drop constraint if exists mcp_handoffs_done_summary_length,
  add constraint mcp_handoffs_done_summary_length check (
    done_summary is null or char_length(done_summary) <= 2000
  );

create index if not exists mcp_handoffs_user_status_idx
  on public.mcp_handoffs (user_id, status, created_at desc);

-- Base: _girdi/SEMA.sql latest definition (lines 3516-3594).
-- R16: handoffs no longer expire or get pruned when a new handoff is created.
create or replace function public.create_mcp_handoff(
  p_request text,
  p_refs jsonb default '[]'::jsonb,
  p_needs text default null::text,
  p_connection_id uuid default null::uuid
) returns table(handoff_id uuid, code text, thread_id uuid)
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user uuid := auth.uid();
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_client text := 'Dış yapay zekâ';
  v_write boolean := true;
  v_code text;
  v_bytes bytea;
  v_thread uuid;
  v_handoff uuid;
  v_request text := btrim(coalesce(p_request, ''));
  v_title text;
  i integer;
begin
  if v_user is null then
    raise exception 'Oturum gerekli.' using errcode = '42501';
  end if;
  if char_length(v_request) = 0 then
    raise exception 'Devredilecek bir soru yok.' using errcode = '22023';
  end if;
  if p_refs is null or jsonb_typeof(p_refs) <> 'array' then
    raise exception 'Etiketler bir liste olmalı.' using errcode = '22023';
  end if;
  if p_connection_id is not null then
    select coalesce(c.label, case c.kind
             when 'claude' then 'Claude' when 'claude_code' then 'Claude Code' when 'chatgpt' then 'ChatGPT'
             when 'gemini' then 'Gemini' when 'cursor' then 'Cursor' when 'codex' then 'Codex'
             else c.client_name end),
           c.can_write
      into v_client, v_write
      from public.mcp_connections c
     where c.id = p_connection_id and c.user_id = v_user;
    if not found then
      raise exception 'Bu yapay zekâ bağlantısı bulunamadı.' using errcode = 'P0002';
    end if;
  end if;

  if (select count(*) from public.mcp_handoffs h where h.user_id = v_user and h.status = 'open') >= 50 then
    raise exception 'Açılmamış çok fazla devir var; biraz sonra tekrar dene.' using errcode = '23514';
  end if;

  v_title := left(btrim(regexp_replace(v_request, '[[:space:]]+', ' ', 'g')), 100);
  insert into public.assistant_threads (user_id, title, capabilities, mcp_connection_id, outside_client)
  values (
    v_user,
    v_title,
    jsonb_build_object('write', v_write, 'web', false, 'files', true, 'mcp', false),
    p_connection_id,
    left(v_client, 60)
  )
  returning id into v_thread;

  for attempt in 1..8 loop
    -- The first six bytes of a v4 UUID are all random (as the Focus Timer's codes).
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    begin
      insert into public.mcp_handoffs (user_id, code, request, refs, needs, connection_id, thread_id, status)
      values (v_user, v_code, left(v_request, 4000), p_refs, p_needs, p_connection_id, v_thread, 'open')
      returning id into v_handoff;
      exit;
    exception when unique_violation then
      v_handoff := null;
    end;
  end loop;
  if v_handoff is null then
    raise exception 'Devir kodu üretilemedi; tekrar dene.' using errcode = '40001';
  end if;

  return query select v_handoff, v_code, v_thread;
end;
$$;

-- ===========================================================================
-- 6. Pinned Claude board: claude_boards + claude_board_versions (6.5)
-- ===========================================================================
create table public.claude_boards (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  markdown    text not null default '',
  sections    jsonb not null default '[]'::jsonb,
  version     integer not null default 1,
  actor       text not null default 'claude_chat',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint claude_boards_markdown_length check (char_length(markdown) <= 200000),
  constraint claude_boards_sections_shape check (
    jsonb_typeof(sections) = 'array'
    and jsonb_array_length(sections) <= 40
    and octet_length(sections::text) <= 200000
  ),
  constraint claude_boards_version_positive check (version >= 1),
  constraint claude_boards_actor_check check (
    actor in ('claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  )
);

comment on table public.claude_boards is
  'Single pinned Markdown/sections board per student updated by set_board; prior versions archived in claude_board_versions.';

create table public.claude_board_versions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  version     integer not null,
  markdown    text not null,
  sections    jsonb not null default '[]'::jsonb,
  actor       text not null,
  created_at  timestamptz not null default now(),

  constraint claude_board_versions_unique unique (user_id, version),
  constraint claude_board_versions_version_positive check (version >= 1),
  constraint claude_board_versions_actor_check check (
    actor in ('claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  )
);

create index claude_board_versions_user_ver_idx
  on public.claude_board_versions (user_id, version desc);

-- Every write to claude_boards archives the previous version and bumps version.
create or replace function public.claude_boards_archive_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.markdown is distinct from old.markdown
     or new.sections is distinct from old.sections then
    insert into public.claude_board_versions (user_id, version, markdown, sections, actor, created_at)
    values (old.user_id, old.version, old.markdown, old.sections, old.actor, old.updated_at)
    on conflict (user_id, version) do nothing;

    delete from public.claude_board_versions
     where user_id = old.user_id
       and id not in (
         select v.id
           from public.claude_board_versions v
          where v.user_id = old.user_id
          order by v.version desc
          limit 50
       );

    new.version := old.version + 1;
    new.updated_at := now();
  else
    new.version := old.version;
  end if;

  return new;
end;
$$;

create trigger claude_boards_archive_version
  before update on public.claude_boards
  for each row execute function public.claude_boards_archive_version();

revoke all on function public.claude_boards_archive_version() from public, anon, authenticated;

alter table public.claude_boards enable row level security;
alter table public.claude_board_versions enable row level security;

revoke all on table public.claude_boards, public.claude_board_versions from anon, authenticated;
grant select on public.claude_boards, public.claude_board_versions to authenticated;

create policy "claude_boards_select_own" on public.claude_boards
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "claude_board_versions_select_own" on public.claude_board_versions
  for select to authenticated
  using ((select auth.uid()) = user_id);
