-- =============================================================================
-- Sınav analizi: past exam papers, split into their questions (web app only).
--
-- A past midterm or final is an attachment of the library like any other
-- (category 'exam', usually course-wide). The past-exam Edge Function reads
-- it — its text layer, or a vision model's transcript — and splits it into
-- numbered questions, each tied to a topic of the course where one fits.
--
--   past_exam_papers     one per analysed file: its label ("2023 Vize 1"),
--                        kind and year, and how the analysis went.
--   past_exam_questions  the questions: number ("1", "2b"), text, points,
--                        kind, topic, concepts. The student can fix any of it.
--
-- Nothing here feeds a planner: the analysis is read on the Sınav analizi
-- page and handed to the assistant when the student asks for a new exam built
-- on chosen questions. Topics that come up often are shown, never scheduled.
-- =============================================================================

create table public.past_exam_papers (
  attachment_id   uuid primary key,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  label           text,
  exam_kind       text,
  exam_year       smallint,
  status          text not null default 'pending',
  error           text,
  method          text,
  model           text,
  pages           smallint,
  question_count  smallint not null default 0,
  started_at      timestamptz,
  analyzed_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint past_exam_papers_attachment_user_key unique (attachment_id, user_id),
  constraint past_exam_papers_attachment_fk
    foreign key (attachment_id, user_id) references public.attachments (id, user_id) on delete cascade,
  constraint past_exam_papers_label_length check (label is null or char_length(label) between 1 and 120),
  constraint past_exam_papers_kind_check check (exam_kind is null or exam_kind in ('midterm', 'final', 'quiz', 'makeup', 'other')),
  constraint past_exam_papers_year_range check (exam_year is null or exam_year between 1990 and 2100),
  constraint past_exam_papers_status_check check (status in ('pending', 'running', 'done', 'failed')),
  constraint past_exam_papers_error_length check (error is null or char_length(error) <= 500),
  constraint past_exam_papers_method_check check (method is null or method in ('text', 'ocr')),
  constraint past_exam_papers_counts check (question_count between 0 and 200 and (pages is null or pages between 1 and 999))
);

comment on table public.past_exam_papers is
  'Past exam files (attachments) split into questions by the past-exam function; read on the Sınav analizi page, never by a planner.';

create index past_exam_papers_user_idx on public.past_exam_papers (user_id);

create trigger past_exam_papers_set_updated_at
  before update on public.past_exam_papers
  for each row execute function public.set_updated_at();

create table public.past_exam_questions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  attachment_id  uuid not null,
  position       smallint not null,
  number         text not null,
  body           text not null,
  points         numeric(6, 2),
  kind           text not null default 'other',
  topic_id       uuid,
  concepts       text[] not null default '{}',
  page           smallint,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint past_exam_questions_id_user_key unique (id, user_id),
  constraint past_exam_questions_paper_fk
    foreign key (attachment_id, user_id) references public.past_exam_papers (attachment_id, user_id) on delete cascade,
  constraint past_exam_questions_topic_fk
    foreign key (topic_id, user_id) references public.topics (id, user_id) on delete set null (topic_id),
  constraint past_exam_questions_position_range check (position between 0 and 199),
  constraint past_exam_questions_number_length check (char_length(btrim(number)) between 1 and 12),
  constraint past_exam_questions_body_length check (char_length(btrim(body)) between 1 and 8000),
  constraint past_exam_questions_points_range check (points is null or (points >= 0 and points <= 1000)),
  constraint past_exam_questions_kind_check
    check (kind in ('multiple_choice', 'open', 'calculation', 'proof', 'short_answer', 'other')),
  constraint past_exam_questions_concepts_size check (cardinality(concepts) <= 8),
  constraint past_exam_questions_page_range check (page is null or page between 1 and 999)
);

comment on table public.past_exam_questions is
  'The questions of a past exam paper: number, text, points, kind, topic. The student may correct, add and delete them.';

create index past_exam_questions_paper_idx on public.past_exam_questions (attachment_id, position);
create index past_exam_questions_topic_idx on public.past_exam_questions (topic_id) where topic_id is not null;

create trigger past_exam_questions_set_updated_at
  before update on public.past_exam_questions
  for each row execute function public.set_updated_at();

/** At most 80 questions on a paper; the text is kept tidy. */
create or replace function public.past_exam_questions_prepare()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and (select count(*) from public.past_exam_questions q
           where q.attachment_id = new.attachment_id and q.user_id = new.user_id) >= 80 then
    raise exception 'Bir sınav kağıdında en fazla 80 soru tutulabilir.' using errcode = '23514';
  end if;
  new.number := btrim(new.number);
  new.body := btrim(new.body);
  return new;
end;
$$;

create trigger past_exam_questions_prepare
  before insert or update on public.past_exam_questions
  for each row execute function public.past_exam_questions_prepare();

-- ----------------------------------------------------------------------------
-- Access. The analysis is the function's (service role); the student names
-- the paper and fixes the questions.
-- ----------------------------------------------------------------------------
alter table public.past_exam_papers enable row level security;
alter table public.past_exam_questions enable row level security;

revoke all on table public.past_exam_papers, public.past_exam_questions from anon;
revoke all on table public.past_exam_papers, public.past_exam_questions from authenticated;

grant select, delete on public.past_exam_papers to authenticated;
grant update (label, exam_kind, exam_year) on public.past_exam_papers to authenticated;
grant select, delete on public.past_exam_questions to authenticated;
grant insert (id, user_id, attachment_id, position, number, body, points, kind, topic_id, concepts, page)
  on public.past_exam_questions to authenticated;
grant update (position, number, body, points, kind, topic_id, concepts)
  on public.past_exam_questions to authenticated;

create policy "past_exam_papers_select_own" on public.past_exam_papers
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "past_exam_papers_update_own" on public.past_exam_papers
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "past_exam_papers_delete_own" on public.past_exam_papers
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "past_exam_questions_select_own" on public.past_exam_questions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "past_exam_questions_insert_own" on public.past_exam_questions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "past_exam_questions_update_own" on public.past_exam_questions
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "past_exam_questions_delete_own" on public.past_exam_questions
  for delete to authenticated using ((select auth.uid()) = user_id);
