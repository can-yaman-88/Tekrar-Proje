-- =============================================================================
-- Kartlar: flashcards on the FSRS schedule (web app only).
--
-- A card comes out of the student's own work and stays tied to a topic:
--
--   source 'mistake'   every open mistake-book entry makes one, by trigger —
--                      "bu hatayı yapmamak için ne bilmen gerekiyordu?";
--   source 'quiz'      a question answered wrong on the assistant's canvas
--                      quiz (assistant-chat, service role);
--   source 'file' /    drafts the assistant writes from a file or from its
--   'chat'             own answer: status 'draft' until the student approves;
--   source 'manual'    typed in by the student (basic, cloze or a photo with
--                      parts hidden).
--
--   cards              the card and its FSRS state (state, due, stability,
--                      difficulty, reps, lapses…). The schedule is computed
--                      by the app (ts-fsrs) and written through
--                      record_card_review, never column by column.
--   card_reviews       one row per answer, with the state before it, so the
--                      newest answer of a card can be taken back.
--
-- Cards are not tasks: they take nothing from the day's capacity. What they
-- do touch: a topic whose learned cards keep failing gets its review brought
-- forward to tomorrow (record_card_review), and an entry's card answered
-- right on three different days says the entry may be closed.
-- =============================================================================

alter table public.profiles
  add column card_new_per_day smallint not null default 15;

alter table public.profiles
  add constraint profiles_card_new_per_day_range check (card_new_per_day between 0 and 200);

comment on column public.profiles.card_new_per_day is
  'New flashcards introduced per day at most (Kartlar); 0 = only reviews.';

-- ----------------------------------------------------------------------------
-- 1. Cards
-- ----------------------------------------------------------------------------
create table public.cards (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  topic_id        uuid,
  course_id       uuid,
  kind            text not null default 'basic',
  front           text not null default '',
  back            text not null default '',
  extra           text,
  cloze_index     smallint,
  group_id        uuid,
  image_path      text,
  image_masks     jsonb,
  mask_index      smallint,
  source          text not null default 'manual',
  source_key      text,
  mistake_id      uuid,
  attachment_id   uuid,
  message_id      uuid,
  status          text not null default 'active',
  state           smallint not null default 0,
  due             timestamptz not null default now(),
  stability       double precision not null default 0,
  difficulty      double precision not null default 0,
  elapsed_days    integer not null default 0,
  scheduled_days  integer not null default 0,
  learning_steps  integer not null default 0,
  reps            integer not null default 0,
  lapses          integer not null default 0,
  last_review     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint cards_id_user_key unique (id, user_id),
  constraint cards_kind_check check (kind in ('basic', 'cloze', 'mistake', 'image')),
  constraint cards_source_check check (source in ('manual', 'quiz', 'mistake', 'file', 'chat', 'assistant')),
  constraint cards_status_check check (status in ('draft', 'active', 'suspended')),
  constraint cards_front_length check (char_length(front) <= 4000),
  constraint cards_front_present check (kind = 'image' or char_length(btrim(front)) >= 1),
  constraint cards_back_length check (char_length(back) <= 8000),
  constraint cards_extra_length check (extra is null or char_length(extra) <= 4000),
  constraint cards_cloze_shape check (
    (kind = 'cloze') = (cloze_index is not null) and (cloze_index is null or cloze_index between 1 and 20)
  ),
  constraint cards_image_shape check (
    (kind = 'image') = (image_path is not null)
    and (kind <> 'image' or (jsonb_typeof(image_masks) = 'array' and mask_index is not null and mask_index between 0 and 49))
  ),
  constraint cards_image_path_owned check (image_path is null or image_path like user_id::text || '/cards/%'),
  constraint cards_source_key_length check (source_key is null or char_length(source_key) <= 200),
  constraint cards_state_range check (state between 0 and 3),
  constraint cards_stability_range check (stability >= 0 and stability <= 36500),
  constraint cards_difficulty_range check (difficulty >= 0 and difficulty <= 10),
  constraint cards_counts_range check (
    elapsed_days >= 0 and scheduled_days >= 0 and learning_steps >= 0 and reps >= 0 and lapses >= 0
  ),
  constraint cards_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete set null (topic_id),
  constraint cards_course_fk
    foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  constraint cards_mistake_fk
    foreign key (mistake_id, user_id) references public.topic_mistakes (id, user_id) on delete cascade,
  constraint cards_attachment_fk
    foreign key (attachment_id, user_id) references public.attachments (id, user_id) on delete set null (attachment_id),
  constraint cards_message_fk
    foreign key (message_id, user_id) references public.assistant_messages (id, user_id) on delete set null (message_id)
);

