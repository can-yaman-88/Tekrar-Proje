-- =============================================================================
-- Exams kept as PDFs by themselves, and a mistake book that says what is right.
--
-- 1. profiles.auto_save_exams — Settings' "Sınavları otomatik PDF olarak
--    kaydet". When true, every exam the assistant writes (a mock exam, a
--    mini quiz, a mixed set — as a document or as a canvas quiz) is kept as a
--    PDF on its topic (and task), the way "Eklere kaydet" keeps it by hand.
--    The assistant-chat function reads it. Off by default.
--
-- 2. topic_mistakes.correction — "Doğrusu": the right way, next to what went
--    wrong. "Kısmi integralde u'yu yanlış seçtim" is half an entry; "u, LIATE
--    sırasında önce gelen: ln x" is the half that is learnt. The student writes
--    it on the mistake book, or the assistant fills it from a quiz's key.
--
-- 3. Kartlar' "Otomatik kart" makes a card only from an entry that has its
--    correction: the entry is the front, the correction the back. An entry
--    without one has nothing to recall ("İntegral" on the back was the card
--    nobody could use). Writing the correction later makes the card then.
--    Cards made so far stay; their back follows the correction once it is
--    written, unless the student rewrote the card.
-- =============================================================================

alter table public.profiles
  add column auto_save_exams boolean not null default false;

comment on column public.profiles.auto_save_exams is
  'Settings: when true, every exam the assistant writes is kept as a PDF on its topic (assistant-chat). Off by default.';

alter table public.topic_mistakes
  add column correction text
    constraint topic_mistakes_correction_length
    check (correction is null or char_length(btrim(correction)) between 1 and 600);

comment on column public.topic_mistakes.correction is
  '"Doğrusu": the right way next to what went wrong; null until the student (or the assistant) writes it. '
  'An entry makes a card (Otomatik kart) only once it has one.';

-- ----------------------------------------------------------------------------
-- The card of an entry: made once the entry says what is right.
-- ----------------------------------------------------------------------------
create or replace function public.cards_from_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.correction is null then
    return new;
  end if;
  if not coalesce((select p.cards_from_mistakes from public.profiles p where p.id = new.user_id), false) then
    return new;
  end if;
  insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id)
  values (new.user_id, new.topic_id, 'mistake', left(btrim(new.body), 4000), left(btrim(new.correction), 8000),
          'mistake', 'mistake:' || new.id::text, new.id)
  on conflict (user_id, source_key) do nothing;
  return new;
end;
$$;

-- The correction written after the entry: the card comes now.
create trigger topic_mistakes_make_card_on_correction
  after update of correction on public.topic_mistakes
  for each row
  when (old.correction is null and new.correction is not null)
  execute function public.cards_from_mistake();

-- A card follows its entry's words — the correction on the back, the label
-- for a card made before corrections — while the student has not rewritten it.
create or replace function public.cards_follow_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.cards c
     set front    = case when c.front = btrim(left(old.body, 4000)) then btrim(left(new.body, 4000)) else c.front end,
         back     = case
                      when c.back = btrim(left(coalesce(old.correction, old.concept, ''), 8000))
                        then btrim(left(coalesce(new.correction, new.concept, ''), 8000))
                      else c.back
                    end,
         topic_id = case when c.topic_id is not distinct from old.topic_id then new.topic_id else c.topic_id end
   where c.mistake_id = new.id and c.user_id = new.user_id;
  return new;
end;
$$;

drop trigger topic_mistakes_card_follows on public.topic_mistakes;
create trigger topic_mistakes_card_follows
  after update of body, concept, correction, topic_id on public.topic_mistakes
  for each row
  when (old.body is distinct from new.body
        or old.concept is distinct from new.concept
        or old.correction is distinct from new.correction
        or old.topic_id is distinct from new.topic_id)
  execute function public.cards_follow_mistake();

revoke execute on function public.cards_from_mistake() from public, anon, authenticated;
revoke execute on function public.cards_follow_mistake() from public, anon, authenticated;

comment on column public.profiles.cards_from_mistakes is
  'Kartlar "Otomatik kart": when true, every mistake-book entry with its correction (Doğrusu) makes a card '
  '(cards_from_mistake), and every wrong answer of a canvas quiz makes one. Off by default.';
