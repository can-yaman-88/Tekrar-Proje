-- İleri bölümler yeni hesaplarda kapalı (plan 3): a student who opens Tekrar
-- for the first time sees the study planner, not every part of it. What is
-- off by default waits under Ayarlar › Kullandığın bölümler › Gelişmiş.
--
-- Only the column's DEFAULT changes, so only accounts opened from now on start
-- this way; every account there is today keeps its own list, untouched. As
-- before, hiding is display only: the server still runs a hidden part.
--
-- Radar leaves MAS: the school calendar on it is a student's own deadlines,
-- so it must not go away with the side projects. It becomes a part of its own,
-- and whoever had hidden MAS (and Radar with it) keeps it hidden.
-- The knowledge graph and whiteboards, the Focus Timer link and the Gmail
-- radar become parts too. Keep the lists in step with
-- web/src/shared/config/modules.ts (modules.test.ts compares them).

alter table public.profiles drop constraint profiles_hidden_modules_check;

alter table public.profiles
  add constraint profiles_hidden_modules_check check (
    hidden_modules <@ array[
      'outside_assistant', 'notes', 'note_graph', 'cards', 'note_automation', 'mas', 'radar', 'gmail_radar',
      'exam_analysis', 'study_time', 'notebook', 'review_radar', 'focus_timer'
    ]::text[]
  );

update public.profiles
   set hidden_modules = hidden_modules || array['radar']::text[]
 where 'mas' = any (hidden_modules);

alter table public.profiles
  alter column hidden_modules set default array[
    'outside_assistant', 'note_graph', 'note_automation', 'mas', 'gmail_radar', 'exam_analysis', 'focus_timer'
  ]::text[];

comment on column public.profiles.hidden_modules is
  'Modules hidden from the web menu and pages (display only; the server still runs them). A new account starts with the advanced ones hidden.';
