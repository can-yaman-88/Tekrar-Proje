-- =============================================================================
-- Notes: a kind of material of their own (web app only).
--
-- Two things the student writes down while studying:
--
--   notes        what is worth keeping, as text: an assistant answer saved
--                with "Not olarak kaydet" (as NotebookLM keeps a reply as a
--                note), a note the student writes themselves, or the notes
--                of a quiz gathered into one. A note is not a file: no
--                storage, no category, no reading — its Markdown is the whole
--                of it. It sits where files sit (a topic, a course, or
--                nowhere: "Genel"; optionally a task), and the web app lists
--                notes everywhere files are listed, always as their own kind.
--                The assistant reads a note the question points at (handle N).
--
--   quiz_notes   one line per question of a canvas quiz (assistant_messages
--                .canvas_artifact, kind 'quiz'), written while solving it:
--                where the student got stuck, what they found they did not
--                know. Kept after the quiz is scored, so all of them can go to
--                the assistant at once ("Notlarımı asistana sor", handle Z)
--                instead of being remembered and typed question by question.
--
-- The mobile app has neither; its lists (task_materials, topic_materials)
-- never see notes, and nothing it reads changes.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Notes
-- ----------------------------------------------------------------------------
create table public.notes (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  title              text not null,
  body               text not null default '',
  course_id          uuid,
  topic_id           uuid,
  task_id            uuid,
  -- own: written by the student · assistant: an answer kept · quiz: a quiz's notes gathered
  origin             text not null default 'own',
  -- The answer it was kept from (assistant), or the answer holding the quiz (quiz).
  source_message_id  uuid,
  starred_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint notes_id_user_key unique (id, user_id),
  constraint notes_title_length check (char_length(btrim(title)) between 1 and 200),
  constraint notes_body_length check (char_length(body) <= 100000),
  constraint notes_origin_check check (origin in ('own', 'assistant', 'quiz')),
  constraint notes_task_needs_topic check (task_id is null or topic_id is not null),
  -- Material outlives its place: a deleted topic or course leaves the note in "Genel".
  constraint notes_course_fk
    foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  constraint notes_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete set null (topic_id),
  constraint notes_task_fk
    foreign key (task_id, user_id) references public.tasks (id, user_id) on delete set null (task_id),
  constraint notes_source_message_fk
    foreign key (source_message_id, user_id) references public.assistant_messages (id, user_id)
    on delete set null (source_message_id)
);

comment on table public.notes is
  'Notes (web): an assistant answer kept as a note, the student''s own, or a quiz''s notes gathered — Markdown, placed like files.';
comment on column public.notes.origin is
  'own | assistant (kept from source_message_id''s answer) | quiz (the notes of source_message_id''s quiz).';

create index notes_user_recent_idx on public.notes (user_id, updated_at desc);
create index notes_topic_idx on public.notes (topic_id) where topic_id is not null;
create index notes_course_idx on public.notes (course_id) where course_id is not null;
create index notes_task_idx on public.notes (task_id) where task_id is not null;
create index notes_source_idx on public.notes (source_message_id) where source_message_id is not null;

/**
 * A note carries its task's topic and its topic's course, as a file does; a
 * note moved by hand off its task's topic lets go of the task. Where it came
 * from is a fact the student cannot rewrite.
 */
create or replace function public.notes_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic  uuid;
  v_course uuid;
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id
       or new.origin is distinct from old.origin
       or new.created_at is distinct from old.created_at
       or (new.source_message_id is distinct from old.source_message_id and new.source_message_id is not null) then
      raise exception 'Bir notun nereden geldiği değiştirilemez; adı, metni ve yeri değiştirilebilir.' using errcode = '23514';
    end if;
    new.updated_at := now();
  else
    if (select count(*) from public.notes n where n.user_id = new.user_id) >= 3000 then
      raise exception 'En fazla 3000 not tutulabilir; eskilerden birkaçını sil.' using errcode = '23514';
    end if;
    if new.origin = 'own' then
      new.source_message_id := null;
    elsif new.source_message_id is null then
      raise exception 'Asistandan ya da bir sınavdan gelen not, geldiği mesajı söylemeli.' using errcode = '23514';
    end if;
  end if;

  if new.task_id is not null then
    select t.topic_id into v_topic
      from public.tasks t
     where t.id = new.task_id and t.user_id = new.user_id;
    if not found then
      raise exception 'task % not found', new.task_id using errcode = '23503';
    end if;
    if tg_op = 'UPDATE'
       and new.topic_id is distinct from old.topic_id
       and new.topic_id is distinct from v_topic then
      new.task_id := null;
    else
      new.topic_id := v_topic;
    end if;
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

  if tg_op = 'INSERT' or new.title is distinct from old.title then
    new.title := btrim(regexp_replace(new.title, '[[:space:]]+', ' ', 'g'));
  end if;
  return new;
