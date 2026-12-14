-- ============================================================================
-- Dış Asistan günlüğü (outside-assistant log)
--
-- mcp_live_events was a one-day feed for the open tab's live canvas. The new
-- "Dış Asistan" page reads the same rows as a readable log of what outside AIs
-- did, so this migration:
--   1. adds what a readable log needs: the call a row belongs to (running and
--      finished rows share call_id), the tool, the MCP session (one
--      conversation of the outside AI), a short summary, the card count and how
--      long the call took;
--   2. lets the student mark lines read, pin them (pinned lines are never
--      pruned) and delete them;
--   3. keeps lines for as many days as the student chose (1, 7, 30 or 90;
--      30 by default) instead of one day;
--   4. keeps a line when its assistant conversation is deleted (thread_id is
--      set to null instead of the line being deleted);
--   5. adds the student's "dismiss expired approvals" setting to profiles.
-- ============================================================================

-- 1. Columns ------------------------------------------------------------------
alter table public.mcp_live_events
  add column call_id     uuid,
  add column tool        text,
  add column session_id  uuid,
  add column detail      text,
  add column card_count  smallint not null default 0,
  add column duration_ms integer,
  add column read_at     timestamptz,
  add column pinned_at   timestamptz;

alter table public.mcp_live_events
  add constraint mcp_live_events_tool_length check (tool is null or char_length(tool) between 1 and 80),
  add constraint mcp_live_events_detail_length check (detail is null or char_length(detail) between 1 and 2000),
  add constraint mcp_live_events_card_count_check check (card_count between 0 and 50),
  add constraint mcp_live_events_duration_check check (duration_ms is null or duration_ms between 0 and 3600000);

comment on column public.mcp_live_events.call_id is 'One tool call: its running and finished rows share it.';
comment on column public.mcp_live_events.tool is 'The MCP tool that ran (preview_plan, change_tasks, ...).';
comment on column public.mcp_live_events.session_id is 'The MCP session: one conversation of the outside AI.';
comment on column public.mcp_live_events.detail is 'A short readable summary of what the call did.';
comment on column public.mcp_live_events.read_at is 'When the student marked the line read.';
comment on column public.mcp_live_events.pinned_at is 'When the student pinned the line; pinned lines are never pruned.';

comment on table public.mcp_live_events is
  'What outside AIs did, one row per tool call step: the live canvas (Realtime) and the Dış Asistan log. Kept as long as the student chose.';

-- 2. A deleted conversation keeps its log lines --------------------------------
alter table public.mcp_live_events alter column thread_id drop not null;
alter table public.mcp_live_events drop constraint mcp_live_events_thread_fk;
alter table public.mcp_live_events
  add constraint mcp_live_events_thread_fk
    foreign key (thread_id, user_id) references public.assistant_threads (id, user_id)
    on delete set null (thread_id);

create index mcp_live_events_call_idx on public.mcp_live_events (user_id, call_id) where call_id is not null;
create index mcp_live_events_session_idx on public.mcp_live_events (user_id, session_id, created_at desc)
  where session_id is not null;
create index mcp_live_events_thread_idx on public.mcp_live_events (thread_id) where thread_id is not null;

-- 3. The student's settings -------------------------------------------------------
alter table public.profiles
  add column outside_log_days smallint not null default 30
    constraint profiles_outside_log_days_check check (outside_log_days in (1, 7, 30, 90)),
  add column outside_dismiss_expired boolean not null default true;

comment on column public.profiles.outside_log_days is 'How many days the Dış Asistan log keeps lines (pinned lines stay).';
comment on column public.profiles.outside_dismiss_expired is 'Dış Asistan: dismiss approvals whose time has passed on their own.';

grant update (outside_log_days, outside_dismiss_expired) on public.profiles to authenticated;

-- 4. Pruning by the student's choice -------------------------------------------
create or replace function public.mcp_live_events_prune()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
begin
  select p.outside_log_days into v_days from public.profiles p where p.id = new.user_id;
  delete from public.mcp_live_events e
   where e.user_id = new.user_id
     and e.pinned_at is null
     and e.created_at < now() - make_interval(days => coalesce(v_days, 30));
  return null;
end;
$$;

revoke execute on function public.mcp_live_events_prune() from public, anon, authenticated;

-- 5. Read, pin, delete -----------------------------------------------------------
grant update (read_at, pinned_at) on public.mcp_live_events to authenticated;
grant delete on public.mcp_live_events to authenticated;

create policy "mcp_live_events_update_own" on public.mcp_live_events
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mcp_live_events_delete_own" on public.mcp_live_events
  for delete to authenticated using ((select auth.uid()) = user_id);
