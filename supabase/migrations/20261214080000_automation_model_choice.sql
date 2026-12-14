-- Not otomasyonu: the student picks the model and the thinking level that
-- write a note or an exam, as in the assistant. Both ride in a job's options
-- next to {validate, repair}; the worker (sync.py) sends them to OpenRouter.
-- Left out (or not a model id / a level) they stay out of the options, and
-- the worker uses its own .env model and the model's own level, as before.
-- automation_settings.note_options / exam_options keep the last choice
-- as they keep validate and repair: no new column.

/**
 * {validate, repair} as booleans, whatever came in: the scripts' defaults
 * (off, on) fill the gaps. "model" (an OpenRouter id, "provider/model") and
 * "effort" (the app's thinking scale) are kept only when they are one.
 */
create or replace function public.automation_options(p_options jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'validate', case when jsonb_typeof(p_options -> 'validate') = 'boolean' then (p_options -> 'validate')::boolean else false end,
    'repair', case when jsonb_typeof(p_options -> 'repair') = 'boolean' then (p_options -> 'repair')::boolean else true end,
    'model', case
      when jsonb_typeof(p_options -> 'model') = 'string'
       and length(p_options ->> 'model') <= 120
       and (p_options ->> 'model') ~ '^[A-Za-z0-9._~:-]+/[A-Za-z0-9._~:/-]+$'
      then p_options -> 'model'
    end,
    'effort', case
      when jsonb_typeof(p_options -> 'effort') = 'string'
       and (p_options ->> 'effort') in ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')
      then p_options -> 'effort'
    end
  ))
$$;

revoke execute on function public.automation_options(jsonb) from public, anon;
