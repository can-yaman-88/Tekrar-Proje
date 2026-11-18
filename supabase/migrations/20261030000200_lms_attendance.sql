-- ============================================================================
-- Okul radarı: attendance sessions on or off.
--
-- Moodle's attendance activity puts a calendar entry in for every lesson
-- ("Attendance", "Yoklama"). The radar has nothing to plan for them, so by
-- default it leaves them out: lms-sync drops them before the model reads
-- anything, and the app hides the ones already waiting. The student can turn
-- them back on from the Radar page.
--
--   lms_links.show_attendance   false (default) = attendance sessions are left
--                               out. The one column the student may change on
--                               their own connection row.
-- ============================================================================

alter table public.lms_links
  add column show_attendance boolean not null default false;

comment on column public.lms_links.show_attendance is
  'Okul radarı: show attendance sessions (Moodle "Attendance" / "Yoklama" calendar entries). Off by default; the student flips it on the Radar page.';

-- Everything else on the row stays the lms-sync function's to write.
create policy "lms_links_update_own" on public.lms_links
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant update (show_attendance) on public.lms_links to authenticated;
