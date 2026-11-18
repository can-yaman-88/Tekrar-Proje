-- =============================================================================
-- Not merkezi, stage 2 (web): a note's earlier versions.
--
--   note_snapshots   what a note said before it changed: its title and text,
--                    kept by the notes' own trigger — at most one every ten
--                    minutes while the student writes (the first save after a
--                    pause keeps how the note stood before it), always when
--                    something else rewrote it: a renamed note's title
--                    rewritten in the notes that link to it ("rename"), a
--                    version brought back ("restore"), the assistant's
--                    corrections the student accepted ("assistant"), tasks
--                    taken out of its lines ("tasks"). The newest 50 of a note
--                    are kept; an empty note leaves nothing.
--
--   restore_note_snapshot(id)          brings a version back (the note as it
--                                      stood is kept first, so it can be undone).
--   write_note_body(id, body, reason)  a change made for the student on their
--                                      word — it always leaves a version.
--
-- Why a change happens travels in the transaction's `tekrar.note_change`
-- setting; the student's own saves leave it empty ("edit").
-- The mobile app reads none of this.
-- =============================================================================

create table public.note_snapshots (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  note_id     uuid not null,
  title       text not null,
  body        text not null,
  -- edit: the student's writing · rename: a linked note was renamed · restore: an older version came back ·
  -- assistant: corrections accepted · tasks: tasks taken out of its lines
  reason      text not null default 'edit',
  created_at  timestamptz not null default now(),

  constraint note_snapshots_reason_check check (reason in ('edit', 'rename', 'restore', 'assistant', 'tasks')),
  constraint note_snapshots_note_fk
    foreign key (note_id, user_id) references public.notes (id, user_id) on delete cascade
);

comment on table public.note_snapshots is
  'Earlier versions of a note (web Not merkezi): kept by the notes'' trigger, newest 50 a note.';
comment on column public.note_snapshots.reason is
  'Why the note changed after this version: edit | rename | restore | assistant | tasks.';

create index note_snapshots_note_idx on public.note_snapshots (note_id, created_at desc);
create index note_snapshots_user_idx on public.note_snapshots (user_id);

alter table public.note_snapshots enable row level security;
revoke all on table public.note_snapshots from anon;
revoke all on table public.note_snapshots from authenticated;
-- Written only by the notes' trigger; the student reads them.
grant select on public.note_snapshots to authenticated;

create policy "note_snapshots_select_own" on public.note_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);

/** The newest versions a note keeps. */
create or replace function public.note_snapshot_limit()
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $$ select 50 $$;

/**
 * After a note's title or text changed: how it stood before is kept — at
 * most one every ten minutes while the student writes, always when the
 * change was made for them (rename, restore, assistant, tasks). An empty
 * note, or one that reads as its newest version already, leaves nothing.
 */
create or replace function public.notes_keep_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := coalesce(nullif(current_setting('tekrar.note_change', true), ''), 'edit');
  v_last   record;
begin
  if new.body is not distinct from old.body and new.title is not distinct from old.title then
    return null;
  end if;
  if btrim(old.body) = '' then
    return null;
  end if;
  if v_reason not in ('edit', 'rename', 'restore', 'assistant', 'tasks') then
    v_reason := 'edit';
  end if;

  select s.title, s.body, s.created_at into v_last
    from public.note_snapshots s
   where s.note_id = old.id
   order by s.created_at desc, s.id desc
   limit 1;
  if found then
    if v_last.body = old.body and v_last.title = old.title then
      return null;
    end if;
    if v_reason = 'edit' and v_last.created_at > clock_timestamp() - interval '10 minutes' then
      return null;
    end if;
  end if;

  -- The clock, not the transaction's start: one transaction may keep several (a rename, a restore).
  insert into public.note_snapshots (user_id, note_id, title, body, reason, created_at)
  values (old.user_id, old.id, old.title, old.body, v_reason, clock_timestamp());

  delete from public.note_snapshots
   where id in (
     select s.id from public.note_snapshots s
      where s.note_id = old.id
      order by s.created_at desc, s.id desc
     offset public.note_snapshot_limit()
   );
  return null;
end;
$$;

revoke execute on function public.notes_keep_snapshot() from public, anon, authenticated;

create trigger notes_keep_snapshot
  after update of title, body on public.notes
  for each row execute function public.notes_keep_snapshot();