comment on table public.cards is
  'Flashcards (Kartlar) and their FSRS schedule. The schedule changes only through record_card_review, undo_card_review and reset_cards.';
comment on column public.cards.group_id is
  'Cards made from one note: the clozes of one text (c1, c2…), the hidden parts of one photo.';
comment on column public.cards.image_masks is
  'Photo cards: every hidden part of the photo, [{x, y, w, h, label}] as fractions of its size; mask_index is the one this card asks.';
comment on column public.cards.source_key is
  'What made the card, once: "mistake:<id>", "quiz:<message>:<question>". A second try to make it changes nothing.';

-- A plain unique index (NULL keys never clash), so an upsert can name it.
create unique index cards_source_key on public.cards (user_id, source_key);
create index cards_due_idx on public.cards (user_id, status, due);
create index cards_topic_idx on public.cards (topic_id) where topic_id is not null;
create index cards_course_idx on public.cards (course_id) where course_id is not null;
create index cards_group_idx on public.cards (group_id) where group_id is not null;
create index cards_mistake_idx on public.cards (mistake_id) where mistake_id is not null;
create index cards_attachment_idx on public.cards (attachment_id) where attachment_id is not null;
create index cards_message_idx on public.cards (message_id) where message_id is not null;

create trigger cards_set_updated_at
  before update on public.cards
  for each row execute function public.set_updated_at();

/** A card carries its topic's course; a new one is clean; the schedule is not the client's. */
create or replace function public.cards_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course uuid;
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.cards c where c.user_id = new.user_id) >= 20000 then
      raise exception 'En fazla 20 000 kart tutulabilir; eskilerden bazılarını sil.' using errcode = '23514';
    end if;
    new.front := btrim(new.front);
    new.back := btrim(new.back);
    new.extra := nullif(btrim(coalesce(new.extra, '')), '');
  elsif new.status = 'draft' and old.status <> 'draft' then
    raise exception 'Onaylanmış bir kart yeniden taslak yapılamaz.' using errcode = '23514';
  end if;

  if new.topic_id is not null then
    select t.course_id into v_course
      from public.topics t
     where t.id = new.topic_id and t.user_id = new.user_id;
    if not found then
      raise exception 'topic % not found', new.topic_id using errcode = '23503';
    end if;
    new.course_id := v_course;
  end if;
  return new;
end;
$$;

create trigger cards_prepare
  before insert or update on public.cards
  for each row execute function public.cards_prepare();

-- ----------------------------------------------------------------------------
-- 2. Reviews
-- ----------------------------------------------------------------------------
create table public.card_reviews (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  card_id            uuid not null,
  topic_id           uuid,
  rating             smallint not null,
  reviewed_at        timestamptz not null default now(),
  reviewed_on        date not null,
  duration_ms        integer,
  state_before       smallint not null,
  prior              jsonb not null,
  state              smallint not null,
  stability          double precision not null,
  difficulty         double precision not null,
  scheduled_days     integer not null,
  topic_pulled_from  date,
  topic_pulled_to    date,

  constraint card_reviews_rating_range check (rating between 1 and 4),
  constraint card_reviews_duration_range check (duration_ms is null or duration_ms between 0 and 3600000),
  constraint card_reviews_card_fk
    foreign key (card_id, user_id) references public.cards (id, user_id) on delete cascade,
  constraint card_reviews_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete set null (topic_id)
);

comment on table public.card_reviews is
  'Every answer given to a card: rating 1 Tekrar, 2 Zor, 3 İyi, 4 Kolay; `prior` is the schedule it replaced (undo puts it back).';
comment on column public.card_reviews.topic_pulled_from is
  'The topic review this answer brought forward: the day it was set for (from) and the day it went to (to); undo sets it back.';

