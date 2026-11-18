-- =============================================================================
-- A student's attachment space grows from 300 MB to 1 GB.
--
-- The library (the web app's Dosyalar page) now keeps every lecture PDF, past
-- exam and photo of the term in one place; 300 MB filled up too soon. A file
-- is still at most 20 MB (the bucket's own limit), and a full folder still
-- takes the one file that crosses the line, then nothing more.
-- =============================================================================

drop policy if exists "attachment_files_insert_own" on storage.objects;

create policy "attachment_files_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.attachment_space_used() < 1073741824  -- 1 GB
  );
