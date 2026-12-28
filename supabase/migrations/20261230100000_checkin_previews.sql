-- ============================================================================
-- A check-in with files waits for the student's yes (security R-09)
--
-- What a file says is read by the model like the report itself, so a PDF
-- somebody else wrote could ask for changes the student never wanted. Such a
-- report is now read first and applied after: the list of changes is kept
-- here, with what the model read (extraction), until the student approves it.
-- Applying it asks the model nothing again, so what runs is what was shown.
--
-- One row per waiting report, written by the daily-checkin function. The
-- student reads the list (preview) of their own; the report's own row
-- (daily_logs) stays 'pending' meanwhile, and deleting it deletes this too.
-- An app that does not ask for the list (the phone's current version) gets
-- its report applied at once, as before.
-- ============================================================================
create table public.checkin_previews (
  daily_log_id  uuid primary key,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  -- The model that read the report, for the log once it is applied.
  llm_model     text not null,
  -- CheckinExtraction with real ids: what the planner works from.
  extraction    jsonb not null,
  -- CheckinPreview: what the student is shown.
  preview       jsonb not null,
  created_at    timestamptz not null default now(),

  constraint checkin_previews_log_fk
    foreign key (daily_log_id, user_id) references public.daily_logs (id, user_id) on delete cascade,
  constraint checkin_previews_model_length check (char_length(llm_model) between 1 and 200),
  constraint checkin_previews_shape check (
    jsonb_typeof(extraction) = 'object' and octet_length(extraction::text) <= 524288
    and jsonb_typeof(preview) = 'object' and octet_length(preview::text) <= 262144
  )
);

comment on table public.checkin_previews is
  'Reports with files that wait for the student''s approval: the changes shown, and what the model read. Written by daily-checkin.';

create index checkin_previews_user_idx on public.checkin_previews (user_id, created_at desc);

alter table public.checkin_previews enable row level security;
revoke all on table public.checkin_previews from anon, authenticated;
grant select (daily_log_id, user_id, preview, created_at) on public.checkin_previews to authenticated;

create policy "checkin_previews_select_own" on public.checkin_previews
  for select to authenticated using ((select auth.uid()) = user_id);
