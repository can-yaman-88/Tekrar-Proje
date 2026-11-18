-- =============================================================================
-- The assistant: conversations kept in groups, and answers that outlive the
-- worker that started them.
--
--   assistant_threads.folder  the group a conversation sits in, named by the
--                             student ("Termo vize", "Araştırmalar"); null is
--                             no group. A group is the name its conversations
--                             share: it appears when the first one moves in
--                             and is gone when the last one leaves. Whether a
--                             group is folded is the screen's own business.
--   assistant_turn_relays     an answer handed from one Edge Function worker
--                             to the next. A worker lives 150 s (400 s on a
--                             paid plan), and deep research followed by a
--                             written document takes longer than that. So an
--                             answer that needs more time hands on what it
--                             has so far — its tool results, the sources it
--                             found, where it is in its steps — and the next
--                             step starts on a fresh worker with a fresh
--                             clock. The row lives as long as the answer
--                             runs; only the Edge Function reads or writes it.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Groups.
-- ----------------------------------------------------------------------------
alter table public.assistant_threads add column folder text;

alter table public.assistant_threads add constraint assistant_threads_folder_length
  check (folder is null or (folder = btrim(folder) and char_length(folder) between 1 and 60));

comment on column public.assistant_threads.folder is
  'The group this conversation is kept in, as the student named it; null = no group.';

grant update (folder) on public.assistant_threads to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Relays.
-- ----------------------------------------------------------------------------
create table public.assistant_turn_relays (
  answer_id   uuid primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  -- Asked for by the next step: a continuation that does not carry it is not this answer's.
  token       uuid not null default gen_random_uuid(),
  -- Workers the answer has run on so far, the first one included.
  hops        integer not null default 1,
  state       jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint assistant_turn_relays_answer_fk foreign key (answer_id, user_id)
    references public.assistant_messages (id, user_id) on delete cascade,
  constraint assistant_turn_relays_hops_range check (hops between 1 and 100),
  constraint assistant_turn_relays_state_shape check (
    jsonb_typeof(state) = 'object' and octet_length(state::text) <= 2097152
  )
);

comment on table public.assistant_turn_relays is
  'An assistant answer between two Edge Function workers: what it has so far. Written and read by the Edge Function only.';

create index assistant_turn_relays_user_idx on public.assistant_turn_relays (user_id);

create trigger assistant_turn_relays_set_updated_at
  before update on public.assistant_turn_relays
  for each row execute function public.set_updated_at();

-- No policy: the app never sees a relay. The service role, which the Edge Function uses, is not bound by RLS.
alter table public.assistant_turn_relays enable row level security;
revoke all on table public.assistant_turn_relays from anon, authenticated;
