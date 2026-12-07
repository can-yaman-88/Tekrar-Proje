-- Faz 3a · Ölçme, Hata Defteri, BOOX Düzeni ve Görüntülü Dosya Okuma
-- (SARTNAME 3.1, 3.2, 3.3, 3.4, 3.6; TASARIM Bölüm C & D Faz 3a)
--
-- 1. profiles.boox_page_size (A4 default | A5 | Letter) + column UPDATE grant (3.2)
-- 2. attachments.structured_doc jsonb for structured mock exams/worksheets (3.1)
-- 3. study_attempts (A<8hex> + tombstone) & study_attempt_items (3.3)
-- 4. topic_mistakes (tags, occurrences, reopened_count, last_seen_at) + mistake_evidences
--    with AFTER INSERT touch/reopen trigger + updated change_events_on_mistakes() (3.4)

-- ===========================================================================
-- 1. BOOX page size preference on profiles (3.2)
-- ===========================================================================
alter table public.profiles
  add column if not exists boox_page_size text not null default 'A4';

alter table public.profiles
  drop constraint if exists profiles_boox_page_size_check,
  add constraint profiles_boox_page_size_check check (
    boox_page_size in ('A4', 'A5', 'Letter')
  );

comment on column public.profiles.boox_page_size is
  'Preferred page size for BOOX e-ink PDF layout (A4, A5, Letter). Defaults to A4.';

-- Grant UPDATE on the new setting column only (preserves column-level profile guards).
grant update (boox_page_size) on public.profiles to authenticated;

-- ===========================================================================
-- 2. Structured study material metadata on attachments (3.1)
-- ===========================================================================
alter table public.attachments
  add column if not exists structured_doc jsonb;

alter table public.attachments
  drop constraint if exists attachments_structured_doc_shape,
  add constraint attachments_structured_doc_shape check (
    structured_doc is null
    or (
      jsonb_typeof(structured_doc) = 'object'
      and octet_length(structured_doc::text) <= 524288
    )
  );

comment on column public.attachments.structured_doc is
  'Structured study material metadata (kind, topics, questions[], pointTotal, layout) persisted alongside rendered PDFs for read_document (3.1).';

-- ===========================================================================
-- 3. Scored attempts: study_attempts (A<8hex>) & study_attempt_items (3.3)
-- ===========================================================================
create table public.study_attempts (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  source_kind          text not null,
  source_message_id    uuid,
  source_attachment_id uuid,
  exam_id              uuid,
  task_id              uuid,
  title                text not null,
  attempted_on         date not null,
  points_got           numeric(8,2) not null default 0,
  points_max           numeric(8,2) not null default 0,
  points_in_scope_max  numeric(8,2) not null default 0,
  summary              jsonb not null default '{}'::jsonb,
  actor                text not null default 'claude_chat',
  created_at           timestamptz not null default now(),

  constraint study_attempts_id_user_key unique (id, user_id),
  constraint study_attempts_source_kind_check check (
    source_kind in ('document', 'file', 'exam', 'manual')
  ),
  constraint study_attempts_title_length check (
    char_length(btrim(title)) between 1 and 200
  ),
  constraint study_attempts_points_nonneg check (
    points_got >= 0 and points_max >= 0 and points_in_scope_max >= 0
  ),
  constraint study_attempts_scope_within_max check (
    points_in_scope_max <= points_max
  ),
  constraint study_attempts_summary_shape check (
    jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 65536
  ),
  constraint study_attempts_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  ),
  constraint study_attempts_source_message_fk foreign key (source_message_id, user_id)
    references public.assistant_messages (id, user_id) on delete set null (source_message_id),
  constraint study_attempts_source_attachment_fk foreign key (source_attachment_id, user_id)
    references public.attachments (id, user_id) on delete set null (source_attachment_id),
  constraint study_attempts_exam_fk foreign key (exam_id, user_id)
    references public.exams (id, user_id) on delete set null (exam_id),
  constraint study_attempts_task_fk foreign key (task_id, user_id)
    references public.tasks (id, user_id) on delete set null (task_id)
);