-- ----------------------------------------------------------------------------
-- The rename rewrite leaves a version in every note it touches
-- (20261101000100's notes_sync_links, with the reason set around its update).
-- ----------------------------------------------------------------------------
create or replace function public.notes_sync_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source record;
  v_body   text;
  v_text   text;
  v_title  text;
  v_reason text;
begin
  if tg_op = 'INSERT' or new.body is distinct from old.body then
    perform public.refresh_note_links(new.id, new.user_id, new.body);
  end if;

  if tg_op = 'INSERT' or new.link_key is distinct from old.link_key then
    update public.note_links l
       set target_note_id = new.id
     where l.user_id = new.user_id
       and l.target_kind = 'note'
       and l.target_key = new.link_key
       and l.target_note_id is distinct from new.id
       and (
         l.target_note_id is null
         or exists (
           select 1 from public.notes x
            where x.id = l.target_note_id and (x.created_at, x.id) > (new.created_at, new.id)
         )
       );
  end if;

  if tg_op = 'UPDATE' and new.link_key is distinct from old.link_key then
    v_title := public.note_link_title(new.title);
    v_reason := coalesce(current_setting('tekrar.note_change', true), '');
    for v_source in
      select distinct n.id, n.body
        from public.note_links l
        join public.notes n on n.id = l.source_note_id
       where l.target_note_id = new.id
         and l.target_key = old.link_key
         and l.source_note_id <> new.id
    loop
      v_body := v_source.body;
      for v_text in
        select distinct m[1]
          from regexp_matches(v_body, '\[\[([^][|#]+)', 'g') m
         where public.note_link_key(m[1]) = old.link_key
      loop
        v_body := replace(v_body, '[[' || v_text || ']]', '[[' || v_title || ']]');
        v_body := replace(v_body, '[[' || v_text || '|', '[[' || v_title || '|');
        v_body := replace(v_body, '[[' || v_text || '#', '[[' || v_title || '#');
      end loop;
      if v_body is distinct from v_source.body then
        perform set_config('tekrar.note_change', 'rename', true);
        update public.notes set body = v_body where id = v_source.id;
        perform set_config('tekrar.note_change', v_reason, true);
      end if;
    end loop;

    -- What still says the old title (the note's own text, code) means the oldest note left of that title, or waits.
    update public.note_links l
       set target_note_id = (
         select n.id from public.notes n
          where n.user_id = new.user_id and n.link_key = l.target_key
          order by n.created_at, n.id
          limit 1
       )
     where l.target_note_id = new.id
       and l.target_key is distinct from new.link_key;
  end if;
  return null;
end;
$$;

revoke execute on function public.notes_sync_links() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Bringing a version back, and changes made on the student's word
-- ----------------------------------------------------------------------------
/**
 * Brings an earlier version of a note back: its text, and its title unless
 * the note is a day's (named by its day). The note as it stood is kept as a
 * version first, so this too can be undone. Returns the note's id.
 */
create or replace function public.restore_note_snapshot(p_snapshot_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_snap record;
  v_rows integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Giriş yapılmamış.' using errcode = '42501';
  end if;
  select s.note_id, s.title, s.body into v_snap
    from public.note_snapshots s
   where s.id = p_snapshot_id;
  if not found then
    raise exception 'Bu sürüm bulunamadı.' using errcode = 'P0002';
  end if;

  perform set_config('tekrar.note_change', 'restore', true);
  update public.notes n
     set body = v_snap.body,
         title = case when n.kind = 'daily' then n.title else v_snap.title end
   where n.id = v_snap.note_id;
  get diagnostics v_rows = row_count;
  perform set_config('tekrar.note_change', '', true);
  if v_rows = 0 then
    raise exception 'Not bulunamadı.' using errcode = 'P0002';
  end if;
  return v_snap.note_id;
end;
$$;

revoke execute on function public.restore_note_snapshot(uuid) from public, anon;
grant execute on function public.restore_note_snapshot(uuid) to authenticated;

/**
 * A note's text rewritten for the student, on their word — the assistant's
 * corrections they accepted, the tasks taken out of its lines. The text as it
 * stood is always kept as a version.
 */
create or replace function public.write_note_body(p_note_id uuid, p_body text, p_reason text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Giriş yapılmamış.' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('assistant', 'tasks') then
    raise exception 'Geçersiz değişiklik nedeni.' using errcode = '22023';
  end if;
  if p_body is null then
    raise exception 'Notun metni boş olamaz.' using errcode = '22023';
  end if;

  perform set_config('tekrar.note_change', p_reason, true);
  update public.notes set body = p_body where id = p_note_id;
  get diagnostics v_rows = row_count;
  perform set_config('tekrar.note_change', '', true);
  if v_rows = 0 then
    raise exception 'Not bulunamadı.' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.write_note_body(uuid, text, text) from public, anon;
grant execute on function public.write_note_body(uuid, text, text) to authenticated;
