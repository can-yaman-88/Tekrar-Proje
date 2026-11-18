-- =============================================================================
-- Kartlar: the mistake book makes cards only when the student wants it.
--
-- Until now every new mistake-book entry made a card by trigger
-- (20261019000000_cards.sql, cards_from_mistake). The student asked for that
-- to stop, or to be a switch: profiles.cards_from_mistakes, off by default.
--
--   off  a new entry stays in the mistake book only.
--   on   a new entry makes its card, as before.
--
-- Cards made so far stay; the Kartlar page offers to delete them (a plain
-- delete of the student's own cards whose source is 'mistake'). A card that
-- exists still follows its entry's words (cards_follow_mistake), whichever
-- way the switch is set.
-- =============================================================================

alter table public.profiles
  add column cards_from_mistakes boolean not null default false;

comment on column public.profiles.cards_from_mistakes is
  'Kartlar: when true, every new mistake-book entry makes a card (cards_from_mistake). Off by default.';

create or replace function public.cards_from_mistake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select p.cards_from_mistakes from public.profiles p where p.id = new.user_id), false) then
    return new;
  end if;
  insert into public.cards (user_id, topic_id, kind, front, back, source, source_key, mistake_id)
  values (new.user_id, new.topic_id, 'mistake', left(new.body, 4000), left(coalesce(new.concept, ''), 8000),
          'mistake', 'mistake:' || new.id::text, new.id)
  on conflict (user_id, source_key) do nothing;
  return new;
end;
$$;

revoke execute on function public.cards_from_mistake() from public, anon, authenticated;
