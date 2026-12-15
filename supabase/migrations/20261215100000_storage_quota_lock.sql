-- =============================================================================
-- Security R-07: storage quotas count real bytes, one upload at a time.
--
-- Before: each bucket's upload policy read the folder's size with a STABLE
-- function, so two uploads sent together both saw the old total and both got
-- in; checkin-attachments and syllabi had no total at all.
--
-- Now one VOLATILE function takes a per-student, per-bucket advisory lock for
-- the rest of the insert's transaction, then sums storage's own measured
-- sizes (metadata->>'size'), never a size the client declared. Uploads that
-- arrive together wait for each other and the second sees the first. As
-- before, a folder under its limit takes one more file (at most the bucket's
-- per-file limit over), then nothing.
--
-- New totals (reversible defaults, recorded in the security table):
--   checkin-attachments 200 MB, syllabi 200 MB.
-- Unchanged: attachments 1 GB, automation 500 MB, assistant-files 100 MB.
-- =============================================================================

/** Bytes a student's folder in one bucket holds, as storage measured them. Service role only. */
create or replace function public.storage_bytes_used(p_bucket text, p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint
    from storage.objects o
   where o.bucket_id = p_bucket
     and o.name like p_user::text || '/%'
$$;

revoke execute on function public.storage_bytes_used(text, uuid) from public, anon, authenticated;

/**
 * Whether the caller's folder in a bucket is still under its limit, asked
 * under a lock that holds until the upload's transaction ends.
 */
create or replace function public.storage_quota_ok(p_bucket text, p_limit bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('storage-quota:' || p_bucket || ':' || v_user::text, 0));
  return public.storage_bytes_used(p_bucket, v_user) < p_limit;
end;
$$;

revoke execute on function public.storage_quota_ok(text, bigint) from public, anon;
grant execute on function public.storage_quota_ok(text, bigint) to authenticated;

drop policy if exists "attachment_files_insert_own" on storage.objects;
create policy "attachment_files_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.storage_quota_ok('attachments', 1073741824)  -- 1 GB
  );

drop policy if exists "automation_files_insert_own" on storage.objects;
create policy "automation_files_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'automation'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] = 'inputs'
    and public.storage_quota_ok('automation', 524288000)  -- 500 MB
  );

drop policy if exists "assistant_files_storage_insert_own" on storage.objects;
create policy "assistant_files_storage_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'assistant-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.storage_quota_ok('assistant-files', 104857600)  -- 100 MB
  );

drop policy if exists "checkin_attachments_insert_own" on storage.objects;
create policy "checkin_attachments_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'checkin-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.storage_quota_ok('checkin-attachments', 209715200)  -- 200 MB
  );

drop policy if exists "syllabi_insert_own" on storage.objects;
create policy "syllabi_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'syllabi'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.storage_quota_ok('syllabi', 209715200)  -- 200 MB
  );
