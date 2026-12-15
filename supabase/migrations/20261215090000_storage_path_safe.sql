-- =============================================================================
-- Security report R-04: a storage path a student writes into a row must not
-- climb out of their own folder. Edge Functions download these paths with the
-- service role, which ignores storage policies, and storage-js puts the path
-- into the URL unencoded: "<A>/../<B>/x.pdf" or "<A>/%2e%2e/<B>/x.pdf" would
-- reach another student's file or another bucket. The old checks only looked
-- at the prefix.
--
-- A safe path has no empty, "." or ".." part, no backslash, no "%" and no
-- control character. The app always writes "<user_id>/<random>.<ext>", so no
-- real row is affected. NOT VALID: rows already there are not re-checked
-- (none should fail, but a deploy must not stop on one); every new or changed
-- row is. The Edge Functions check the same thing before each download
-- (_shared/storage-path.ts).
-- =============================================================================

create or replace function public.storage_path_is_safe(p_path text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_path is not null
     and p_path !~ '(^|/)\.{0,2}(/|$)'
     and p_path !~ '[\\%]'
     and p_path !~ '[[:cntrl:]]'
$$;

comment on function public.storage_path_is_safe(text) is
  'R-04: no empty, "." or ".." segment, no backslash, no "%", no control character.';

alter table public.syllabus_uploads
  add constraint syllabus_uploads_path_safe check (public.storage_path_is_safe(storage_path)) not valid;

alter table public.daily_log_attachments
  add constraint daily_log_attachments_path_safe check (public.storage_path_is_safe(storage_path)) not valid;

alter table public.attachments
  add constraint attachments_path_safe check (storage_path is null or public.storage_path_is_safe(storage_path)) not valid;
