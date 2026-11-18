-- =============================================================================
-- "Kapasiteyi aşabilirsin": a report can lift the capacity limit for a day or
-- a stretch of days.
--
-- "/bugüne diferansiyel görevleri ekle. Kapasiteyi aşabilirsin." asked for two
-- quizzes on a full day. The model moved them; the repair that keeps days
-- within their minutes moved them back off — one to tomorrow, one to
-- Saturday — and the answer still said they were on today.
--
-- The lifted stretch is kept on the report that lifted it, so a later report
-- on the same days honours it too — and undoing or deleting that report gives
-- the limit back, with nothing else to clean up. Only reports that succeeded
-- and were not undone count.
-- =============================================================================

alter table public.daily_logs
  add column capacity_free_from  date,
  add column capacity_free_until date,
  add constraint daily_logs_capacity_free_check check (
    (capacity_free_from is null and capacity_free_until is null)
    or (capacity_free_from is not null and capacity_free_until is not null
        and capacity_free_until >= capacity_free_from
        and capacity_free_until - capacity_free_from <= 31)
  );

comment on column public.daily_logs.capacity_free_from is
  'First day this report let go over capacity ("kapasiteyi aşabilirsin"); null when it lifted nothing.';
comment on column public.daily_logs.capacity_free_until is
  'Last day of that stretch, inclusive.';

create index daily_logs_capacity_free_idx on public.daily_logs (user_id, capacity_free_until)
  where capacity_free_until is not null;
