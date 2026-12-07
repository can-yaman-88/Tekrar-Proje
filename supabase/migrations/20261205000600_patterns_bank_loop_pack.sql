-- Faz 3b · Örüntüler, Geçmiş Soru Bankası, Hoca Kriterleri, Konu Brifingi,
--          Feynman Geçmişi, Taslak Kartlar & Açık Kitap Sınav Paketi
-- (SARTNAME 3.5, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, R15; TASARIM Bölüm C & D Faz 3b)
--
-- 1. 3.5 public.topic_patterns (O<8hex> + tombstone) & study_attempt_items.pattern_id
-- 2. 3.7 attachments (term, exam_kind) + past_exam_papers (term, lab/lab_exam)
--        + past_exam_questions (pattern_id, summary) — student grants unchanged;
--        MCP server writes via service role after RLS ownership check.
-- 3. 3.8 courses (rubric_md, rubric_updated_at) & public.course_rubric_versions
-- 4. 4.1 public.topic_briefings (markdown + exact 3 pre_questions + answers)
-- 5. 4.2 public.feynman_reviews (per-review history with attachment_ids & diff arrays)
-- 6. 4.3 cards.card_type adds 'situation_action', updated replace_card(), public.card_versions

-- ===========================================================================
-- 1. 3.5 Topic patterns (O<8hex>) & attempt item link
-- ===========================================================================
create table public.topic_patterns (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  topic_id    uuid not null,
  title       text not null,
  steps       text[] not null default '{}',
  formulas    text[] not null default '{}',
  traps       text[] not null default '{}',
  position    integer not null default 0,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint topic_patterns_id_user_key unique (id, user_id),
  constraint topic_patterns_topic_fk foreign key (topic_id, user_id)
    references public.topics (id, user_id) on delete cascade,
  constraint topic_patterns_title_length check (char_length(btrim(title)) between 1 and 200),
  constraint topic_patterns_steps_limit check (cardinality(steps) <= 30),
  constraint topic_patterns_formulas_limit check (cardinality(formulas) <= 30),
  constraint topic_patterns_traps_limit check (cardinality(traps) <= 30),
  constraint topic_patterns_position_range check (position between 0 and 10000)
);

comment on table public.topic_patterns is
  'Problem-solving patterns for a topic (permanent handle O<8hex>): numbered steps, formulas, and traps.';

create index topic_patterns_user_topic_idx
  on public.topic_patterns (user_id, topic_id, position)
  where archived_at is null;

create trigger topic_patterns_set_updated_at
  before update on public.topic_patterns
  for each row execute function public.set_updated_at();

alter table public.topic_patterns enable row level security;
revoke all on table public.topic_patterns from anon, authenticated;
grant select, insert, update, delete on public.topic_patterns to authenticated;

create policy "topic_patterns_select_own" on public.topic_patterns
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "topic_patterns_insert_own" on public.topic_patterns
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "topic_patterns_update_own" on public.topic_patterns
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "topic_patterns_delete_own" on public.topic_patterns
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Permanent-handle tombstone on delete (O<8hex>, B.6).
create or replace function public.topic_patterns_record_tombstone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deleted_code_tombstones (user_id, kind, hex8, deleted_at)
  values (old.user_id, 'O', left(replace(old.id::text, '-', ''), 8), now())
  on conflict (user_id, kind, hex8) do update
    set deleted_at = excluded.deleted_at;
  return old;
exception when others then
  return old;
end;
$$;

create trigger topic_patterns_record_tombstone
  after delete on public.topic_patterns
  for each row execute function public.topic_patterns_record_tombstone();

revoke all on function public.topic_patterns_record_tombstone() from public, anon, authenticated;

alter table public.study_attempt_items
  add column if not exists pattern_id uuid;

alter table public.study_attempt_items
  drop constraint if exists study_attempt_items_pattern_fk,
  add constraint study_attempt_items_pattern_fk foreign key (pattern_id, user_id)
    references public.topic_patterns (id, user_id) on delete set null (pattern_id);

create index if not exists study_attempt_items_pattern_idx
  on public.study_attempt_items (user_id, pattern_id)
  where pattern_id is not null;

-- ===========================================================================
-- 2. 3.7 Past exam bank: file tags + LLM-free indexing on past_exam_* tables
-- ===========================================================================
alter table public.attachments
  add column if not exists term text,
  add column if not exists exam_kind text;

alter table public.attachments
  drop constraint if exists attachments_term_length,
  add constraint attachments_term_length check (
    term is null or char_length(btrim(term)) between 1 and 60
  ),
  drop constraint if exists attachments_exam_kind_check,
  add constraint attachments_exam_kind_check check (
    exam_kind is null or exam_kind in ('quiz', 'midterm', 'final', 'lab', 'lab_exam', 'makeup', 'other')
  );

comment on column public.attachments.term is
  'Optional academic term tag set by tag_files (e.g. "2024-Güz", "2025-Spring").';
comment on column public.attachments.exam_kind is
  'Optional exam kind tag set by tag_files (quiz, midterm, final, lab, lab_exam, makeup, other).';

alter table public.past_exam_papers
  add column if not exists term text;

