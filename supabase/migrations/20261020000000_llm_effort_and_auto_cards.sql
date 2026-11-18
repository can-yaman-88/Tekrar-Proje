-- =============================================================================
-- How hard the model thinks, and cards only when the student wants them.
--
-- 1. profiles.llm_effort — the thinking level picked in Settings beside the
--    default model. null: each model thinks as it does by default. Every
--    model call made for the student uses it (check-in, plans, syllabus,
--    exam analysis, the assistant), except reading handwriting.
-- 2. assistant_threads.llm_effort — a conversation's own level, the slider
--    beside its model. null follows Settings. The app sets it the way it
--    sets llm_model.
--    The scale is OpenRouter's, lowest first: none (no thinking step),
--    minimal, low, medium, high, xhigh, max. Which levels a model takes is
--    the catalogue's business; the app offers only those, and a call the
--    provider refuses is asked again without a level.
-- 3. profiles.cards_from_mistakes is now Kartlar' one "Otomatik kart"
--    switch: besides new mistake-book entries (the trigger, unchanged), it
--    decides whether a canvas quiz's wrong answers become cards (the
--    assistant-chat function reads it). Off by default, as before.
-- =============================================================================

alter table public.profiles
  add column llm_effort text
    constraint profiles_llm_effort_check
    check (llm_effort in ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'));

comment on column public.profiles.llm_effort is
  'Thinking level for every model call (none … max); null = each model''s own default.';

alter table public.assistant_threads
  add column llm_effort text
    constraint assistant_threads_llm_effort_check
    check (llm_effort in ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'));

comment on column public.assistant_threads.llm_effort is
  'This conversation''s thinking level (none … max); null follows profiles.llm_effort.';

grant update (llm_effort) on public.assistant_threads to authenticated;

comment on column public.profiles.cards_from_mistakes is
  'Kartlar "Otomatik kart": when true, every new mistake-book entry (cards_from_mistake) and every wrong answer '
  'of a canvas quiz makes a card. Off by default.';
