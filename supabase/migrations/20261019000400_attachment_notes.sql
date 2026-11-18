-- =============================================================================
-- A file's own page (web: /files/:id) keeps the student's note on it, as a
-- task keeps its notes: what the file is for, where they got stuck in it.
--
--   attachments.note   free text, up to 4000 characters; null when empty.
--
-- The student's own words, like the name and the kind: attachments_prepare
-- lets them change it (it guards only the file itself and where it came
-- from). Nothing else reads it yet; the mobile app ignores the column.
-- =============================================================================

alter table public.attachments
  add column note text;

alter table public.attachments
  add constraint attachments_note_length check (note is null or char_length(note) <= 4000);

comment on column public.attachments.note is
  'The student''s note on the file (web file page); null when empty.';