alter table public.past_exam_papers
  drop constraint if exists past_exam_papers_term_length,
  add constraint past_exam_papers_term_length check (
    term is null or char_length(btrim(term)) between 1 and 60
  ),
  drop constraint if exists past_exam_papers_kind_check,
  add constraint past_exam_papers_kind_check check (
    exam_kind is null or exam_kind in ('midterm', 'final', 'quiz', 'lab', 'lab_exam', 'makeup', 'other')
  );

comment on column public.past_exam_papers.term is
  'Optional academic term label for the past exam paper (e.g. "2024-Güz").';

alter table public.past_exam_questions
  add column if not exists pattern_id uuid,
  add column if not exists summary text;

alter table public.past_exam_questions
  drop constraint if exists past_exam_questions_summary_length,
  add constraint past_exam_questions_summary_length check (
    summary is null or char_length(summary) <= 600
  ),
  drop constraint if exists past_exam_questions_pattern_fk,
  add constraint past_exam_questions_pattern_fk foreign key (pattern_id, user_id)
    references public.topic_patterns (id, user_id) on delete set null (pattern_id);

create index if not exists past_exam_questions_pattern_idx
  on public.past_exam_questions (user_id, pattern_id)
  where pattern_id is not null;

comment on column public.past_exam_questions.pattern_id is
  'Optional topic_patterns row (O…) matched to this past exam question.';
comment on column public.past_exam_questions.summary is
  'Short 1–2 sentence summary of what the past exam question asks (indexed by index_questions).';

-- ===========================================================================
-- 3. 3.8 Course instructor rubric (versioned; server-written only so versions
--        cannot be bypassed by direct authenticated updates)
-- ===========================================================================
alter table public.courses
  add column if not exists rubric_md text,
  add column if not exists rubric_updated_at timestamptz;

alter table public.courses
  drop constraint if exists courses_rubric_md_length,
  add constraint courses_rubric_md_length check (
    rubric_md is null or char_length(rubric_md) <= 40000
  );

comment on column public.courses.rubric_md is
  'Instructor grading & solution criteria in Markdown (hoca kriterleri), updated via set_course_rubric.';
comment on column public.courses.rubric_updated_at is
  'Timestamp of the latest course rubric update.';

create or replace function public.guard_course_rubric() returns trigger
  language plpgsql
  set search_path to ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.rubric_md is not null or new.rubric_updated_at is not null then
      raise exception 'course rubric changes go through set_course_rubric' using errcode = '42501';
    end if;
  elsif new.rubric_md is distinct from old.rubric_md or new.rubric_updated_at is distinct from old.rubric_updated_at then
    raise exception 'course rubric changes go through set_course_rubric' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger courses_guard_rubric
  before insert or update on public.courses
  for each row execute function public.guard_course_rubric();

revoke all on function public.guard_course_rubric() from public, anon, authenticated;

create table public.course_rubric_versions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  course_id  uuid not null,
  version    integer not null,
  markdown   text not null,
  actor      text not null default 'claude_chat',
  created_at timestamptz not null default now(),

  constraint course_rubric_versions_course_version_key unique (course_id, version),
  constraint course_rubric_versions_course_fk foreign key (course_id, user_id)
    references public.courses (id, user_id) on delete cascade,
  constraint course_rubric_versions_version_positive check (version >= 1),
  constraint course_rubric_versions_markdown_length check (char_length(markdown) <= 40000),
  constraint course_rubric_versions_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  )
);

comment on table public.course_rubric_versions is
  'Version history of courses.rubric_md written by set_course_rubric.';

create index course_rubric_versions_course_idx
  on public.course_rubric_versions (user_id, course_id, version desc);

alter table public.course_rubric_versions enable row level security;
revoke all on table public.course_rubric_versions from anon, authenticated;
grant select on public.course_rubric_versions to authenticated;

create policy "course_rubric_versions_select_own" on public.course_rubric_versions
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- ===========================================================================
-- 4. 4.1 Topic briefings (pre-concept study brief + exact 3 pre-questions)
-- ===========================================================================
create table public.topic_briefings (
  topic_id      uuid primary key,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  markdown      text not null,
  pre_questions text[] not null,
  answers       text[] not null default array['', '', '']::text[],
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint topic_briefings_topic_fk foreign key (topic_id, user_id)
    references public.topics (id, user_id) on delete cascade,
  constraint topic_briefings_markdown_length check (char_length(btrim(markdown)) between 1 and 40000),
  constraint topic_briefings_pre_questions_exact_three check (cardinality(pre_questions) = 3),
  constraint topic_briefings_answers_exact_three check (cardinality(answers) = 3)
);

comment on table public.topic_briefings is
  'Pre-concept study briefing for a topic (Markdown + exactly 3 pre-questions and optional student answers).';

create index topic_briefings_user_updated_idx
  on public.topic_briefings (user_id, updated_at desc);

create trigger topic_briefings_set_updated_at
  before update on public.topic_briefings
  for each row execute function public.set_updated_at();

alter table public.topic_briefings enable row level security;
revoke all on table public.topic_briefings from anon, authenticated;
grant select on public.topic_briefings to authenticated;
grant update (answers) on public.topic_briefings to authenticated;

