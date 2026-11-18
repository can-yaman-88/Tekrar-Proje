-- =============================================================================
-- Kartlar, the engineering way: five kinds of question, written by a model
-- from what went wrong, repaired from the session, leeches counted here.
--
-- 1. cards.card_type — what a card asks, when a writer (or the student) says:
--      first_step       a problem; "which method, and the first equation?"
--      cloze_boundary   a formula's critical term, or the condition it holds
--                       under, hidden as {{c1::…}} (kind 'cloze')
--      sanity_check     a limit or a unit: "what does the system do as t → ∞?"
--      trap_correction  the trap a concrete mistake fell into; the rule behind
--      quiz_variant     a quiz question answered wrong, open-ended, its
--                       numbers changed — the twin, not the copy
--    null: a card from before, or a plain fact card.
--    cards.student_note — the student's own words behind a card (the
--    mistake-book sentence), shown on its back as "Senin notun".
--
-- 2. The mistake book no longer makes a card by trigger. "İntegralde
--    zorlandım" in front and "İntegral" behind was the card nobody could
--    use; a card needs a model to turn a concrete slip into a question. So
--    with "Otomatik kart" on, an entry with its correction is marked
--    waiting (topic_mistakes.card_pending_since) and the card-writer
--    function writes it — or judges it too vague (card_eligible = false) and
--    writes nothing. An entry that gets a card is card_eligible = true. A
--    vague entry rewritten is judged again.
--
-- 3. cards.lapses is counted here, not by the app: a "Tekrar" answer is a
--    lapse once per card and day, except on the day a new card is first
--    met (learning one means failing it). record_card_review returns it, so
--    the session can say "Bu kartta 3. kez takıldın".
--
-- 4. replace_card — "AI ile yeniden yaz" / "İkiye böl": a card takes the new
--    words in place (same id, its history kept) and starts afresh; a split's
--    second card is added beside it.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. What a card asks
-- ----------------------------------------------------------------------------
alter table public.cards
  add column card_type text,
  add column student_note text;

alter table public.cards
  add constraint cards_card_type_check check (
    card_type is null
    or card_type in ('first_step', 'cloze_boundary', 'sanity_check', 'trap_correction', 'quiz_variant')
  ),
  -- A boundary card is a cloze; the others are question and answer; photos have no type.
  add constraint cards_card_type_kind check (
    card_type is null
    or (kind in ('basic', 'cloze') and (kind = 'cloze') = (card_type = 'cloze_boundary'))
  ),
  add constraint cards_student_note_length check (
    student_note is null or char_length(btrim(student_note)) between 1 and 600
  );

comment on column public.cards.card_type is
  'Engineering card type: first_step, cloze_boundary (kind cloze), sanity_check, trap_correction, quiz_variant; null = a plain card.';
comment on column public.cards.student_note is
  'The student''s own words behind the card (a mistake-book sentence), shown on the back as "Senin notun".';
comment on column public.cards.lapses is
  'Times the card was failed ("Tekrar"), at most once a day and not on the day it was first met; counted by record_card_review.';

grant insert (card_type, student_note) on public.cards to authenticated;
grant update (card_type, student_note) on public.cards to authenticated;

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
  new.student_note := nullif(btrim(coalesce(new.student_note, '')), '');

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

-- ----------------------------------------------------------------------------
-- 2. The mistake book asks for a card; the card-writer function writes it
-- ----------------------------------------------------------------------------
alter table public.topic_mistakes
  add column card_eligible boolean,
  add column card_pending_since timestamptz;

comment on column public.topic_mistakes.card_eligible is
  'Kartlar: true once a card was written from the entry, false when the writer judged it too vague for one; null = not judged.';
comment on column public.topic_mistakes.card_pending_since is
  'Kartlar "Otomatik kart": the entry waits for the card-writer function since then; null = nothing asked.';

create index topic_mistakes_card_pending_idx
  on public.topic_mistakes (user_id, card_pending_since)
  where card_pending_since is not null;

-- An entry that has its card says so.
update public.topic_mistakes m
   set card_eligible = true
 where m.card_eligible is null
   and exists (select 1 from public.cards c where c.mistake_id = m.id and c.user_id = m.user_id);

-- Cards made by the old trigger keep the entry's words as the student's note.
update public.cards c
   set student_note = left(btrim(m.body), 600)
  from public.topic_mistakes m
 where c.mistake_id = m.id and c.user_id = m.user_id
   and c.student_note is null
   and char_length(btrim(m.body)) >= 1;

