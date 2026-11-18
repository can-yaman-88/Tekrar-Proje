-- =============================================================================
-- Old generated tasks, brought in line with how tasks are made now.
--
-- Weeks of plans were made under rules that have since changed, and it shows
-- on the board: the weekly plan let a language model rename every task, so no
-- two weeks called the same step alike ("Ekle: ME201 Kafes sistemler konsept
-- notu", "10 soruluk sınavı çöz: Gauss"…); the exam sprint had names of its
-- own; plans before learning tasks existed left a topic's concept page and
-- Feynman page as two loose cards; and the old review job left pairs of
-- review tasks — a Feynman page and a quiz — where there is now one five-
-- question review, and "review" tasks on topics still in their loop.
--
-- tidy_generated_tasks puts that right, touching only what the app made:
--
--   1. Names. Planner and sprint tasks get the one name their kind goes by
--      (loopStepTitle / learningTitle / reviewCopy in study-loop.ts), finished
--      ones included, so a topic's history reads the same way throughout.
--   2. Groups. A topic's open, loose concept page and Feynman page from the
--      weekly plan become the steps of one learning task.
--   3. Reviews. On a finished topic, open review tasks the old job or an old
--      plan left ("Tekrar: … — Feynman sayfası / sıradaki sınav") are
--      collapsed into the one five-question review, when nobody has touched
--      them. On a topic still in its loop the old job's are what they always
--      were — its missing steps — and get those steps' names. Finished
--      reviews keep their names: they say what was done then.
--
-- Never touched: the student's own tasks, homework, work found in their files,
-- and the check-in's tasks (their names carry what the student said). Every
-- row changed or removed is copied to task_tidy_backup first, so the tidy can
-- be undone by hand.
-- =============================================================================

create table public.task_tidy_backup (
  task_id           uuid primary key,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  title             text not null,
  instructions      text,
  type              public.task_type not null,
  source            public.task_source not null,
  status            public.task_status not null,
  parent_task_id    uuid,
  target_count      smallint,
  estimated_minutes smallint,
  /** What the tidy did: renamed, regrouped, reviewed (made the one review), removed, created (a new learning task). */
  action            text not null check (action in ('renamed', 'regrouped', 'reviewed', 'removed', 'created')),
  saved_at          timestamptz not null default now()
);

create index task_tidy_backup_user_idx on public.task_tidy_backup (user_id);

-- Server-only: no policies.
alter table public.task_tidy_backup enable row level security;

comment on table public.task_tidy_backup is
  'Each task as it was before tidy_generated_tasks changed or removed it; created learning tasks are listed too.';

-- Nobody has put a hand on it: the same "untouched" the weekly plan and the
-- out-of-cycle switch use before they remove generated work.
create or replace function public.task_untouched(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
     where t.id = p_task_id
       and t.status = 'pending'
       and t.completed_count = 0
       and not t.is_priority
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
       and not exists (select 1 from public.focus_sessions f where f.task_id = t.id)
       and not exists (select 1 from public.attachments a where a.task_id = t.id)
       and not exists (select 1 from public.daily_log_task_updates u where u.task_id = t.id)
       and not exists (select 1 from public.topic_mistakes m where m.task_id = t.id)
  )
$$;

revoke execute on function public.task_untouched(uuid) from public, anon, authenticated;

create or replace function public.tidy_generated_tasks(p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_renamed   integer := 0;
  v_grouped   integer := 0;
  v_reviewed  integer := 0;
  v_removed   integer := 0;
  v_pair      record;
  v_container uuid;
  v_keeper    uuid;
  v_reviews   uuid[];
  v_topic     record;
begin
  -- 3. Reviews first: what they become decides what they are named. A
  --    review is an open task from the review job, or from an old plan's
  --    review pair. On a finished topic whose open reviews are all untouched,
  --    the earliest stays as the one review and the rest go.
  for v_topic in
    select r.user_id, r.topic_id, tp.title as topic_title
      from public.tasks r
      join public.topics tp on tp.id = r.topic_id and tp.user_id = r.user_id
     where (p_user_id is null or r.user_id = p_user_id)
       and r.status in ('pending', 'in_progress')
       and r.parent_task_id is null
       and (r.source = 'spaced_repetition'
            or (r.source = 'ai_weekly_plan' and (r.type = 'spaced_review' or r.title like 'Tekrar:%')))
     group by r.user_id, r.topic_id, tp.title
    having bool_and(public.task_untouched(r.id))
       and (count(*) > 1 or bool_or(r.type <> 'spaced_review' or r.target_count is distinct from 5))
       and public.topic_loop_finished(r.user_id, r.topic_id)
  loop
    select array_agg(r.id order by r.due_date, r.created_at, r.id)
      into v_reviews
      from public.tasks r
     where r.user_id = v_topic.user_id and r.topic_id = v_topic.topic_id
       and r.status in ('pending', 'in_progress')
       and r.parent_task_id is null
       and (r.source = 'spaced_repetition'
            or (r.source = 'ai_weekly_plan' and (r.type = 'spaced_review' or r.title like 'Tekrar:%')));
    v_keeper := v_reviews[1];

    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, case when t.id = v_keeper then 'reviewed' else 'removed' end
      from public.tasks t
     where t.id = any (v_reviews)
    on conflict (task_id) do nothing;

    with gone as (
      delete from public.tasks t
       where t.id = any (v_reviews) and t.id <> v_keeper
      returning 1
    )
    select v_removed + count(*) into v_removed from gone;

    -- Same task as create_due_review_tasks makes (reviewCopy in study-loop.ts).
    update public.tasks
       set type              = 'spaced_review',
           title             = left('Tekrar: ' || v_topic.topic_title || ' — 5 soru', 200),
           instructions      = 'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. '
                                 || 'Takıldığın soruyu "Takıldığın yerler"e yaz.',
           target_count      = 5,
           estimated_minutes = 15
     where id = v_keeper;
    v_reviewed := v_reviewed + 1;
  end loop;

  -- 1. Names. Planner and sprint tasks by kind; the old job's "reviews" on a
  --    topic still in its loop by the step they really are.
  with renamed as (
    select t.id,
           left(case
             when t.type = 'concept_note' then tp.title || ' — konsept sayfasına ekle'
             when t.type = 'feynman' then tp.title || ' — Feynman sayfası yaz'
             when t.type = 'quiz' and t.title ilike '%hoca%' then tp.title || ' — hocanın sorularını çöz'
             when t.type = 'quiz' then tp.title || ' — ' || coalesce(t.target_count, 10) || ' soruluk sınavı çöz'
             when t.type = 'advanced_problems' then tp.title || ' — ileri seviye problemler'
             when t.type = 'learning' then tp.title || ' — öğrenme görevi'
             when t.type = 'spaced_review' then 'Tekrar: ' || tp.title || ' — ' || coalesce(t.target_count, 5) || ' soru'
           end, 200) as title
      from public.tasks t
      join public.topics tp on tp.id = t.topic_id and tp.user_id = t.user_id
     where (p_user_id is null or t.user_id = p_user_id)
       and (
         (t.source in ('ai_weekly_plan', 'exam_cram')
            and t.type in ('concept_note', 'feynman', 'quiz', 'advanced_problems', 'learning', 'spaced_review')
            -- An old plan's review pair ("Tekrar: … — Feynman sayfası") is not a loop step.
            and not (t.type <> 'spaced_review' and t.title like 'Tekrar:%'))
         or (t.source = 'spaced_repetition'
            and t.status in ('pending', 'in_progress')
            and t.type in ('concept_note', 'feynman', 'quiz')
            and not public.topic_loop_finished(t.user_id, t.topic_id))
       )
  ),
  changed as (
    select r.id, r.title from renamed r
      join public.tasks t on t.id = r.id
     where r.title is not null and t.title is distinct from r.title
  ),
  saved as (
    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, 'renamed'
      from public.tasks t join changed c on c.id = t.id
    on conflict (task_id) do nothing
    returning 1
  ),
  updated as (
    update public.tasks t set title = c.title from changed c where t.id = c.id
    returning 1
  )
  select v_renamed + (select count(*) from updated) into v_renamed;

  -- 2. Groups. One open, loose concept page and one open, loose Feynman page of
  --    a topic, both from the weekly plan: one sitting, so one learning task.
  for v_pair in
    select c.user_id, c.topic_id, tp.title as topic_title, c.id as concept_id, f.id as feynman_id,
           greatest(c.due_date, f.due_date) as due_date
      from public.tasks c
      join public.tasks f
        on f.user_id = c.user_id and f.topic_id = c.topic_id
       and f.type = 'feynman' and f.source = 'ai_weekly_plan'
       and f.status in ('pending', 'in_progress') and f.parent_task_id is null
      join public.topics tp on tp.id = c.topic_id and tp.user_id = c.user_id
     where (p_user_id is null or c.user_id = p_user_id)
       and c.type = 'concept_note' and c.source = 'ai_weekly_plan'
       and c.status in ('pending', 'in_progress') and c.parent_task_id is null
       -- Exactly one of each: anything else is not a pair to guess at.
       and (select count(*) from public.tasks x
             where x.user_id = c.user_id and x.topic_id = c.topic_id and x.type = 'concept_note'
               and x.source = 'ai_weekly_plan' and x.status in ('pending', 'in_progress')
               and x.parent_task_id is null) = 1
       and (select count(*) from public.tasks x
             where x.user_id = c.user_id and x.topic_id = c.topic_id and x.type = 'feynman'
               and x.source = 'ai_weekly_plan' and x.status in ('pending', 'in_progress')
               and x.parent_task_id is null) = 1
  loop
    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    select t.id, t.user_id, t.title, t.instructions, t.type, t.source, t.status, t.parent_task_id,
           t.target_count, t.estimated_minutes, 'regrouped'
      from public.tasks t
     where t.id in (v_pair.concept_id, v_pair.feynman_id)
    on conflict (task_id) do nothing;

    -- Same container the weekly plan builds (buildPlanRows): no minutes, no count.
    insert into public.tasks
      (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    values
      (v_pair.user_id, v_pair.topic_id, 'learning', left(v_pair.topic_title || ' — öğrenme görevi', 200),
       'Konsept sayfası ve Feynman anlatımı aynı oturum: önce sayfaya ekle, sonra kapat ve boş kâğıda anlat.',
       null, null, v_pair.due_date, 'ai_weekly_plan')
    returning id into v_container;

    insert into public.task_tidy_backup
      (task_id, user_id, title, instructions, type, source, status, parent_task_id, target_count, estimated_minutes, action)
    values
      (v_container, v_pair.user_id, left(v_pair.topic_title || ' — öğrenme görevi', 200), null, 'learning',
       'ai_weekly_plan', 'pending', null, null, null, 'created');

    -- The parent's status follows its steps (sync_parent_task_status).
    update public.tasks set parent_task_id = v_container where id in (v_pair.concept_id, v_pair.feynman_id);
    v_grouped := v_grouped + 1;
  end loop;

  return jsonb_build_object(
    'renamed', v_renamed,
    'grouped', v_grouped,
    'reviews', v_reviewed,
    'removed', v_removed
  );
end;
$$;

revoke execute on function public.tidy_generated_tasks(uuid) from public, anon, authenticated;

comment on function public.tidy_generated_tasks(uuid) is
  'Brings generated tasks in line with current naming, grouping and the one-review rule; null = every student. Backs up first.';

-- Once, for everyone.
select public.tidy_generated_tasks();
