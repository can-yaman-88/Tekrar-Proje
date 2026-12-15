-- Security report R-18 (CWE-915): columns the server owns could be written
-- from the browser.
--
-- profiles: authenticated held UPDATE on the whole table, so a student could
-- set llm_key_hint / llm_key_set_at (the "key saved" marker), the push
-- job's review_push_sent_on, or created_at. UPDATE is now granted column by
-- column; the server-owned columns are left out. They are written by
-- security-definer functions and the service role, which these grants do
-- not touch.
-- A NEW profiles column the browser should edit needs its own
-- "grant update (col) on public.profiles to authenticated".
revoke update on public.profiles from anon, authenticated;
grant update (
  auto_save_exams,
  auto_weekly_plan,
  blocked_weekdays,
  boox_page_size,
  capacity_overrides,
  card_new_per_day,
  cards_from_mistakes,
  day_window_end,
  day_window_start,
  display_name,
  hidden_modules,
  llm_effort,
  llm_model,
  outside_dismiss_expired,
  outside_log_days,
  quiz_settings,
  review_push_hour,
  setup_guide,
  timezone
) on public.profiles to authenticated;

-- daily_logs / syllabus_uploads: the insert policies already pinned status,
-- summary, model and processed_at; the columns added since (results, undo
-- markers, capacity waivers, the actor) were left open. A browser insert is
-- now a bare pending request; the Edge Functions fill the rest with the
-- service role.
drop policy if exists "daily_logs_insert_own_pending" on public.daily_logs;
create policy "daily_logs_insert_own_pending" on public.daily_logs
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and summary is null
    and llm_model is null
    and processed_at is null
    and error_message is null
    and result is null
    and reverted_at is null
    and previous_blocked_weekdays is null
    and capacity_free_from is null
    and capacity_free_until is null
    and actor = 'student'
  );

drop policy if exists "syllabus_uploads_insert_own_pending" on public.syllabus_uploads;
create policy "syllabus_uploads_insert_own_pending" on public.syllabus_uploads
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and course_id is null
    and llm_model is null
    and processed_at is null
    and error_message is null
  );