comment on table public.study_attempts is
  'Graded exam/worksheet attempts recorded by record_attempt (permanent handle A<8hex>).';

create index study_attempts_user_day_idx
  on public.study_attempts (user_id, attempted_on desc, created_at desc);
create index study_attempts_exam_idx
  on public.study_attempts (exam_id)
  where exam_id is not null;
create index study_attempts_task_idx
  on public.study_attempts (task_id)
  where task_id is not null;

alter table public.study_attempts enable row level security;
revoke all on table public.study_attempts from anon, authenticated;
grant select, insert, update, delete on public.study_attempts to authenticated;

create policy "study_attempts_select_own" on public.study_attempts
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "study_attempts_insert_own" on public.study_attempts
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "study_attempts_update_own" on public.study_attempts
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "study_attempts_delete_own" on public.study_attempts
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Permanent-handle tombstone on delete (A<8hex>, B.6).
create or replace function public.study_attempts_record_tombstone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deleted_code_tombstones (user_id, kind, hex8, deleted_at)
  values (old.user_id, 'A', left(replace(old.id::text, '-', ''), 8), now())
  on conflict (user_id, kind, hex8) do update
    set deleted_at = excluded.deleted_at;
  return old;
exception when others then
  return old;
end;
$$;

create trigger study_attempts_record_tombstone
  after delete on public.study_attempts
  for each row execute function public.study_attempts_record_tombstone();

revoke all on function public.study_attempts_record_tombstone() from public, anon, authenticated;

create table public.study_attempt_items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  attempt_id     uuid not null,
  position       integer not null default 0,
  question       text not null,
  part           text,
  topic_id       uuid,
  pattern_code   text,
  max_points     numeric(8,2) not null,
  points         numeric(8,2) not null,
  status         text not null,
  follow_through boolean not null default false,
  tags           text[] not null default '{}',
  note           text,
  created_at     timestamptz not null default now(),

  constraint study_attempt_items_position_range check (position between 0 and 500),
  constraint study_attempt_items_question_length check (char_length(btrim(question)) between 1 and 80),
  constraint study_attempt_items_part_length check (part is null or char_length(btrim(part)) between 1 and 40),
  constraint study_attempt_items_pattern_code_length check (
    pattern_code is null or char_length(btrim(pattern_code)) between 1 and 40
  ),
  constraint study_attempt_items_points_valid check (
    max_points >= 0 and points >= 0 and points <= max_points
  ),
  constraint study_attempt_items_status_check check (
    status in ('correct', 'partial', 'wrong', 'blank', 'out_of_scope')
  ),
  constraint study_attempt_items_tags_valid check (
    tags <@ array['C', 'M', 'S', 'T', 'A']::text[]
    and coalesce(array_length(tags, 1), 0) <= 5
  ),
  constraint study_attempt_items_note_length check (
    note is null or char_length(note) <= 1000
  ),
  constraint study_attempt_items_attempt_fk foreign key (attempt_id, user_id)
    references public.study_attempts (id, user_id) on delete cascade,
  constraint study_attempt_items_topic_fk foreign key (topic_id, user_id)
    references public.topics (id, user_id) on delete set null (topic_id)
);

comment on table public.study_attempt_items is
  'Per-question / per-step scoring rows of a study_attempts entry, with C/M/S/T/A error tags and optional pattern_code (O… validated in Faz 3b).';

create index study_attempt_items_attempt_idx
  on public.study_attempt_items (attempt_id, position);
create index study_attempt_items_user_created_idx
  on public.study_attempt_items (user_id, created_at desc);
create index study_attempt_items_topic_idx
  on public.study_attempt_items (user_id, topic_id)
  where topic_id is not null;

alter table public.study_attempt_items enable row level security;
revoke all on table public.study_attempt_items from anon, authenticated;
grant select, insert, update, delete on public.study_attempt_items to authenticated;