end;
$$;

revoke execute on function public.notes_prepare() from public, anon, authenticated;

create trigger notes_prepare
  before insert or update on public.notes
  for each row execute function public.notes_prepare();

-- A topic that moves to another course takes its notes along, as it takes its files.
create or replace function public.topics_carry_notes_course()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notes
     set course_id = new.course_id
   where topic_id = new.id and user_id = new.user_id and course_id is distinct from new.course_id;
  return null;
end;
$$;

revoke execute on function public.topics_carry_notes_course() from public, anon, authenticated;

create trigger topics_carry_notes_course
  after update of course_id on public.topics
  for each row
  when (old.course_id is distinct from new.course_id)
  execute function public.topics_carry_notes_course();

alter table public.notes enable row level security;
revoke all on table public.notes from anon;
revoke all on table public.notes from authenticated;

grant select, delete on public.notes to authenticated;
grant insert (id, user_id, title, body, course_id, topic_id, task_id, origin, source_message_id, starred_at)
  on public.notes to authenticated;
grant update (title, body, course_id, topic_id, task_id, starred_at)
  on public.notes to authenticated;

create policy "notes_select_own" on public.notes
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "notes_insert_own" on public.notes
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "notes_update_own" on public.notes
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "notes_delete_own" on public.notes
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 2. A quiz's notes, one per question
-- ----------------------------------------------------------------------------
create table public.quiz_notes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  -- The answer whose canvas holds the quiz, and the quiz itself (a new
  -- version of the answer is another quiz, with notes of its own).
  message_id   uuid not null,
  quiz_id      uuid not null,
  question_id  text not null,
  body         text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint quiz_notes_question_key unique (user_id, quiz_id, question_id),
  constraint quiz_notes_question_length check (char_length(question_id) between 1 and 20),
  constraint quiz_notes_body_length check (char_length(btrim(body)) between 1 and 2000),
  constraint quiz_notes_message_fk
    foreign key (message_id, user_id) references public.assistant_messages (id, user_id) on delete cascade
);

comment on table public.quiz_notes is
  'The student''s note on one question of a canvas quiz, written while solving it; sent to the assistant together (handle Z).';

create index quiz_notes_message_idx on public.quiz_notes (message_id);

/** A note belongs to a question the quiz really has; which one is fixed once written. */
create or replace function public.quiz_notes_prepare()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_canvas jsonb;
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id
       or new.message_id is distinct from old.message_id
       or new.quiz_id is distinct from old.quiz_id
       or new.question_id is distinct from old.question_id
       or new.created_at is distinct from old.created_at then
      raise exception 'Bir notun sorusu değiştirilemez; yalnızca metni.' using errcode = '23514';
    end if;
    new.updated_at := now();
  else
    select m.canvas_artifact into v_canvas
      from public.assistant_messages m
     where m.id = new.message_id and m.user_id = new.user_id;
    if v_canvas is null
       or v_canvas ->> 'kind' is distinct from 'quiz'
       or v_canvas ->> 'id' is distinct from new.quiz_id::text
       or not exists (
         select 1 from jsonb_array_elements(coalesce(v_canvas -> 'questions', '[]'::jsonb)) q
          where q ->> 'id' = new.question_id
       ) then
      raise exception 'Bu soru o sınavda yok.' using errcode = '23503';
    end if;
    -- (An upsert of a question that has its note already is an edit, not a new one.)
    if (select count(*) from public.quiz_notes n where n.user_id = new.user_id and n.quiz_id = new.quiz_id) >= 40
       and not exists (
         select 1 from public.quiz_notes n
          where n.user_id = new.user_id and n.quiz_id = new.quiz_id and n.question_id = new.question_id
       ) then
      raise exception 'Bir sınavda en fazla 40 not tutulabilir.' using errcode = '23514';
    end if;
  end if;
  new.body := btrim(new.body);
  return new;
end;
$$;

revoke execute on function public.quiz_notes_prepare() from public, anon, authenticated;

create trigger quiz_notes_prepare
  before insert or update on public.quiz_notes
  for each row execute function public.quiz_notes_prepare();

alter table public.quiz_notes enable row level security;
revoke all on table public.quiz_notes from anon;
revoke all on table public.quiz_notes from authenticated;

grant select, delete on public.quiz_notes to authenticated;
grant insert (id, user_id, message_id, quiz_id, question_id, body) on public.quiz_notes to authenticated;
-- An upsert names every column it sent; the trigger keeps all but the text as they were.
grant update (user_id, message_id, quiz_id, question_id, body) on public.quiz_notes to authenticated;

create policy "quiz_notes_select_own" on public.quiz_notes
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "quiz_notes_insert_own" on public.quiz_notes
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "quiz_notes_update_own" on public.quiz_notes
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "quiz_notes_delete_own" on public.quiz_notes
  for delete to authenticated using ((select auth.uid()) = user_id);
