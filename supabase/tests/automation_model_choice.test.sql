-- Not otomasyonu: a job's options keep the model and thinking level the
-- student chose, and only when they are a model id and a level.
-- Run with: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select is(
  public.automation_options('{"validate": true, "repair": false, "model": "anthropic/claude-opus-5.5", "effort": "high"}'),
  '{"validate": true, "repair": false, "model": "anthropic/claude-opus-5.5", "effort": "high"}'::jsonb,
  'a chosen model and level ride with the job'
);

select is(
  public.automation_options('{"validate": true, "repair": true}'),
  '{"validate": true, "repair": true}'::jsonb,
  'without a choice the options keep their old shape'
);

select is(
  public.automation_options('{"model": "not a model", "effort": "huge"}'),
  '{"validate": false, "repair": true}'::jsonb,
  'something that is not a model id or a level is dropped'
);

select is(
  public.automation_options(jsonb_build_object('model', 'a/' || repeat('b', 200), 'effort', 3)),
  '{"validate": false, "repair": true}'::jsonb,
  'an overlong id and a level that is not text are dropped'
);

select is(
  public.automation_options('{"model": "openai/gpt-5.5:free", "effort": null}'),
  '{"validate": false, "repair": true, "model": "openai/gpt-5.5:free"}'::jsonb,
  'a model with a variant suffix is kept, a missing level stays out'
);

select * from finish();
rollback;
