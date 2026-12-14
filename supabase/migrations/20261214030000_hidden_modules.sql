-- Modül kapatma (menü): the parts of Tekrar a student does not use, hidden
-- from their menu and pages. Only what the student sees changes: the server
-- still runs everything for them (the nightly review tasks, reminders,
-- planners and the outside AI's tools). Respecting a hidden module on the
-- server too is planned for after finals.
--
-- An empty list means everything shows, so every account, the owner's
-- included, looks exactly as before. A new module is visible to all until a
-- student hides it; to add one, extend the list in the check below and in
-- web/src/shared/config/modules.ts.

alter table public.profiles
  add column hidden_modules text[] not null default '{}'
    constraint profiles_hidden_modules_check check (
      hidden_modules <@ array[
        'outside_assistant', 'notes', 'cards', 'note_automation', 'mas',
        'exam_analysis', 'study_time', 'notebook', 'review_radar'
      ]::text[]
    );

comment on column public.profiles.hidden_modules is
  'Modules the student hid from the web menu and pages (display only; the server still runs them).';

grant update (hidden_modules) on public.profiles to authenticated;
