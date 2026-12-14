-- =============================================================================
-- Geri bildirim: "Bir şey mi ters gitti?"
--
-- A student writes a short note from the account menu; the page they were on
-- comes with it. Whoever runs this Tekrar reads the notes in the Supabase
-- dashboard (Table Editor → feedback), as the owner. A student sees only
-- their own notes (they come with "Verilerimi indir"), cannot change them
-- once sent, and they go with the account when it is closed.
-- =============================================================================

create table public.feedback (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message    text not null check (char_length(btrim(message)) between 3 and 2000),
  page       text check (char_length(page) <= 200),
  created_at timestamptz not null default now()
);

comment on table public.feedback is
  'Short notes students send from "Bir şey mi ters gitti?", with the page they were on. Read by the owner in the dashboard.';

create index feedback_created_at_idx on public.feedback (created_at desc);
create index feedback_user_id_idx on public.feedback (user_id);

alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
grant select, insert (message, page) on public.feedback to authenticated;

create policy "feedback_insert_own" on public.feedback
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "feedback_select_own" on public.feedback
  for select to authenticated
  using (user_id = (select auth.uid()));