create index card_reviews_user_day_idx on public.card_reviews (user_id, reviewed_on);
create index card_reviews_card_idx on public.card_reviews (card_id, reviewed_at desc);
create index card_reviews_topic_idx on public.card_reviews (topic_id, reviewed_on) where topic_id is not null;

-- ----------------------------------------------------------------------------
-- 3. Access: cards are the student's to write (not their schedule); reviews
--    only through the functions below.
-- ----------------------------------------------------------------------------
alter table public.cards enable row level security;
alter table public.card_reviews enable row level security;

revoke all on table public.cards, public.card_reviews from anon;
revoke all on table public.cards, public.card_reviews from authenticated;

grant select, delete on public.cards to authenticated;
grant insert (id, user_id, topic_id, kind, front, back, extra, cloze_index, group_id, image_path, image_masks, mask_index)
  on public.cards to authenticated;
grant update (topic_id, front, back, extra, status, image_masks)
  on public.cards to authenticated;
grant select on public.card_reviews to authenticated;

create policy "cards_select_own" on public.cards
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "cards_insert_own" on public.cards
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "cards_update_own" on public.cards
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "cards_delete_own" on public.cards
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "card_reviews_select_own" on public.card_reviews
  for select to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. An answer, written. The app computes the next schedule (FSRS) and sends