create policy "topic_briefings_select_own" on public.topic_briefings
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "topic_briefings_update_own" on public.topic_briefings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ===========================================================================
-- 5. 4.2 Feynman review history (per-topic coverage progression & gaps)
-- ===========================================================================
create table public.feynman_reviews (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  topic_id           uuid not null,
  task_id            uuid,
  message_id         uuid,
  coverage           smallint not null,
  covered            jsonb not null default '[]'::jsonb,
  missing            jsonb not null default '[]'::jsonb,
  misconceptions     jsonb not null default '[]'::jsonb,
  attachment_ids     uuid[] not null default '{}',
  pre_question_check jsonb,
  closed_since_last  text[] not null default '{}',
  still_missing      text[] not null default '{}',
  next_step          text not null default '',
  actor              text not null default 'claude_chat',
  created_at         timestamptz not null default now(),

  constraint feynman_reviews_topic_fk foreign key (topic_id, user_id)
    references public.topics (id, user_id) on delete cascade,
  constraint feynman_reviews_task_fk foreign key (task_id, user_id)
    references public.tasks (id, user_id) on delete set null (task_id),
  constraint feynman_reviews_message_fk foreign key (message_id, user_id)
    references public.assistant_messages (id, user_id) on delete set null (message_id),
  constraint feynman_reviews_coverage_range check (coverage between 0 and 100),
  constraint feynman_reviews_covered_array check (jsonb_typeof(covered) = 'array'),
  constraint feynman_reviews_missing_array check (jsonb_typeof(missing) = 'array'),
  constraint feynman_reviews_misconceptions_array check (jsonb_typeof(misconceptions) = 'array'),
  constraint feynman_reviews_attachments_limit check (cardinality(attachment_ids) <= 10),
  constraint feynman_reviews_pre_q_array check (pre_question_check is null or jsonb_typeof(pre_question_check) = 'array'),
  constraint feynman_reviews_closed_limit check (cardinality(closed_since_last) <= 30),
  constraint feynman_reviews_still_missing_limit check (cardinality(still_missing) <= 30),
  constraint feynman_reviews_next_step_length check (char_length(next_step) <= 600),
  constraint feynman_reviews_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  )
);

comment on table public.feynman_reviews is
  'Historical Feynman explanation reviews per topic for coverage tracking and gap closure across sessions.';

create index feynman_reviews_user_topic_idx
  on public.feynman_reviews (user_id, topic_id, created_at desc);

alter table public.feynman_reviews enable row level security;
revoke all on table public.feynman_reviews from anon, authenticated;
grant select on public.feynman_reviews to authenticated;

create policy "feynman_reviews_select_own" on public.feynman_reviews
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- ===========================================================================
-- 6. 4.3 Cards: situation_action type, replace_card update & card_versions
-- ===========================================================================
alter table public.cards
  drop constraint if exists cards_card_type_check,
  add constraint cards_card_type_check check (
    card_type is null
    or card_type = any (array[
      'first_step'::text,
      'cloze_boundary'::text,
      'sanity_check'::text,
      'trap_correction'::text,
      'quiz_variant'::text,
      'situation_action'::text
    ])
  );

-- Base: _girdi/SEMA.sql lines 6651-6736 (verbatim body + 'situation_action' added to v_type check).
create or replace function public.replace_card(p_card_id uuid, p_cards jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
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
    if v_type is null or v_type not in ('first_step', 'cloze_boundary', 'sanity_check', 'trap_correction', 'quiz_variant', 'situation_action') then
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

revoke all on function public.replace_card(uuid, jsonb) from public, anon;
grant execute on function public.replace_card(uuid, jsonb) to authenticated;

create table public.card_versions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  card_id    uuid not null,
  front      text not null,
  back       text not null,
  extra      text,
  card_type  text,
  actor      text not null default 'claude_chat',
  created_at timestamptz not null default now(),

  constraint card_versions_card_fk foreign key (card_id, user_id)
    references public.cards (id, user_id) on delete cascade,
  constraint card_versions_front_length check (char_length(front) <= 4000),
  constraint card_versions_back_length check (char_length(back) <= 8000),
  constraint card_versions_extra_length check (extra is null or char_length(extra) <= 4000),
  constraint card_versions_card_type_check check (
    card_type is null
    or card_type = any (array[
      'first_step'::text,
      'cloze_boundary'::text,
      'sanity_check'::text,
      'trap_correction'::text,
      'quiz_variant'::text,
      'situation_action'::text
    ])
  ),
  constraint card_versions_actor_check check (
    actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
  )
);

comment on table public.card_versions is
  'Previous card wording snapshots saved before manage_cards edit updates a card without resetting its FSRS schedule.';

create index card_versions_user_card_idx
  on public.card_versions (user_id, card_id, created_at desc);

alter table public.card_versions enable row level security;
revoke all on table public.card_versions from anon, authenticated;
grant select on public.card_versions to authenticated;

create policy "card_versions_select_own" on public.card_versions
  for select to authenticated
  using ((select auth.uid()) = user_id);
