-- Security report R-15: array arguments have an upper bound, and a student
-- keeps at most 20 push tokens.
-- Run with: npx supabase test db
begin;
select plan(9);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('aaaaaaaa-0000-4000-8000-0000000015a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'dizi-a@tekrar.test', 'x', now(), now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000015a1","role":"authenticated"}';

select throws_ok(
  $$select public.move_tasks(array(select gen_random_uuid() from generate_series(1, 1001)), current_date)$$,
  '22023', 'too many items in p_task_ids (max 1000)', 'move_tasks refuses 1001 ids');
select lives_ok(
  $$select public.move_tasks(array(select gen_random_uuid() from generate_series(1, 3)), current_date)$$,
  'move_tasks still takes a short list');
select throws_ok(
  $$select public.skip_tasks(array(select gen_random_uuid() from generate_series(1, 1001)))$$,
  '22023', 'too many items in p_task_ids (max 1000)', 'skip_tasks refuses 1001 ids');
select throws_ok(
  $$select public.complete_mixed_set(gen_random_uuid(),
      (select jsonb_agg(jsonb_build_object('task_id', gen_random_uuid(), 'correct', 1)) from generate_series(1, 201)))$$,
  '22023', 'too many items in p_results (max 200)', 'complete_mixed_set refuses 201 results');
select throws_ok(
  $$select public.apply_exam_cram_plan(gen_random_uuid(),
      (select jsonb_agg(jsonb_build_object('title', 'x')) from generate_series(1, 1001)))$$,
  '22023', 'too many items in p_tasks (max 1000)', 'apply_exam_cram_plan refuses 1001 tasks');
select throws_ok(
  $$select public.group_learning_pair(array(select gen_random_uuid() from generate_series(1, 51)), 'x', current_date)$$,
  '22023', 'too many items in p_child_ids (max 50)', 'group_learning_pair refuses 51 children');
select throws_ok(
  $$select public.set_exam_topics(gen_random_uuid(), array(select gen_random_uuid() from generate_series(1, 501)))$$,
  '22023', 'too many items in p_topic_ids (max 500)', 'set_exam_topics refuses 501 topics');

-- 25 devices registered: only the 20 seen last stay.
select public.register_push_token('ExponentPushToken[cihaz' || lpad(i::text, 4, '0') || ']', 'ios')
  from generate_series(1, 25) i;

reset role;
select is((select count(*)::int from public.push_tokens where user_id = 'aaaaaaaa-0000-4000-8000-0000000015a1'),
          20, 'a student keeps at most 20 push tokens');
select ok(exists(select 1 from public.push_tokens where token = 'ExponentPushToken[cihaz0025]'),
          'the newest device is kept');

select * from finish();
rollback;