drop trigger if exists topic_mistakes_make_card on public.topic_mistakes;
drop trigger if exists topic_mistakes_make_card_on_correction on public.topic_mistakes;
drop function if exists public.cards_from_mistake();

/**
 * "Otomatik kart": an open entry with its correction, not judged yet and
 * without a card, waits for the writer. It asks when the entry is written,
 * when its correction is first written, and when a vague one is rewritten.
 */
create or replace function public.mistake_card_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.body is not distinct from new.body and old.correction is not distinct from new.correction then
      return new;
    end if;
    -- Rewritten after being judged too vague: judged again.
    if old.card_eligible is false and new.card_eligible is false then
      new.card_eligible := null;
    end if;
    if not (old.correction is null and new.correction is not null) and old.card_eligible is distinct from false then
      return new;
    end if;
  end if;

  if new.correction is null or new.resolved_at is not null
     or new.card_eligible is not null or new.card_pending_since is not null then
    return new;
  end if;
  if not coalesce((select p.cards_from_mistakes from public.profiles p where p.id = new.user_id), false) then
    return new;
  end if;
  if exists (select 1 from public.cards c where c.mistake_id = new.id and c.user_id = new.user_id) then
    return new;
  end if;
  new.card_pending_since := now();
  return new;
end;
$$;

create trigger topic_mistakes_card_request
  before insert or update of body, correction on public.topic_mistakes
  for each row execute function public.mistake_card_request();

/**
 * A card follows its entry: its topic, the student's note — and, for a card
 * from before the writer (the entry's words on its front), those words —
 * while the student has not rewritten it.
 */
create or replace function public.cards_follow_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.cards c
     set front        = case when c.front = btrim(left(old.body, 4000)) then btrim(left(new.body, 4000)) else c.front end,
         back         = case
                          when c.back = btrim(left(coalesce(old.correction, old.concept, ''), 8000))
                            then btrim(left(coalesce(new.correction, new.concept, ''), 8000))
                          else c.back
                        end,
         student_note = case
                          when c.student_note is not distinct from nullif(btrim(left(old.body, 600)), '')
                            then nullif(btrim(left(new.body, 600)), '')
                          else c.student_note
                        end,
         topic_id     = case when c.topic_id is not distinct from old.topic_id then new.topic_id else c.topic_id end
   where c.mistake_id = new.id and c.user_id = new.user_id;
  return new;
end;
$$;

revoke execute on function public.mistake_card_request() from public, anon, authenticated;
revoke execute on function public.cards_follow_mistake() from public, anon, authenticated;

comment on column public.profiles.cards_from_mistakes is
  'Kartlar "Otomatik kart": when true, every mistake-book entry with its correction waits for the card-writer '
  '(topic_mistakes.card_pending_since), and every wrong answer of a canvas quiz becomes an open-ended twin card. Off by default.';

-- ----------------------------------------------------------------------------
-- 3. An answer, written — lapses counted here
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
    v_last    := coalesce((p_after ->> 'last_review')::timestamptz, now());
  exception when others then
    raise exception 'the next schedule is malformed' using errcode = '22023';
  end;
  if v_state is null or v_due is null or v_stab is null or v_diff is null or v_sched is null or v_reps is null
     or v_state not between 0 and 3 or v_stab < 0 or v_stab > 36500 or v_diff < 0 or v_diff > 10
     or v_sched < 0 or v_reps < v_card.reps
     or v_due < now() - interval '1 day' or v_due > now() + interval '101 years' then
    raise exception 'the next schedule is out of range' using errcode = '22023';
  end if;

  v_today := public.user_today(v_user);
  v_on := least(v_today + 1, greatest(v_today - 1, coalesce(p_reviewed_on, v_today)));

  -- A lapse: "Tekrar" on a card already met, once a day. The first day of a
  -- new card (its first answer is a "Tekrar" of that day) counts none.
  v_lapses := v_card.lapses + case
    when p_rating = 1 and v_card.state <> 0 and not exists (
      select 1 from public.card_reviews r
       where r.card_id = v_card.id and r.user_id = v_user and r.reviewed_on = v_on and r.rating = 1
    ) then 1
    else 0
  end;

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
    'mistake_ready', v_ready,
    'lapses', v_lapses,
    'lapsed', v_lapses > v_card.lapses
  );
