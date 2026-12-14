-- =============================================================================
-- A day's own study budget, and taking back a "kapasiteyi aşabilirsin".
--
-- Bug report H6. The student had a real 60 minutes a day on 17–20 Aralık
-- (a competition). "dayLoads" moved that day's work off once, and the next
-- plan filled the days back to the weekday's usual number; get_state, the
-- telemetry and the board kept saying the days had their usual budget. And a
-- capacity waiver given on 14–16 Aralık could not be taken back.
--
-- One small table holds both, row by row, so the newest word on a date wins:
--
--   kind 'budget'  : minutes for that date (0–600). minutes null = back to
--                    the weekday's usual number.
--   kind 'unwaive' : the capacity limit holds again on that date, whatever a
--                    report before this row lifted.
--
-- A row written by a report (a check-in or a change_tasks call) names it in
-- daily_log_id: undoing or deleting that report takes its rows out of play,
-- exactly as a capacity waiver kept on the report does. A row the student
-- writes from the week page names no report and stands until a newer row.
-- =============================================================================

create table public.day_capacity_changes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  day          date not null,
  kind         text not null check (kind in ('budget', 'unwaive')),
  minutes      integer check (minutes is null or minutes between 0 and 600),
  daily_log_id uuid references public.daily_logs (id) on delete cascade,
  created_at   timestamptz not null default clock_timestamp(),
  constraint day_capacity_changes_unwaive_has_no_minutes check (kind = 'budget' or minutes is null)
);

comment on table public.day_capacity_changes is
  'Per-date study budgets ("17–20 Aralık 60 dk") and waivers taken back. Newest row per day and kind wins; rows of an undone report do not count.';
comment on column public.day_capacity_changes.minutes is
  'kind budget: minutes the student has that day (0–600); null = back to the weekday''s usual number. Always null for unwaive.';
comment on column public.day_capacity_changes.daily_log_id is
  'The report that wrote the row; null when the student set it on the week page. An undone report''s rows are ignored.';

create index day_capacity_changes_user_day_idx on public.day_capacity_changes (user_id, day, created_at desc);
create index day_capacity_changes_daily_log_idx on public.day_capacity_changes (daily_log_id)
  where daily_log_id is not null;

alter table public.day_capacity_changes enable row level security;
revoke all on public.day_capacity_changes from anon, authenticated;
-- The week page writes a budget for a day; it never names a report.
grant select, insert (day, kind, minutes) on public.day_capacity_changes to authenticated;

create policy "day_capacity_changes_select_own" on public.day_capacity_changes
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "day_capacity_changes_insert_own" on public.day_capacity_changes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and daily_log_id is null);
