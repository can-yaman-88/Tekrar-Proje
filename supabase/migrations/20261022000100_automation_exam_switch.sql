-- =============================================================================
-- Not otomasyonu: the exam maker can be switched off.
--
-- Some students use the page only to clean their notes. With exam_enabled
-- off, the web hides the exam and prompt tabs and every "Sınav hazırla" way
-- in; nothing is lost — the prompt, the options and past exams stay, and
-- switching it on brings them back. Kept on the server, so the phone and the
-- computer show the same page.
-- =============================================================================

alter table public.automation_settings
  add column exam_enabled boolean not null default true;

comment on column public.automation_settings.exam_enabled is
  'Not otomasyonu''s exam maker shown on the web (Sınav and Sistem promptu tabs, "Sınav hazırla" links).';

grant insert (exam_enabled) on public.automation_settings to authenticated;
grant update (exam_enabled) on public.automation_settings to authenticated;