create policy "study_attempt_items_select_own" on public.study_attempt_items
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "study_attempt_items_insert_own" on public.study_attempt_items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "study_attempt_items_update_own" on public.study_attempt_items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "study_attempt_items_delete_own" on public.study_attempt_items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ===========================================================================
-- 4. Mistake book enrichment: tags, occurrences, reopened_count, evidences (3.4)
-- ===========================================================================
alter table public.topic_mistakes
  add column if not exists tags text[] not null default '{}',
  add column if not exists occurrences integer not null default 1,
  add column if not exists reopened_count integer not null default 0,
  add column if not exists last_seen_at timestamptz not null default now();

update public.topic_mistakes
   set last_seen_at = created_at
 where last_seen_at > created_at + interval '1 second';

alter table public.topic_mistakes
  drop constraint if exists topic_mistakes_tags_valid,
  add constraint topic_mistakes_tags_valid check (
    tags <@ array['C', 'M', 'S', 'T', 'A']::text[]
    and coalesce(array_length(tags, 1), 0) <= 5
  ),
  drop constraint if exists topic_mistakes_occurrences_positive,
  add constraint topic_mistakes_occurrences_positive check (
    occurrences >= 1 and occurrences <= 10000
  ),
  drop constraint if exists topic_mistakes_reopened_nonneg,
  add constraint topic_mistakes_reopened_nonneg check (
    reopened_count >= 0 and reopened_count <= 10000
  );

comment on column public.topic_mistakes.tags is
  'Error taxonomy tags: C (kavram), M (yöntem), S (işaret/birim), T (okuma/ihmal), A (hesap).';
comment on column public.topic_mistakes.occurrences is
  'How many times this mistake has been observed (1 initially; incremented by mistake_evidences).';
comment on column public.topic_mistakes.reopened_count is
  'How many times a resolved mistake came back via new evidence ("Geri döndü").';
comment on column public.topic_mistakes.last_seen_at is
  'Timestamp of the most recent occurrence/evidence for this mistake.';

grant update (tags, occurrences, reopened_count, last_seen_at) on public.topic_mistakes to authenticated;

create table public.mistake_evidences (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  mistake_id  uuid not null,
  note        text not null,
  task_id     uuid,
  attempt_id  uuid,
  happened_on date not null default current_date,
  created_at  timestamptz not null default now(),

  constraint mistake_evidences_note_length check (
    char_length(btrim(note)) between 1 and 600
  ),
  constraint mistake_evidences_mistake_fk foreign key (mistake_id, user_id)
    references public.topic_mistakes (id, user_id) on delete cascade,
  constraint mistake_evidences_task_fk foreign key (task_id, user_id)
    references public.tasks (id, user_id) on delete set null (task_id),
  constraint mistake_evidences_attempt_fk foreign key (attempt_id, user_id)
    references public.study_attempts (id, user_id) on delete set null (attempt_id)
);

comment on table public.mistake_evidences is
  'Evidence rows attached to a topic_mistakes entry; inserting one bumps occurrences, updates last_seen_at, and reopens resolved mistakes.';

create index mistake_evidences_mistake_idx
  on public.mistake_evidences (user_id, mistake_id, created_at desc);
create index mistake_evidences_attempt_idx
  on public.mistake_evidences (attempt_id)
  where attempt_id is not null;

alter table public.mistake_evidences enable row level security;
revoke all on table public.mistake_evidences from anon, authenticated;
grant select, insert, delete on public.mistake_evidences to authenticated;

create policy "mistake_evidences_select_own" on public.mistake_evidences
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "mistake_evidences_insert_own" on public.mistake_evidences
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "mistake_evidences_delete_own" on public.mistake_evidences
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Inserting evidence atomically bumps occurrences, refreshes last_seen_at, and
-- reopens a resolved mistake (+reopened_count), firing change_events_on_mistakes.
create or replace function public.mistake_evidences_touch_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topic_mistakes
     set occurrences    = least(10000, occurrences + 1),
         reopened_count = case when resolved_at is not null then least(10000, reopened_count + 1) else reopened_count end,
         resolved_at    = null,
         last_seen_at   = greatest(last_seen_at, clock_timestamp())
   where id = new.mistake_id
     and user_id = new.user_id;
  return null;
