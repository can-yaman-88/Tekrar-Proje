-- Rehber: a question and its answer can carry intent 'guide'; any other
-- unknown intent is still refused.
-- Run with: npx supabase test db
begin;
select plan(3);

create extension if not exists pgtap with schema extensions;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('aaaaaaaa-0000-4000-8000-0000000060a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rehber@tekrar.test', 'x', now(), now(), now());

insert into public.assistant_threads (id, user_id, title) values
  ('70000000-0000-4000-8000-0000000060a1', 'aaaaaaaa-0000-4000-8000-0000000060a1', 'Rehber · İzlence');

select lives_ok(
  $$insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, intent) values
      ('71000000-0000-4000-8000-0000000060a1', 'aaaaaaaa-0000-4000-8000-0000000060a1',
       '70000000-0000-4000-8000-0000000060a1', null, 'user', 'İzlencemi nereye yüklerim?', 'guide')$$,
  'a question can ask Rehber'
);

select lives_ok(
  $$insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, intent) values
      ('71000000-0000-4000-8000-0000000060a2', 'aaaaaaaa-0000-4000-8000-0000000060a1',
       '70000000-0000-4000-8000-0000000060a1', '71000000-0000-4000-8000-0000000060a1', 'assistant', 'Ayarlar › İzlence yükle.', 'guide')$$,
  'its answer carries the same intent'
);

select throws_ok(
  $$insert into public.assistant_messages (id, user_id, thread_id, parent_id, role, content, intent) values
      ('71000000-0000-4000-8000-0000000060a3', 'aaaaaaaa-0000-4000-8000-0000000060a1',
       '70000000-0000-4000-8000-0000000060a1', '71000000-0000-4000-8000-0000000060a2', 'user', 'x', 'rehber')$$,
  '23514',
  null,
  'an unknown intent is refused'
);

select * from finish();
rollback;