--    it; this checks its shape, keeps the old one for undo, and does what a
--    failing topic or a mastered mistake asks.
-- ----------------------------------------------------------------------------
create or replace function public.record_card_review(
  p_card_id        uuid,
  p_rating         smallint,
  p_reviewed_on    date,
  p_after          jsonb,
  p_duration_ms    integer default null,
  p_expected_reps  integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := auth.uid();
  v_card     public.cards%rowtype;
  v_today    date;
  v_on       date;
  v_state    smallint;
  v_due      timestamptz;
  v_stab     double precision;
  v_diff     double precision;
  v_elapsed  integer;
  v_sched    integer;
  v_steps    integer;
  v_reps     integer;
  v_lapses   integer;
  v_last     timestamptz;
  v_review   uuid;
  v_topic    record;
  v_total    integer;
  v_failed   integer;
  v_pulled   date;
  v_days     integer;
  v_ready    boolean := false;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_rating is null or p_rating not between 1 and 4 then
    raise exception 'rating must be between 1 and 4' using errcode = '22023';
  end if;
  if p_after is null or jsonb_typeof(p_after) <> 'object' then
    raise exception 'the next schedule is missing' using errcode = '22023';
  end if;

  select * into v_card from public.cards where id = p_card_id and user_id = v_user for update;
  if not found then
    raise exception 'card % not found', p_card_id using errcode = 'P0002';
  end if;
  if v_card.status <> 'active' then
    raise exception 'Bu kart tekrar sırasında değil.' using errcode = '22023';
  end if;
  if p_expected_reps is not null and v_card.reps <> p_expected_reps then
    raise exception 'Bu kart az önce başka bir yerde tekrar edildi.' using errcode = '40001';
  end if;

  begin
    v_state   := (p_after ->> 'state')::smallint;
    v_due     := (p_after ->> 'due')::timestamptz;
    v_stab    := (p_after ->> 'stability')::double precision;
    v_diff    := (p_after ->> 'difficulty')::double precision;
    v_elapsed := coalesce((p_after ->> 'elapsed_days')::integer, 0);
    v_sched   := (p_after ->> 'scheduled_days')::integer;
    v_steps   := coalesce((p_after ->> 'learning_steps')::integer, 0);
    v_reps    := (p_after ->> 'reps')::integer;
    v_lapses  := (p_after ->> 'lapses')::integer;
    v_last    := coalesce((p_after ->> 'last_review')::timestamptz, now());
  exception when others then
    raise exception 'the next schedule is malformed' using errcode = '22023';
  end;
  if v_state is null or v_due is null or v_stab is null or v_diff is null or v_sched is null
     or v_reps is null or v_lapses is null
     or v_state not between 0 and 3 or v_stab < 0 or v_stab > 36500 or v_diff < 0 or v_diff > 10
     or v_sched < 0 or v_reps < v_card.reps or v_lapses < v_card.lapses
     or v_due < now() - interval '1 day' or v_due > now() + interval '101 years' then
    raise exception 'the next schedule is out of range' using errcode = '22023';
  end if;

  v_today := public.user_today(v_user);
  v_on := least(v_today + 1, greatest(v_today - 1, coalesce(p_reviewed_on, v_today)));

  insert into public.card_reviews
    (user_id, card_id, topic_id, rating, reviewed_at, reviewed_on, duration_ms, state_before, prior,
     state, stability, difficulty, scheduled_days)
  values
    -- The clock, not the transaction's start: two answers in one transaction stay in order.
    (v_user, v_card.id, v_card.topic_id, p_rating, clock_timestamp(), v_on,
     case when p_duration_ms is null then null else least(3600000, greatest(0, p_duration_ms)) end,
     v_card.state,
     jsonb_build_object(
       'state', v_card.state, 'due', v_card.due, 'stability', v_card.stability,
       'difficulty', v_card.difficulty, 'elapsed_days', v_card.elapsed_days,
       'scheduled_days', v_card.scheduled_days, 'learning_steps', v_card.learning_steps,
       'reps', v_card.reps, 'lapses', v_card.lapses, 'last_review', v_card.last_review),
     v_state, v_stab, v_diff, v_sched)
  returning id into v_review;

  update public.cards
     set state = v_state, due = v_due, stability = v_stab, difficulty = v_diff,
         elapsed_days = greatest(0, v_elapsed), scheduled_days = v_sched,
         learning_steps = greatest(0, v_steps), reps = v_reps, lapses = v_lapses,
         last_review = v_last
   where id = v_card.id and user_id = v_user;

  -- Learned cards of a topic failing again and again (≥ 40 % "Tekrar" over
  -- the last two weeks, at least six answers): the topic's review comes
  -- tomorrow. Learning a new card means failing it; those do not count.
  if p_rating = 1 and v_card.topic_id is not null and v_card.state >= 2 then
    select tp.id, tp.next_review_on, tp.in_study_cycle into v_topic
      from public.topics tp
     where tp.id = v_card.topic_id and tp.user_id = v_user
       for update;
    if found and v_topic.in_study_cycle and v_topic.next_review_on is not null
       and v_topic.next_review_on > v_today + 1 then
      select count(*), count(*) filter (where r.rating = 1)
        into v_total, v_failed
        from public.card_reviews r
       where r.user_id = v_user
         and r.topic_id = v_card.topic_id
         and r.state_before >= 2
         and r.reviewed_on >= v_today - 13;
      if v_total >= 6 and v_failed * 10 >= v_total * 4 then
        v_pulled := v_topic.next_review_on;
        update public.topics set next_review_on = v_today + 1 where id = v_topic.id and user_id = v_user;
        update public.card_reviews set topic_pulled_from = v_pulled, topic_pulled_to = v_today + 1 where id = v_review;
      end if;
    end if;
  end if;

  -- A mistake's card answered right on three different days: the entry may be closed.
  if v_card.mistake_id is not null and p_rating >= 3 then
    select count(distinct r.reviewed_on) into v_days
      from public.card_reviews r
     where r.card_id = v_card.id and r.user_id = v_user and r.rating >= 3;
    v_ready := v_days >= 3 and exists (
      select 1 from public.topic_mistakes m
       where m.id = v_card.mistake_id and m.user_id = v_user and m.resolved_at is null
    );
  end if;

  return jsonb_build_object(
    'review_id', v_review,
    'topic_id', v_card.topic_id,
    'topic_pulled', v_pulled is not null,
    'mistake_id', v_card.mistake_id,
    'mistake_ready', v_ready
  );
end;
$$;

revoke execute on function public.record_card_review(uuid, smallint, date, jsonb, integer, integer) from public, anon;
grant execute on function public.record_card_review(uuid, smallint, date, jsonb, integer, integer) to authenticated;

/** "Geri al": the card's newest answer taken back, its schedule (and a review it brought forward) as before. */
create or replace function public.undo_card_review(p_review_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_review public.card_reviews%rowtype;
  v_before jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_review from public.card_reviews where id = p_review_id and user_id = v_user for update;
  if not found then
    raise exception 'review % not found', p_review_id using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.card_reviews r
     where r.card_id = v_review.card_id and r.user_id = v_user
       and (r.reviewed_at, r.id) > (v_review.reviewed_at, v_review.id)
  ) then
    raise exception 'Yalnızca kartın son cevabı geri alınabilir.' using errcode = '22023';
  end if;

  v_before := v_review.prior;
  update public.cards
     set state          = (v_before ->> 'state')::smallint,
         due            = (v_before ->> 'due')::timestamptz,
         stability      = (v_before ->> 'stability')::double precision,
         difficulty     = (v_before ->> 'difficulty')::double precision,
         elapsed_days   = (v_before ->> 'elapsed_days')::integer,
         scheduled_days = (v_before ->> 'scheduled_days')::integer,
         learning_steps = (v_before ->> 'learning_steps')::integer,
         reps           = (v_before ->> 'reps')::integer,
         lapses         = (v_before ->> 'lapses')::integer,
         last_review    = (v_before ->> 'last_review')::timestamptz
   where id = v_review.card_id and user_id = v_user;

  -- The review it brought forward goes back, unless something else moved it since.
  if v_review.topic_pulled_from is not null and v_review.topic_id is not null then
    update public.topics
       set next_review_on = v_review.topic_pulled_from
     where id = v_review.topic_id and user_id = v_user
       and next_review_on = v_review.topic_pulled_to;
  end if;

  delete from public.card_reviews where id = v_review.id;
  return jsonb_build_object('card_id', v_review.card_id, 'review_id', v_review.id);
end;
$$;

revoke execute on function public.undo_card_review(uuid) from public, anon;
grant execute on function public.undo_card_review(uuid) to authenticated;

/** "Baştan öğren": the cards are new again; their answers stay in the history. */
create or replace function public.reset_cards(p_card_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_card_ids is null or cardinality(p_card_ids) = 0 then
    return 0;
  end if;
  if cardinality(p_card_ids) > 5000 then
    raise exception 'too many cards at once' using errcode = '22023';
  end if;
  update public.cards
     set state = 0, due = now(), stability = 0, difficulty = 0, elapsed_days = 0,
         scheduled_days = 0, learning_steps = 0, reps = 0, lapses = 0, last_review = null
   where user_id = v_user and id = any (p_card_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.reset_cards(uuid[]) from public, anon;
grant execute on function public.reset_cards(uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. The mistake book makes cards: every new entry one, and the open entries
--    of today. The card follows the entry's words while the student has not
--    rewritten it.
-- ----------------------------------------------------------------------------
create or replace function public.cards_from_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id)
  values (new.user_id, new.topic_id, 'mistake', left(new.body, 4000), left(coalesce(new.concept, ''), 8000),
          'mistake', 'mistake:' || new.id::text, new.id)
  on conflict (user_id, source_key) do nothing;
  return new;
end;
$$;

create trigger topic_mistakes_make_card
  after insert on public.topic_mistakes
  for each row execute function public.cards_from_mistake();

create or replace function public.cards_follow_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.cards c
     set front    = case when c.front = btrim(left(old.body, 4000)) then btrim(left(new.body, 4000)) else c.front end,
         back     = case when c.back = btrim(left(coalesce(old.concept, ''), 8000)) then btrim(left(coalesce(new.concept, ''), 8000)) else c.back end,
         topic_id = case when c.topic_id is not distinct from old.topic_id then new.topic_id else c.topic_id end
   where c.mistake_id = new.id and c.user_id = new.user_id;
  return new;
end;
$$;

create trigger topic_mistakes_card_follows
  after update of body, concept, topic_id on public.topic_mistakes
  for each row
  when (old.body is distinct from new.body
        or old.concept is distinct from new.concept
        or old.topic_id is distinct from new.topic_id)
  execute function public.cards_follow_mistake();

revoke execute on function public.cards_from_mistake() from public, anon, authenticated;
revoke execute on function public.cards_follow_mistake() from public, anon, authenticated;

insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id, created_at)
select m.user_id, m.topic_id, 'mistake', left(m.body, 4000), left(coalesce(m.concept, ''), 8000),
       'mistake', 'mistake:' || m.id::text, m.id, m.created_at
  from public.topic_mistakes m
 where m.resolved_at is null
   and char_length(btrim(m.body)) >= 1
on conflict (user_id, source_key) do nothing;