end;
$$;

create trigger mistake_evidences_touch_mistake
  after insert on public.mistake_evidences
  for each row execute function public.mistake_evidences_touch_mistake();

revoke all on function public.mistake_evidences_touch_mistake() from public, anon, authenticated;

-- Redefine change_events_on_mistakes starting verbatim from 20261205000400_autonomous_claude.sql (lines 443-503):
-- also log occurrences increments, reopening, and tag updates as mistake_changed.
create or replace function public.change_events_on_mistakes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text;
begin
  if coalesce(current_setting('tekrar.suppress_event_trigger', true), '') = '1' then
    return null;
  end if;

  if tg_op = 'INSERT' then
    if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
       and new.source_daily_log_id is not null then
      select dl.actor into v_actor from public.daily_logs dl where dl.id = new.source_daily_log_id;
    end if;
    perform public.tekrar_log_change_event(
      new.user_id,
      'mistake_changed',
      'Hata eklendi: ' || left(new.body, 140),
      jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', new.id)),
      null,
      v_actor
    );
  elsif tg_op = 'DELETE' then
    perform public.tekrar_log_change_event(
      old.user_id,
      'mistake_changed',
      'Hata silindi: ' || left(old.body, 140),
      jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', old.id))
    );
  elsif tg_op = 'UPDATE' then
    if new.body is distinct from old.body
       or new.concept is distinct from old.concept
       or new.correction is distinct from old.correction
       or new.resolved_at is distinct from old.resolved_at
       or new.occurrences is distinct from old.occurrences
       or new.reopened_count is distinct from old.reopened_count
       or new.tags is distinct from old.tags then
      if nullif(btrim(coalesce(current_setting('tekrar.actor', true), '')), '') is null
         and new.resolved_by_daily_log_id is not null then
        select dl.actor into v_actor from public.daily_logs dl where dl.id = new.resolved_by_daily_log_id;
      end if;
      perform public.tekrar_log_change_event(
        new.user_id,
        'mistake_changed',
        case
          when new.resolved_at is not null and old.resolved_at is null then 'Hata çözüldü: ' || left(new.body, 140)
          when new.resolved_at is null and old.resolved_at is not null then 'Hata yeniden açıldı: ' || left(new.body, 140)
          when new.occurrences > old.occurrences then 'Hata tekrar etti (×' || new.occurrences::text || '): ' || left(new.body, 140)
          else 'Hata güncellendi: ' || left(new.body, 140)
        end,
        jsonb_build_array(jsonb_build_object('prefix', 'H', 'id', new.id)),
        null,
        v_actor
      );
    end if;
  end if;

  return null;
exception when others then
  return null;
end;
$$;

revoke all on function public.change_events_on_mistakes() from public, anon, authenticated;

-- ===========================================================================
-- 5. A deleted PDF takes its page previews with it (3.6)
-- ===========================================================================
-- Base: 20261004000000_attachments.sql, body verbatim plus the preview paths.
-- The web caches up to 30 page previews of a PDF at
-- `<user_id>/previews/<attachment id>/p<N>.jpg` (read_file's third layer); they
-- go to the same trash as the file. A page never rendered is simply not there,
-- and removing a missing object is not an error for the app's drainTrash.
create or replace function public.attachments_trash_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.kind = 'file' then
    insert into public.storage_trash (user_id, bucket, path)
    values (old.user_id, 'attachments', old.storage_path)
    on conflict (bucket, path) do nothing;

    if old.mime_type = 'application/pdf' then
      insert into public.storage_trash (user_id, bucket, path)
      select old.user_id, 'attachments', old.user_id::text || '/previews/' || old.id::text || '/p' || n::text || '.jpg'
        from generate_series(1, 30) as n
      on conflict (bucket, path) do nothing;
    end if;
  end if;
  return old;
end;
$$;