end;
$$;

revoke execute on function public.record_card_review(uuid, smallint, date, jsonb, integer, integer) from public, anon;
grant execute on function public.record_card_review(uuid, smallint, date, jsonb, integer, integer) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. A bad card, repaired: rewritten in place, or split in two
-- ----------------------------------------------------------------------------
/**
 * p_cards: one card (rewrite) or two (split), each
 * {card_type, front, back, extra?, student_note?}. The first takes the card's
 * place — same id and history, a fresh schedule (it asks something else
 * now), out of its cloze note — the second is added beside it: same topic,
 * source and links. A suspended card comes back; a draft stays one.
 */
create or replace function public.replace_card(p_card_id uuid, p_cards jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_card   public.cards%rowtype;
  v_item   jsonb;
  v_type   text;
  v_kind   text;
  v_front  text;
  v_back   text;
  v_extra  text;
  v_note   text;
  v_status text;
  v_added  uuid := null;
  v_n      integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) not between 1 and 2 then
    raise exception 'Bir ya da iki kart gerekli.' using errcode = '22023';
  end if;

  select * into v_card from public.cards where id = p_card_id and user_id = v_user for update;
  if not found then
    raise exception 'card % not found', p_card_id using errcode = 'P0002';
  end if;
  if v_card.kind = 'image' then
    raise exception 'Fotoğraflı kart yeniden yazılamaz.' using errcode = '22023';
  end if;
  v_status := case when v_card.status = 'draft' then 'draft' else 'active' end;

  -- Cards whose note this one named (its id as their group) keep a group of their own.
  update public.cards
     set group_id = (select gen_random_uuid())
   where user_id = v_user and group_id = v_card.id and id <> v_card.id;

  for v_n in 0 .. jsonb_array_length(p_cards) - 1 loop
    v_item := p_cards -> v_n;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Kart biçimi tanınmadı.' using errcode = '22023';
    end if;
    v_type := v_item ->> 'card_type';
    if v_type is null or v_type not in ('first_step', 'cloze_boundary', 'sanity_check', 'trap_correction', 'quiz_variant') then
      raise exception 'Kart tipi tanınmadı.' using errcode = '22023';
    end if;
    v_kind := case when v_type = 'cloze_boundary' then 'cloze' else 'basic' end;
    v_front := btrim(coalesce(v_item ->> 'front', ''));
    v_back := btrim(coalesce(v_item ->> 'back', ''));
    v_extra := nullif(btrim(coalesce(v_item ->> 'extra', '')), '');
    v_note := coalesce(nullif(btrim(coalesce(v_item ->> 'student_note', '')), ''), v_card.student_note);
    if char_length(v_front) = 0 then
      raise exception 'Kartın ön yüzü boş.' using errcode = '22023';
    end if;
    if v_kind = 'cloze' and position('{{c1::' in v_front) = 0 then
      raise exception 'Sınır koşulu kartında {{c1::…}} boşluğu olmalı.' using errcode = '22023';
    end if;
    if v_kind = 'basic' and char_length(v_back) = 0 then
      raise exception 'Kartın cevabı boş.' using errcode = '22023';
    end if;

    if v_n = 0 then
      update public.cards
         set kind = v_kind, card_type = v_type, front = v_front, back = v_back, extra = v_extra,
             student_note = v_note, cloze_index = case when v_kind = 'cloze' then 1 else null end,
             group_id = null, status = v_status,
             state = 0, due = now(), stability = 0, difficulty = 0, elapsed_days = 0,
             scheduled_days = 0, learning_steps = 0, reps = 0, lapses = 0, last_review = null
       where id = v_card.id and user_id = v_user;
    else
      insert into public.cards
        (user_id, topic_id, kind, card_type, front, back, extra, student_note, cloze_index,
         source, mistake_id, attachment_id, message_id, status)
      values
        (v_user, v_card.topic_id, v_kind, v_type, v_front, v_back, v_extra, v_note,
         case when v_kind = 'cloze' then 1 else null end,
         v_card.source, v_card.mistake_id, v_card.attachment_id, v_card.message_id, v_status)
      returning id into v_added;
    end if;
  end loop;

  return jsonb_build_object('card_id', v_card.id, 'added_id', v_added);
end;
$$;

revoke execute on function public.replace_card(uuid, jsonb) from public, anon;
grant execute on function public.replace_card(uuid, jsonb) to authenticated;
