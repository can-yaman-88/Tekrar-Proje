-- =============================================================================
-- İlk kurulum sihirbazı (/hos-geldin): three short screens a new account sees
-- once, before the app: how Tekrar works, the parts of the app they use, and
-- their AI key. profiles.setup_guide.welcomedAt marks that they went through
-- it (or skipped it). Accounts already using the app had the Kurulum list
-- closed for them (20261214050000) and never see the welcome; they are marked
-- welcomed here so that opening the list again does not bring it up.
-- =============================================================================

create or replace function public.setup_guide_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and (not (p ? 'skipped')
          or (jsonb_typeof(p -> 'skipped') = 'array'
              and jsonb_array_length(p -> 'skipped') <= 20
              and not exists (
                select 1
                  from jsonb_array_elements(p -> 'skipped') as step
                 where jsonb_typeof(step) <> 'string' or char_length(step #>> '{}') > 40)))
     and (not (p ? 'closedAt') or jsonb_typeof(p -> 'closedAt') in ('string', 'null'))
     and (not (p ? 'welcomedAt') or jsonb_typeof(p -> 'welcomedAt') in ('string', 'null'))
$$;

comment on function public.setup_guide_valid(jsonb) is
  'Shape check for profiles.setup_guide: {skipped?: string[] (≤ 20), closedAt?: string | null, welcomedAt?: string | null}.';

update public.profiles
   set setup_guide = setup_guide || jsonb_build_object('welcomedAt', setup_guide -> 'closedAt')
 where jsonb_typeof(setup_guide -> 'closedAt') = 'string'
   and not (setup_guide ? 'welcomedAt');
