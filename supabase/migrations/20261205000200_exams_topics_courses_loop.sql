-- Faz 1b · Sınav yönetimi (1.2), döngü koruma/bastırma (2.6), genel konu & görev
-- düzenleme (2.9, KARARLAR #1), konu/ders yönetimi ve geri alma yığınları (2.10).

-- ---------------------------------------------------------------------------
-- 1. Exams: lab_exam kind, rich metadata columns, safe origin_exam_id FK (1.2)
-- ---------------------------------------------------------------------------
alter type public.exam_kind add value if not exists 'lab_exam';

alter table public.exams
  add column duration_minutes smallint,
  add column location text,
  add column format jsonb,
  add column point_table jsonb,
  add constraint exams_duration_minutes_check
    check (duration_minutes is null or duration_minutes between 5 and 600),
  add constraint exams_location_check
    check (location is null or char_length(btrim(location)) <= 120),
  add constraint exams_format_check
    check (
      format is null
      or (jsonb_typeof(format) = 'object' and octet_length(format::text) <= 4096)
    ),
  add constraint exams_point_table_check
    check (
      point_table is null
      or (jsonb_typeof(point_table) = 'array' and octet_length(point_table::text) <= 8192)
    );

comment on column public.exams.duration_minutes is 'Exam duration in minutes (5–600); null when unknown.';
comment on column public.exams.location is 'Exam room or location label (e.g. AB.3); null when unknown.';
comment on column public.exams.format is 'Structured exam format: { openBook?, allowedMaterials?, calculator? }.';
comment on column public.exams.point_table is 'Question point breakdown: [{ label, points, topic? }].';

-- Deleting an exam must only clear origin_exam_id, never tasks.user_id.
alter table public.tasks
  drop constraint if exists tasks_origin_exam_fk;

alter table public.tasks
  add constraint tasks_origin_exam_fk
    foreign key (origin_exam_id, user_id)
    references public.exams (id, user_id)
    on delete set null (origin_exam_id);

-- ---------------------------------------------------------------------------
-- 2. Topics: loop preservation/suppression (2.6), general topic (2.9),
--    chapter & not_covered (2.10). Courses: archived_at (2.10).
-- ---------------------------------------------------------------------------
alter table public.courses
  add column archived_at timestamptz;

create index courses_active_user_idx
  on public.courses (user_id)
  where archived_at is null;

comment on column public.courses.archived_at is 'When set, the course is archived: hidden from active plans, review generation and get_state, but kept intact and restorable.';

alter table public.topics
  add column loop_preserved_steps text[] not null default '{}',
  add column loop_skipped_steps text[] not null default '{}',
  add column review_suppressed_until date,
  add column is_general boolean not null default false,
  add column chapter text,
  add column not_covered boolean not null default false,
  add constraint topics_loop_preserved_steps_check
    check (loop_preserved_steps <@ array['concept_note', 'feynman', 'quiz', 'advanced_problems']),
  add constraint topics_loop_skipped_steps_check
    check (loop_skipped_steps <@ array['concept_note', 'feynman', 'quiz', 'advanced_problems']),
  add constraint topics_chapter_check
    check (chapter is null or char_length(btrim(chapter)) <= 120);

create unique index topics_one_general_per_course_idx
  on public.topics (user_id, course_id)
  where is_general;

comment on column public.topics.loop_preserved_steps is 'Completed study-loop steps preserved when their task was removed with keepLoop=true.';
comment on column public.topics.loop_skipped_steps is 'Study-loop steps intentionally skipped via taskRemovals with keepLoop=true so the topic does not fall back to unstarted.';
comment on column public.topics.review_suppressed_until is 'Spaced-review tasks are not generated for this topic while today < review_suppressed_until.';
comment on column public.topics.is_general is 'Hidden per-course general topic ("Genel") used for course-level tasks without a specific syllabus topic (KARARLAR #1).';
comment on column public.topics.chapter is 'Optional chapter or unit label from the syllabus/textbook (e.g. Ch 6).';
comment on column public.topics.not_covered is 'True when the instructor has not covered this topic yet; planners and review generators skip it.';

alter table public.daily_log_topic_updates
  add column previous_loop_preserved_steps text[],
  add column previous_loop_skipped_steps text[],
  add column previous_review_suppressed_until date;

-- ---------------------------------------------------------------------------
-- 3. General topic RPC (2.9, KARARLAR #1)
-- ---------------------------------------------------------------------------
create or replace function public.course_general_topic(p_course_id uuid) returns uuid
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user uuid := auth.uid();
  v_id   uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_course_id is null then
    raise exception 'course_id is required' using errcode = '22023';
  end if;

  perform 1 from public.courses c where c.id = p_course_id and c.user_id = v_user;
  if not found then
    raise exception 'course % not found', p_course_id using errcode = 'P0002';
  end if;

  select tp.id into v_id
    from public.topics tp
   where tp.user_id = v_user
     and tp.course_id = p_course_id
     and tp.is_general
   limit 1;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.topics
    (user_id, course_id, title, week_number, "position", in_study_cycle, not_covered, is_general)
  values
    (v_user, p_course_id, 'Genel', null, 0, false, true, true)
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select tp.id into v_id
      from public.topics tp
     where tp.user_id = v_user
       and tp.course_id = p_course_id
       and tp.is_general
     limit 1;
  end if;

  return v_id;
end;
$$;

revoke all on function public.course_general_topic(uuid) from public, anon;
grant execute on function public.course_general_topic(uuid) to authenticated, service_role;

comment on function public.course_general_topic(uuid) is 'Lazily returns or creates the hidden per-course general topic ("Genel") for course-level tasks without a specific syllabus topic.';

-- ---------------------------------------------------------------------------
-- 4. Undo batches for manage_topics & manage_courses (2.10, K4)
-- ---------------------------------------------------------------------------
create table public.undo_batches (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  actor         text not null default 'student'
    constraint undo_batches_actor_check
      check (actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')),
  kind          text not null
    constraint undo_batches_kind_check
      check (kind in ('manage_topics', 'manage_courses')),
  label         text not null
    constraint undo_batches_label_check
      check (char_length(btrim(label)) between 1 and 240),
  before_state  jsonb not null default '{}'::jsonb
    constraint undo_batches_before_shape
      check (jsonb_typeof(before_state) = 'object' and octet_length(before_state::text) <= 2097152),
  after_summary jsonb not null default '{}'::jsonb
    constraint undo_batches_after_shape
      check (jsonb_typeof(after_summary) = 'object' and octet_length(after_summary::text) <= 131072),
  reverted_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index undo_batches_user_created_idx
  on public.undo_batches (user_id, created_at desc);

alter table public.undo_batches enable row level security;

revoke all on public.undo_batches from public, anon, authenticated;
grant select on public.undo_batches to authenticated;
grant select, insert, update, delete on public.undo_batches to service_role;

create policy undo_batches_select_own
  on public.undo_batches
  for select to authenticated
  using ((select auth.uid()) = user_id);

comment on table public.undo_batches is 'Atomic undo records for structural study changes (manage_topics, manage_courses), reversed via revert_undo_batch.';

-- Internal helper: merges p_from_ids into p_into_id for p_user and returns a
-- step snapshot consumable by revert_undo_batch.
create or replace function public._merge_topics_step(
  p_user uuid,
  p_from_ids uuid[],
  p_into_id uuid
) returns jsonb
  language plpgsql
  set search_path to ''
as $$
declare
  v_into          public.topics%rowtype;
  v_from_id       uuid;
  v_from          public.topics%rowtype;
  v_from_snaps    jsonb := '[]'::jsonb;
  v_total_tasks   integer := 0;
  v_total_notes   integer := 0;
  v_total_cards   integer := 0;
  v_total_mist    integer := 0;
  v_total_att     integer := 0;
  v_total_exams   integer := 0;
  v_task_ids      uuid[];
  v_note_ids      uuid[];
  v_card_ids      uuid[];
  v_card_rev_ids  uuid[];
  v_mist_ids      uuid[];
  v_att_ids       uuid[];
  v_peq_ids       uuid[];
  v_focus_ids     uuid[];
  v_tre_ids       uuid[];
  v_debrief_ids   uuid[];
  v_auto_ids      uuid[];
  v_nlink_ids     uuid[];
  v_orig_exams    uuid[];
  v_moved_exams   uuid[];
  v_dltu_snaps    jsonb;
  v_clean_from    uuid[];
begin
  if p_into_id is null then
    raise exception 'into topic is required' using errcode = '22023';
  end if;

  select * into v_into
    from public.topics
   where id = p_into_id and user_id = p_user
     for update;
  if not found then
    raise exception 'target topic % not found', p_into_id using errcode = 'P0002';
  end if;
  if v_into.is_general then
    raise exception 'cannot merge into general topic' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x), '{}'::uuid[])
    into v_clean_from
    from unnest(coalesce(p_from_ids, '{}'::uuid[])) as x
   where x is not null;

  if cardinality(v_clean_from) = 0 then
    raise exception 'from topics are required' using errcode = '22023';
  end if;
  if p_into_id = any(v_clean_from) then
    raise exception 'cannot merge a topic into itself' using errcode = '22023';
  end if;

  foreach v_from_id in array v_clean_from loop
    select * into v_from
      from public.topics
     where id = v_from_id and user_id = p_user
       for update;
    if not found then
      raise exception 'source topic % not found', v_from_id using errcode = 'P0002';
    end if;
    if v_from.is_general then
      raise exception 'cannot merge general topic' using errcode = '22023';
    end if;
    if v_from.course_id <> v_into.course_id then
      raise exception 'topics to merge must belong to the same course' using errcode = '22023';
    end if;

    -- Record every affected row id before moving anything so triggers never hide ownership.
    select coalesce(array_agg(id), '{}'::uuid[]) into v_task_ids
      from public.tasks where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_note_ids
      from public.notes where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_card_ids
      from public.cards where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_card_rev_ids
      from public.card_reviews where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_mist_ids
      from public.topic_mistakes where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_att_ids
      from public.attachments where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_peq_ids
      from public.past_exam_questions where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_focus_ids
      from public.focus_sessions where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_tre_ids
      from public.topic_review_events where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_debrief_ids
      from public.session_debriefs where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_auto_ids
      from public.automation_jobs where user_id = p_user and topic_id = v_from_id;
    select coalesce(array_agg(id), '{}'::uuid[]) into v_nlink_ids
      from public.note_links where user_id = p_user and target_topic_id = v_from_id;

    select coalesce(array_agg(et.exam_id), '{}'::uuid[]) into v_orig_exams
      from public.exam_topics et where et.user_id = p_user and et.topic_id = v_from_id;
    select coalesce(array_agg(e_id), '{}'::uuid[]) into v_moved_exams
      from unnest(v_orig_exams) as e_id
     where not exists (
       select 1 from public.exam_topics et2
        where et2.user_id = p_user and et2.topic_id = p_into_id and et2.exam_id = e_id
     );

    select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) into v_dltu_snaps
      from public.daily_log_topic_updates d
     where d.user_id = p_user and d.topic_id = v_from_id;

    -- Move child rows. Tasks MUST move before focus_sessions (focus_sessions_check_topic).
    update public.tasks set topic_id = p_into_id
     where user_id = p_user and id = any(v_task_ids);
    update public.focus_sessions set topic_id = p_into_id
     where user_id = p_user and id = any(v_focus_ids);
    update public.notes set topic_id = p_into_id
     where user_id = p_user and id = any(v_note_ids);
    update public.cards set topic_id = p_into_id
     where user_id = p_user and id = any(v_card_ids);
    update public.card_reviews set topic_id = p_into_id
     where user_id = p_user and id = any(v_card_rev_ids);
    update public.topic_mistakes set topic_id = p_into_id
     where user_id = p_user and id = any(v_mist_ids);
    update public.attachments set topic_id = p_into_id
     where user_id = p_user and id = any(v_att_ids);
    update public.past_exam_questions set topic_id = p_into_id
     where user_id = p_user and id = any(v_peq_ids);
    update public.topic_review_events set topic_id = p_into_id
     where user_id = p_user and id = any(v_tre_ids);
    update public.session_debriefs set topic_id = p_into_id
     where user_id = p_user and id = any(v_debrief_ids);
    update public.automation_jobs set topic_id = p_into_id
     where user_id = p_user and id = any(v_auto_ids);
    update public.note_links set target_topic_id = p_into_id
     where user_id = p_user and id = any(v_nlink_ids);

    if cardinality(v_moved_exams) > 0 then
      insert into public.exam_topics (exam_id, topic_id, user_id)
      select e_id, p_into_id, p_user from unnest(v_moved_exams) as e_id
      on conflict (exam_id, topic_id) do nothing;
    end if;
    delete from public.exam_topics where user_id = p_user and topic_id = v_from_id;

    delete from public.topics where id = v_from_id and user_id = p_user;

    v_from_snaps := v_from_snaps || jsonb_build_array(jsonb_build_object(
      'topic', to_jsonb(v_from),
      'tasks', to_jsonb(v_task_ids),
      'notes', to_jsonb(v_note_ids),
      'cards', to_jsonb(v_card_ids),
      'card_reviews', to_jsonb(v_card_rev_ids),
      'topic_mistakes', to_jsonb(v_mist_ids),
      'attachments', to_jsonb(v_att_ids),
      'past_exam_questions', to_jsonb(v_peq_ids),
      'focus_sessions', to_jsonb(v_focus_ids),
      'topic_review_events', to_jsonb(v_tre_ids),
      'session_debriefs', to_jsonb(v_debrief_ids),
      'automation_jobs', to_jsonb(v_auto_ids),
      'note_links', to_jsonb(v_nlink_ids),
      'orig_exam_ids', to_jsonb(v_orig_exams),
      'moved_exam_ids', to_jsonb(v_moved_exams),
      'daily_log_topic_updates', v_dltu_snaps
    ));

    v_total_tasks := v_total_tasks + cardinality(v_task_ids);
    v_total_notes := v_total_notes + cardinality(v_note_ids);
    v_total_cards := v_total_cards + cardinality(v_card_ids);
    v_total_mist  := v_total_mist + cardinality(v_mist_ids);
    v_total_att   := v_total_att + cardinality(v_att_ids);
    v_total_exams := v_total_exams + cardinality(v_moved_exams);
  end loop;

  return jsonb_build_object(
    'op', 'topic_merge',
    'into_id', p_into_id,
    'sources', v_from_snaps,
    'moved', jsonb_build_object(
      'tasks', v_total_tasks,
      'notes', v_total_notes,
      'cards', v_total_cards,
      'mistakes', v_total_mist,
      'attachments', v_total_att,
      'exams', v_total_exams
    )
  );
end;
$$;

revoke all on function public._merge_topics_step(uuid, uuid[], uuid) from public, anon, authenticated;

create or replace function public.merge_topics(
  p_from_ids uuid[],
  p_into_id uuid,
  p_actor text default 'student',
  p_label text default null
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user     uuid := auth.uid();
  v_step     jsonb;
  v_batch_id uuid;
  v_into_t   text;
  v_label    text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select title into v_into_t from public.topics where id = p_into_id and user_id = v_user;
  v_step := public._merge_topics_step(v_user, p_from_ids, p_into_id);
  v_label := left(coalesce(nullif(btrim(coalesce(p_label, '')), ''), 'Konular birleştirildi: ' || coalesce(v_into_t, '')), 240);

  insert into public.undo_batches (user_id, actor, kind, label, before_state, after_summary)
  values (
    v_user,
    case when p_actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
         then p_actor else 'student' end,
    'manage_topics',
    v_label,
    jsonb_build_object('steps', jsonb_build_array(v_step)),
    jsonb_build_object('into_id', p_into_id, 'merged_count', jsonb_array_length(v_step -> 'sources'), 'moved', v_step -> 'moved')
  )
  returning id into v_batch_id;

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'into_id', p_into_id,
    'merged_count', jsonb_array_length(v_step -> 'sources'),
    'moved', v_step -> 'moved'
  );
end;
$$;

revoke all on function public.merge_topics(uuid[], uuid, text, text) from public, anon;
grant execute on function public.merge_topics(uuid[], uuid, text, text) to authenticated, service_role;

create or replace function public.apply_topic_course_batch(
  p_kind text,
  p_label text,
  p_actor text default 'student',
  p_ops jsonb default '{}'::jsonb
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user          uuid := auth.uid();
  v_actor         text;
  v_steps         jsonb := '[]'::jsonb;
  v_created_ids   uuid[] := '{}';
  v_updated_ids   uuid[] := '{}';
  v_merged_count  integer := 0;
  v_marked_ids    uuid[] := '{}';
  v_deleted_ids   uuid[] := '{}';
  v_archived_ids  uuid[] := '{}';
  v_restored_ids  uuid[] := '{}';
  v_item          jsonb;
  v_id            uuid;
  v_course_id     uuid;
  v_topic         public.topics%rowtype;
  v_course        public.courses%rowtype;
  v_week          smallint;
  v_pos           smallint;
  v_step          jsonb;
  v_del_tasks     jsonb;
  v_del_mistakes  jsonb;
  v_del_att       jsonb;
  v_del_tre       jsonb;
  v_del_debriefs  jsonb;
  v_del_exams     uuid[];
  v_del_notes     uuid[];
  v_del_cards     uuid[];
  v_del_crevs     uuid[];
  v_del_peqs      uuid[];
  v_del_focus     uuid[];
  v_del_autos     uuid[];
  v_del_dltu      jsonb;
  v_batch_id      uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_kind not in ('manage_topics', 'manage_courses') then
    raise exception 'invalid batch kind %', p_kind using errcode = '22023';
  end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'object' then
    raise exception 'p_ops must be a JSON object' using errcode = '22023';
  end if;

  v_actor := case
    when p_actor in ('student', 'claude_chat', 'claude_scheduled', 'tekrar_assistant', 'system')
    then p_actor else 'student'
  end;

  if p_kind = 'manage_topics' then
    -- 1. Create topics
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'create', '[]'::jsonb)) loop
      v_course_id := (v_item ->> 'course_id')::uuid;
      perform 1 from public.courses c where c.id = v_course_id and c.user_id = v_user;
      if not found then
        raise exception 'course % not found', v_course_id using errcode = 'P0002';
      end if;

      v_week := (v_item ->> 'week_number')::smallint;
      if v_item ? 'position' and (v_item ->> 'position') is not null then
        v_pos := (v_item ->> 'position')::smallint;
      else
        select coalesce(max(t."position") + 1, 0)::smallint into v_pos
          from public.topics t
         where t.user_id = v_user
           and t.course_id = v_course_id
           and t.week_number is not distinct from v_week;
      end if;

      v_id := coalesce((v_item ->> 'id')::uuid, gen_random_uuid());
      insert into public.topics
        (id, user_id, course_id, title, week_number, "position", chapter, in_study_cycle, not_covered)
      values (
        v_id,
        v_user,
        v_course_id,
        left(btrim(v_item ->> 'title'), 200),
        v_week,
        v_pos,
        nullif(left(btrim(coalesce(v_item ->> 'chapter', '')), 120), ''),
        coalesce((v_item ->> 'in_study_cycle')::boolean, true),
        coalesce((v_item ->> 'not_covered')::boolean, false)
      );

      v_created_ids := v_created_ids || v_id;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object(
        'op', 'topic_create',
        'topic_id', v_id
      ));
    end loop;

    -- 2. Update topics
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'update', '[]'::jsonb)) loop
      v_id := (v_item ->> 'topic_id')::uuid;
      select * into v_topic from public.topics where id = v_id and user_id = v_user for update;
      if not found then
        raise exception 'topic % not found', v_id using errcode = 'P0002';
      end if;
      if v_topic.is_general then
        raise exception 'cannot modify general topic' using errcode = '22023';
      end if;

      v_week := case when v_item ? 'week_number' then (v_item ->> 'week_number')::smallint else v_topic.week_number end;
      v_pos := case when v_item ? 'position' and (v_item ->> 'position') is not null
                    then (v_item ->> 'position')::smallint else v_topic."position" end;

      -- Avoid unique collision on (course_id, week_number, position) when moving weeks without explicit position.
      if v_week is distinct from v_topic.week_number and not (v_item ? 'position') then
        if exists (
          select 1 from public.topics t2
           where t2.user_id = v_user and t2.course_id = v_topic.course_id
             and t2.week_number is not distinct from v_week and t2."position" = v_pos
             and t2.id <> v_topic.id
        ) then
          select coalesce(max(t2."position") + 1, 0)::smallint into v_pos
            from public.topics t2
           where t2.user_id = v_user and t2.course_id = v_topic.course_id
             and t2.week_number is not distinct from v_week;
        end if;
      end if;

      v_steps := v_steps || jsonb_build_array(jsonb_build_object(
        'op', 'topic_update',
        'topic_id', v_id,
        'before', jsonb_build_object(
          'title', v_topic.title,
          'week_number', v_topic.week_number,
          'position', v_topic."position",
          'chapter', v_topic.chapter,
          'in_study_cycle', v_topic.in_study_cycle,
          'not_covered', v_topic.not_covered
        )
      ));

      update public.topics
         set title          = case when v_item ? 'title' and (v_item ->> 'title') is not null
                                   then left(btrim(v_item ->> 'title'), 200) else title end,
             week_number    = v_week,
             "position"     = v_pos,
             chapter        = case when v_item ? 'chapter'
                                   then nullif(left(btrim(coalesce(v_item ->> 'chapter', '')), 120), '')
                                   else chapter end,
             in_study_cycle = case when v_item ? 'in_study_cycle' and (v_item ->> 'in_study_cycle') is not null
                                   then (v_item ->> 'in_study_cycle')::boolean else in_study_cycle end,
             not_covered    = case when v_item ? 'not_covered' and (v_item ->> 'not_covered') is not null
                                   then (v_item ->> 'not_covered')::boolean else not_covered end
       where id = v_id and user_id = v_user;

      v_updated_ids := v_updated_ids || v_id;
    end loop;

    -- 3. Mark not_covered
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'mark_not_covered', '[]'::jsonb)) loop
      v_id := (v_item ->> 'topic_id')::uuid;
      select * into v_topic from public.topics where id = v_id and user_id = v_user for update;
      if not found then
        raise exception 'topic % not found', v_id using errcode = 'P0002';
      end if;
      if v_topic.is_general then
        raise exception 'cannot modify general topic' using errcode = '22023';
      end if;

      v_steps := v_steps || jsonb_build_array(jsonb_build_object(
        'op', 'topic_update',
        'topic_id', v_id,
        'before', jsonb_build_object(
          'title', v_topic.title,
          'week_number', v_topic.week_number,
          'position', v_topic."position",
          'chapter', v_topic.chapter,
          'in_study_cycle', v_topic.in_study_cycle,
          'not_covered', v_topic.not_covered
        )
      ));

      update public.topics
         set not_covered = coalesce((v_item ->> 'not_covered')::boolean, true)
       where id = v_id and user_id = v_user;

      v_marked_ids := v_marked_ids || v_id;
    end loop;

    -- 4. Merge topics
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'merge', '[]'::jsonb)) loop
      v_step := public._merge_topics_step(
        v_user,
        array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_item -> 'from_ids', '[]'::jsonb)) as x),
        (v_item ->> 'into_id')::uuid
      );
      v_steps := v_steps || jsonb_build_array(v_step);
      v_merged_count := v_merged_count + jsonb_array_length(v_step -> 'sources');
    end loop;

    -- 5. Delete topics (with full snapshot of cascaded children for atomic undo)
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'delete', '[]'::jsonb)) loop
      v_id := (v_item #>> '{}')::uuid;
      select * into v_topic from public.topics where id = v_id and user_id = v_user for update;
      if not found then
        raise exception 'topic % not found', v_id using errcode = 'P0002';
      end if;
      if v_topic.is_general then
        raise exception 'cannot delete general topic' using errcode = '22023';
      end if;

      select coalesce(jsonb_agg(to_jsonb(t) order by (t.parent_task_id is not null), t.created_at), '[]'::jsonb)
        into v_del_tasks from public.tasks t where t.user_id = v_user and t.topic_id = v_id;
      select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
        into v_del_mistakes from public.topic_mistakes m where m.user_id = v_user and m.topic_id = v_id;
      select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb)
        into v_del_att from public.attachments a where a.user_id = v_user and a.topic_id = v_id;
      select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb)
        into v_del_tre from public.topic_review_events e where e.user_id = v_user and e.topic_id = v_id;
      select coalesce(jsonb_agg(to_jsonb(sd)), '[]'::jsonb)
        into v_del_debriefs from public.session_debriefs sd where sd.user_id = v_user and sd.topic_id = v_id;
      select coalesce(array_agg(et.exam_id), '{}'::uuid[])
        into v_del_exams from public.exam_topics et where et.user_id = v_user and et.topic_id = v_id;
      select coalesce(array_agg(n.id), '{}'::uuid[])
        into v_del_notes from public.notes n where n.user_id = v_user and n.topic_id = v_id;
      select coalesce(array_agg(c.id), '{}'::uuid[])
        into v_del_cards from public.cards c where c.user_id = v_user and c.topic_id = v_id;
      select coalesce(array_agg(cr.id), '{}'::uuid[])
        into v_del_crevs from public.card_reviews cr where cr.user_id = v_user and cr.topic_id = v_id;
      select coalesce(array_agg(pq.id), '{}'::uuid[])
        into v_del_peqs from public.past_exam_questions pq where pq.user_id = v_user and pq.topic_id = v_id;
      select coalesce(array_agg(fs.id), '{}'::uuid[])
        into v_del_focus from public.focus_sessions fs where fs.user_id = v_user and fs.topic_id = v_id;
      select coalesce(array_agg(aj.id), '{}'::uuid[])
        into v_del_autos from public.automation_jobs aj where aj.user_id = v_user and aj.topic_id = v_id;
      select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
        into v_del_dltu from public.daily_log_topic_updates d where d.user_id = v_user and d.topic_id = v_id;

      delete from public.topics where id = v_id and user_id = v_user;

      v_deleted_ids := v_deleted_ids || v_id;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object(
        'op', 'topic_delete',
        'topic', to_jsonb(v_topic),
        'tasks', v_del_tasks,
        'topic_mistakes', v_del_mistakes,
        'attachments', v_del_att,
        'topic_review_events', v_del_tre,
        'session_debriefs', v_del_debriefs,
        'exam_ids', to_jsonb(v_del_exams),
        'notes', to_jsonb(v_del_notes),
        'cards', to_jsonb(v_del_cards),
        'card_reviews', to_jsonb(v_del_crevs),
        'past_exam_questions', to_jsonb(v_del_peqs),
        'focus_sessions', to_jsonb(v_del_focus),
        'automation_jobs', to_jsonb(v_del_autos),
        'daily_log_topic_updates', v_del_dltu
      ));
    end loop;

  elsif p_kind = 'manage_courses' then
    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'archive', '[]'::jsonb)) loop
      v_id := (v_item #>> '{}')::uuid;
      select * into v_course from public.courses where id = v_id and user_id = v_user for update;
      if not found then
        raise exception 'course % not found', v_id using errcode = 'P0002';
      end if;
      if v_course.archived_at is null then
        v_steps := v_steps || jsonb_build_array(jsonb_build_object(
          'op', 'course_archive',
          'course_id', v_id,
          'previous_archived_at', v_course.archived_at
        ));
        update public.courses set archived_at = now() where id = v_id and user_id = v_user;
        v_archived_ids := v_archived_ids || v_id;
      end if;
    end loop;

    for v_item in select * from jsonb_array_elements(coalesce(p_ops -> 'restore', '[]'::jsonb)) loop
      v_id := (v_item #>> '{}')::uuid;
      select * into v_course from public.courses where id = v_id and user_id = v_user for update;
      if not found then
        raise exception 'course % not found', v_id using errcode = 'P0002';
      end if;
      if v_course.archived_at is not null then
        v_steps := v_steps || jsonb_build_array(jsonb_build_object(
          'op', 'course_archive',
          'course_id', v_id,
          'previous_archived_at', v_course.archived_at
        ));
        update public.courses set archived_at = null where id = v_id and user_id = v_user;
        v_restored_ids := v_restored_ids || v_id;
      end if;
    end loop;
  end if;

  if jsonb_array_length(v_steps) = 0 then
    return jsonb_build_object(
      'batch_id', null,
      'changed', 0,
      'created_ids', to_jsonb(v_created_ids),
      'updated_ids', to_jsonb(v_updated_ids),
      'merged_count', v_merged_count,
      'marked_ids', to_jsonb(v_marked_ids),
      'deleted_ids', to_jsonb(v_deleted_ids),
      'archived_ids', to_jsonb(v_archived_ids),
      'restored_ids', to_jsonb(v_restored_ids)
    );
  end if;

  insert into public.undo_batches (user_id, actor, kind, label, before_state, after_summary)
  values (
    v_user,
    v_actor,
    p_kind,
    left(coalesce(nullif(btrim(coalesce(p_label, '')), ''), p_kind), 240),
    jsonb_build_object('steps', v_steps),
    jsonb_build_object(
      'created_ids', to_jsonb(v_created_ids),
      'updated_ids', to_jsonb(v_updated_ids),
      'merged_count', v_merged_count,
      'marked_ids', to_jsonb(v_marked_ids),
      'deleted_ids', to_jsonb(v_deleted_ids),
      'archived_ids', to_jsonb(v_archived_ids),
      'restored_ids', to_jsonb(v_restored_ids)
    )
  )
  returning id into v_batch_id;

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'changed', jsonb_array_length(v_steps),
    'created_ids', to_jsonb(v_created_ids),
    'updated_ids', to_jsonb(v_updated_ids),
    'merged_count', v_merged_count,
    'marked_ids', to_jsonb(v_marked_ids),
    'deleted_ids', to_jsonb(v_deleted_ids),
    'archived_ids', to_jsonb(v_archived_ids),
    'restored_ids', to_jsonb(v_restored_ids)
  );
end;
$$;

revoke all on function public.apply_topic_course_batch(text, text, text, jsonb) from public, anon;
grant execute on function public.apply_topic_course_batch(text, text, text, jsonb) to authenticated, service_role;

create or replace function public.revert_undo_batch(p_batch_id uuid) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user     uuid := auth.uid();
  v_batch    public.undo_batches%rowtype;
  v_steps    jsonb;
  v_len      integer;
  v_idx      integer;
  v_step     jsonb;
  v_op       text;
  v_src      jsonb;
  v_tp       jsonb;
  v_tp_id    uuid;
  v_into_id  uuid;
  v_pos      smallint;
  v_reverted integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_batch
    from public.undo_batches
   where id = p_batch_id and user_id = v_user
     for update;

  if not found then
    raise exception 'undo batch % not found', p_batch_id using errcode = 'P0002';
  end if;
  if v_batch.reverted_at is not null then
    raise exception 'undo batch % was already reverted', p_batch_id using errcode = '55000';
  end if;

  v_steps := coalesce(v_batch.before_state -> 'steps', '[]'::jsonb);
  v_len := jsonb_array_length(v_steps);

  for v_idx in reverse (v_len - 1)..0 loop
    exit when v_idx < 0;
    v_step := v_steps -> v_idx;
    v_op := v_step ->> 'op';

    if v_op = 'topic_create' then
      v_tp_id := (v_step ->> 'topic_id')::uuid;
      -- Only remove if no student work was added to it since creation.
      delete from public.topics t
       where t.id = v_tp_id and t.user_id = v_user
         and not exists (select 1 from public.tasks k where k.topic_id = t.id and k.user_id = v_user)
         and not exists (select 1 from public.notes n where n.topic_id = t.id and n.user_id = v_user)
         and not exists (select 1 from public.cards c where c.topic_id = t.id and c.user_id = v_user);
      v_reverted := v_reverted + 1;

    elsif v_op = 'topic_update' then
      v_tp_id := (v_step ->> 'topic_id')::uuid;
      v_tp := v_step -> 'before';
      v_pos := (v_tp ->> 'position')::smallint;
      if exists (
        select 1 from public.topics t2
         where t2.user_id = v_user
           and t2.course_id = (select course_id from public.topics where id = v_tp_id and user_id = v_user)
           and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint
           and t2."position" = v_pos
           and t2.id <> v_tp_id
      ) then
        select coalesce(max(t2."position") + 1, 0)::smallint into v_pos
          from public.topics t2
         where t2.user_id = v_user
           and t2.course_id = (select course_id from public.topics where id = v_tp_id and user_id = v_user)
           and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint;
      end if;

      update public.topics
         set title          = v_tp ->> 'title',
             week_number    = (v_tp ->> 'week_number')::smallint,
             "position"     = v_pos,
             chapter        = v_tp ->> 'chapter',
             in_study_cycle = coalesce((v_tp ->> 'in_study_cycle')::boolean, in_study_cycle),
             not_covered    = coalesce((v_tp ->> 'not_covered')::boolean, not_covered)
       where id = v_tp_id and user_id = v_user;
      v_reverted := v_reverted + 1;

    elsif v_op = 'topic_merge' then
      v_into_id := (v_step ->> 'into_id')::uuid;
      for v_src in select * from jsonb_array_elements(coalesce(v_step -> 'sources', '[]'::jsonb)) loop
        v_tp := v_src -> 'topic';
        v_tp_id := (v_tp ->> 'id')::uuid;

        if exists (select 1 from public.courses c where c.id = (v_tp ->> 'course_id')::uuid and c.user_id = v_user) then
          v_pos := coalesce((v_tp ->> 'position')::smallint, 0);
          if exists (
            select 1 from public.topics t2
             where t2.user_id = v_user
               and t2.course_id = (v_tp ->> 'course_id')::uuid
               and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint
               and t2."position" = v_pos
          ) then
            select coalesce(max(t2."position") + 1, 0)::smallint into v_pos
              from public.topics t2
             where t2.user_id = v_user
               and t2.course_id = (v_tp ->> 'course_id')::uuid
               and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint;
          end if;

          insert into public.topics
            (id, user_id, course_id, title, week_number, "position", ease_factor, interval_days,
             repetitions, next_review_on, last_reviewed_at, created_at, has_advanced_material,
             review_task_on, in_study_cycle, loop_preserved_steps, loop_skipped_steps,
             review_suppressed_until, is_general, chapter, not_covered)
          values (
            v_tp_id,
            v_user,
            (v_tp ->> 'course_id')::uuid,
            v_tp ->> 'title',
            (v_tp ->> 'week_number')::smallint,
            v_pos,
            coalesce((v_tp ->> 'ease_factor')::numeric, 2.50),
            coalesce((v_tp ->> 'interval_days')::integer, 0),
            coalesce((v_tp ->> 'repetitions')::integer, 0),
            (v_tp ->> 'next_review_on')::date,
            (v_tp ->> 'last_reviewed_at')::timestamptz,
            coalesce((v_tp ->> 'created_at')::timestamptz, now()),
            coalesce((v_tp ->> 'has_advanced_material')::boolean, false),
            (v_tp ->> 'review_task_on')::date,
            coalesce((v_tp ->> 'in_study_cycle')::boolean, true),
            coalesce(array(select jsonb_array_elements_text(coalesce(v_tp -> 'loop_preserved_steps', '[]'::jsonb))), '{}'::text[]),
            coalesce(array(select jsonb_array_elements_text(coalesce(v_tp -> 'loop_skipped_steps', '[]'::jsonb))), '{}'::text[]),
            (v_tp ->> 'review_suppressed_until')::date,
            coalesce((v_tp ->> 'is_general')::boolean, false),
            v_tp ->> 'chapter',
            coalesce((v_tp ->> 'not_covered')::boolean, false)
          )
          on conflict (id) do nothing;

          -- Tasks back first so focus_sessions_check_topic passes.
          update public.tasks set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'tasks', '[]'::jsonb)) as x));
          update public.focus_sessions set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'focus_sessions', '[]'::jsonb)) as x));
          update public.notes set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'notes', '[]'::jsonb)) as x));
          update public.cards set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'cards', '[]'::jsonb)) as x));
          update public.card_reviews set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'card_reviews', '[]'::jsonb)) as x));
          update public.topic_mistakes set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'topic_mistakes', '[]'::jsonb)) as x));
          update public.attachments set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'attachments', '[]'::jsonb)) as x));
          update public.past_exam_questions set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'past_exam_questions', '[]'::jsonb)) as x));
          update public.topic_review_events set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'topic_review_events', '[]'::jsonb)) as x));
          update public.session_debriefs set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'session_debriefs', '[]'::jsonb)) as x));
          update public.automation_jobs set topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'automation_jobs', '[]'::jsonb)) as x));
          update public.note_links set target_topic_id = v_tp_id
           where user_id = v_user
             and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'note_links', '[]'::jsonb)) as x));

          delete from public.exam_topics
           where user_id = v_user
             and topic_id = v_into_id
             and exam_id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_src -> 'moved_exam_ids', '[]'::jsonb)) as x));

          insert into public.exam_topics (exam_id, topic_id, user_id)
          select e.id, v_tp_id, v_user
            from jsonb_array_elements_text(coalesce(v_src -> 'orig_exam_ids', '[]'::jsonb)) as x(val)
            join public.exams e on e.id = x.val::uuid and e.user_id = v_user
          on conflict (exam_id, topic_id) do nothing;

          insert into public.daily_log_topic_updates
            (id, user_id, daily_log_id, topic_id, previous_ease_factor, previous_interval_days,
             previous_repetitions, previous_next_review_on, previous_last_reviewed_at,
             previous_has_advanced_material, previous_loop_preserved_steps,
             previous_loop_skipped_steps, previous_review_suppressed_until, created_at)
          select (d ->> 'id')::uuid, v_user, (d ->> 'daily_log_id')::uuid, v_tp_id,
                 (d ->> 'previous_ease_factor')::numeric,
                 (d ->> 'previous_interval_days')::integer,
                 (d ->> 'previous_repetitions')::integer,
                 (d ->> 'previous_next_review_on')::date,
                 (d ->> 'previous_last_reviewed_at')::timestamptz,
                 coalesce((d ->> 'previous_has_advanced_material')::boolean, false),
                 case when d -> 'previous_loop_preserved_steps' is not null and jsonb_typeof(d -> 'previous_loop_preserved_steps') = 'array'
                      then array(select jsonb_array_elements_text(d -> 'previous_loop_preserved_steps')) end,
                 case when d -> 'previous_loop_skipped_steps' is not null and jsonb_typeof(d -> 'previous_loop_skipped_steps') = 'array'
                      then array(select jsonb_array_elements_text(d -> 'previous_loop_skipped_steps')) end,
                 (d ->> 'previous_review_suppressed_until')::date,
                 coalesce((d ->> 'created_at')::timestamptz, now())
            from jsonb_array_elements(coalesce(v_src -> 'daily_log_topic_updates', '[]'::jsonb)) as d
            join public.daily_logs dl on dl.id = (d ->> 'daily_log_id')::uuid and dl.user_id = v_user
          on conflict (daily_log_id, topic_id) do nothing;
        end if;
      end loop;
      v_reverted := v_reverted + 1;

    elsif v_op = 'topic_delete' then
      v_tp := v_step -> 'topic';
      v_tp_id := (v_tp ->> 'id')::uuid;

      if exists (select 1 from public.courses c where c.id = (v_tp ->> 'course_id')::uuid and c.user_id = v_user) then
        v_pos := coalesce((v_tp ->> 'position')::smallint, 0);
        if exists (
          select 1 from public.topics t2
           where t2.user_id = v_user
             and t2.course_id = (v_tp ->> 'course_id')::uuid
             and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint
             and t2."position" = v_pos
        ) then
          select coalesce(max(t2."position") + 1, 0)::smallint into v_pos
            from public.topics t2
           where t2.user_id = v_user
             and t2.course_id = (v_tp ->> 'course_id')::uuid
             and t2.week_number is not distinct from (v_tp ->> 'week_number')::smallint;
        end if;

        insert into public.topics
          (id, user_id, course_id, title, week_number, "position", ease_factor, interval_days,
           repetitions, next_review_on, last_reviewed_at, created_at, has_advanced_material,
           review_task_on, in_study_cycle, loop_preserved_steps, loop_skipped_steps,
           review_suppressed_until, is_general, chapter, not_covered)
        values (
          v_tp_id,
          v_user,
          (v_tp ->> 'course_id')::uuid,
          v_tp ->> 'title',
          (v_tp ->> 'week_number')::smallint,
          v_pos,
          coalesce((v_tp ->> 'ease_factor')::numeric, 2.50),
          coalesce((v_tp ->> 'interval_days')::integer, 0),
          coalesce((v_tp ->> 'repetitions')::integer, 0),
          (v_tp ->> 'next_review_on')::date,
          (v_tp ->> 'last_reviewed_at')::timestamptz,
          coalesce((v_tp ->> 'created_at')::timestamptz, now()),
          coalesce((v_tp ->> 'has_advanced_material')::boolean, false),
          (v_tp ->> 'review_task_on')::date,
          coalesce((v_tp ->> 'in_study_cycle')::boolean, true),
          coalesce(array(select jsonb_array_elements_text(coalesce(v_tp -> 'loop_preserved_steps', '[]'::jsonb))), '{}'::text[]),
          coalesce(array(select jsonb_array_elements_text(coalesce(v_tp -> 'loop_skipped_steps', '[]'::jsonb))), '{}'::text[]),
          (v_tp ->> 'review_suppressed_until')::date,
          coalesce((v_tp ->> 'is_general')::boolean, false),
          v_tp ->> 'chapter',
          coalesce((v_tp ->> 'not_covered')::boolean, false)
        )
        on conflict (id) do nothing;

        -- Restore tasks: parents first, then children.
        insert into public.tasks
          (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
           completed_count, correct_count, estimated_minutes, due_date, starts_on, status,
           confidence_level, source, is_priority, pinned, is_extra, score_passed,
           completed_at, created_at)
        select (k ->> 'id')::uuid, v_user, v_tp_id, null,
               (k ->> 'type')::public.task_type, k ->> 'title', k ->> 'instructions',
               (k ->> 'target_count')::smallint, coalesce((k ->> 'completed_count')::smallint, 0),
               (k ->> 'correct_count')::smallint, (k ->> 'estimated_minutes')::smallint,
               (k ->> 'due_date')::date, (k ->> 'starts_on')::date,
               (k ->> 'status')::public.task_status, (k ->> 'confidence_level')::smallint,
               (k ->> 'source')::public.task_source,
               coalesce((k ->> 'is_priority')::boolean, false),
               coalesce((k ->> 'pinned')::boolean, false),
               coalesce((k ->> 'is_extra')::boolean, false),
               (k ->> 'score_passed')::boolean,
               (k ->> 'completed_at')::timestamptz,
               coalesce((k ->> 'created_at')::timestamptz, now())
          from jsonb_array_elements(coalesce(v_step -> 'tasks', '[]'::jsonb)) as k
         where k ->> 'parent_task_id' is null
        on conflict (id) do nothing;

        insert into public.tasks
          (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
           completed_count, correct_count, estimated_minutes, due_date, starts_on, status,
           confidence_level, source, is_priority, pinned, is_extra, score_passed,
           completed_at, created_at)
        select (k ->> 'id')::uuid, v_user, v_tp_id, (k ->> 'parent_task_id')::uuid,
               (k ->> 'type')::public.task_type, k ->> 'title', k ->> 'instructions',
               (k ->> 'target_count')::smallint, coalesce((k ->> 'completed_count')::smallint, 0),
               (k ->> 'correct_count')::smallint, (k ->> 'estimated_minutes')::smallint,
               (k ->> 'due_date')::date, (k ->> 'starts_on')::date,
               (k ->> 'status')::public.task_status, (k ->> 'confidence_level')::smallint,
               (k ->> 'source')::public.task_source,
               coalesce((k ->> 'is_priority')::boolean, false),
               coalesce((k ->> 'pinned')::boolean, false),
               coalesce((k ->> 'is_extra')::boolean, false),
               (k ->> 'score_passed')::boolean,
               (k ->> 'completed_at')::timestamptz,
               coalesce((k ->> 'created_at')::timestamptz, now())
          from jsonb_array_elements(coalesce(v_step -> 'tasks', '[]'::jsonb)) as k
         where k ->> 'parent_task_id' is not null
           and exists (select 1 from public.tasks p where p.id = (k ->> 'parent_task_id')::uuid and p.user_id = v_user)
        on conflict (id) do nothing;

        insert into public.topic_mistakes
          (id, user_id, topic_id, body, concept, correction, resolved_at, created_at)
        select (m ->> 'id')::uuid, v_user, v_tp_id, m ->> 'body', m ->> 'concept',
               m ->> 'correction', (m ->> 'resolved_at')::timestamptz,
               coalesce((m ->> 'created_at')::timestamptz, now())
          from jsonb_array_elements(coalesce(v_step -> 'topic_mistakes', '[]'::jsonb)) as m
        on conflict (id) do nothing;

        insert into public.attachments
          (id, user_id, course_id, topic_id, task_id, kind, title, url, storage_path, mime_type,
           size_bytes, category, no_handwriting, starred_at, origin, content_sha256, page_count,
           note, created_at)
        select (a ->> 'id')::uuid, v_user, (a ->> 'course_id')::uuid, v_tp_id,
               case when exists (select 1 from public.tasks t where t.id = (a ->> 'task_id')::uuid and t.user_id = v_user)
                    then (a ->> 'task_id')::uuid end,
               (a ->> 'kind')::public.attachment_kind, a ->> 'title', a ->> 'url',
               a ->> 'storage_path', a ->> 'mime_type', (a ->> 'size_bytes')::integer,
               coalesce(a ->> 'category', 'other'),
               coalesce((a ->> 'no_handwriting')::boolean, false),
               (a ->> 'starred_at')::timestamptz,
               coalesce(a ->> 'origin', 'upload'),
               a ->> 'content_sha256', (a ->> 'page_count')::integer,
               a ->> 'note', coalesce((a ->> 'created_at')::timestamptz, now())
          from jsonb_array_elements(coalesce(v_step -> 'attachments', '[]'::jsonb)) as a
        on conflict (id) do nothing;

        insert into public.exam_topics (exam_id, topic_id, user_id)
        select e.id, v_tp_id, v_user
          from jsonb_array_elements_text(coalesce(v_step -> 'exam_ids', '[]'::jsonb)) as x(val)
          join public.exams e on e.id = x.val::uuid and e.user_id = v_user
        on conflict (exam_id, topic_id) do nothing;

        update public.notes set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'notes', '[]'::jsonb)) as x));
        update public.cards set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'cards', '[]'::jsonb)) as x));
        update public.card_reviews set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'card_reviews', '[]'::jsonb)) as x));
        update public.past_exam_questions set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'past_exam_questions', '[]'::jsonb)) as x));
        update public.focus_sessions set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'focus_sessions', '[]'::jsonb)) as x));
        update public.automation_jobs set topic_id = v_tp_id
         where user_id = v_user and topic_id is null
           and id = any(array(select (x)::uuid from jsonb_array_elements_text(coalesce(v_step -> 'automation_jobs', '[]'::jsonb)) as x));
      end if;
      v_reverted := v_reverted + 1;

    elsif v_op = 'course_archive' then
      update public.courses
         set archived_at = (v_step ->> 'previous_archived_at')::timestamptz
       where id = (v_step ->> 'course_id')::uuid
         and user_id = v_user;
      v_reverted := v_reverted + 1;
    end if;
  end loop;

  update public.undo_batches
     set reverted_at = now()
   where id = p_batch_id and user_id = v_user;

  return jsonb_build_object('batch_id', p_batch_id, 'reverted_steps', v_reverted);
end;
$$;

revoke all on function public.revert_undo_batch(uuid) from public, anon;
grant execute on function public.revert_undo_batch(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Loop & review functions (2.6, 2.9, 2.10)
--    Base: _girdi/SEMA.sql latest definitions.
-- ---------------------------------------------------------------------------
create or replace function public.topic_loop_finished(
  p_user_id uuid,
  p_topic_id uuid,
  p_except_task uuid default null::uuid
) returns boolean
  language sql stable security definer
  set search_path to ''
as $$
  select (
           exists (
             select 1 from public.tasks f
              where f.user_id = p_user_id and f.topic_id = p_topic_id and f.status = 'completed'
                and not f.is_extra
                and f.type in ('feynman', 'derivation', 'learning')
                and f.id is distinct from p_except_task
           )
           or exists (
             select 1 from public.topics tp
              where tp.user_id = p_user_id and tp.id = p_topic_id
                and 'feynman' = any(tp.loop_preserved_steps || tp.loop_skipped_steps)
           )
         )
     and (
           exists (
             select 1 from public.tasks q
              where q.user_id = p_user_id and q.topic_id = p_topic_id and q.status = 'completed'
                and not q.is_extra
                and q.type in ('quiz', 'problem_set')
                and q.id is distinct from p_except_task
           )
           or exists (
             select 1 from public.topics tp
              where tp.user_id = p_user_id and tp.id = p_topic_id
                and 'quiz' = any(tp.loop_preserved_steps || tp.loop_skipped_steps)
           )
         )
$$;

create or replace function public.topic_loop_steps()
  returns table(topic_id uuid, feynman_done boolean, quiz_done boolean)
  language sql stable
  set search_path to ''
as $$
  select tp.id as topic_id,
         coalesce(bool_or(not t.is_extra and t.type in ('feynman', 'derivation', 'learning')), false)
           or ('feynman' = any(tp.loop_preserved_steps || tp.loop_skipped_steps)) as feynman_done,
         coalesce(bool_or(not t.is_extra and t.type in ('quiz', 'problem_set')), false)
           or ('quiz' = any(tp.loop_preserved_steps || tp.loop_skipped_steps)) as quiz_done
    from public.topics tp
    left join public.tasks t
      on t.topic_id = tp.id
     and t.user_id = tp.user_id
     and t.status = 'completed'
   where tp.user_id = (select auth.uid())
   group by tp.id, tp.loop_preserved_steps, tp.loop_skipped_steps
  having coalesce(bool_or(not t.is_extra and t.type in ('feynman', 'derivation', 'learning')), false)
      or coalesce(bool_or(not t.is_extra and t.type in ('quiz', 'problem_set')), false)
      or cardinality(tp.loop_preserved_steps) > 0
      or cardinality(tp.loop_skipped_steps) > 0
$$;

create or replace function public.create_due_review_tasks(
  p_user_id uuid,
  p_today date,
  p_max_topics integer,
  p_budget_minutes integer
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_blocked  smallint[];
  v_used     integer := 0;
  v_topics   integer := 0;
  v_topic    record;
begin
  select coalesce(blocked_weekdays, '{}'::smallint[]) into v_blocked from public.profiles where id = p_user_id;
  v_blocked := coalesce(v_blocked, '{}'::smallint[]);
  if extract(isodow from p_today)::smallint = any (v_blocked) or p_max_topics <= 0 then
    return jsonb_build_object('topics', 0, 'tasks', 0);
  end if;

  for v_topic in
    select tp.id, tp.title, tp.next_review_on
      from public.topics tp
      join public.courses c on c.id = tp.course_id and c.user_id = p_user_id
     where tp.user_id = p_user_id
       and c.archived_at is null
       and tp.in_study_cycle
       and not tp.not_covered
       and not tp.is_general
       and (tp.review_suppressed_until is null or tp.review_suppressed_until <= p_today)
       and tp.next_review_on is not null
       and tp.next_review_on <= p_today
       and tp.review_task_on is distinct from tp.next_review_on
       -- Reviews never stand in for the loop's own steps.
       and public.topic_loop_finished(p_user_id, tp.id)
       and not exists (
         select 1 from public.tasks o
          where o.user_id = p_user_id
            and o.topic_id = tp.id
            and o.status in ('pending', 'in_progress')
            and o.due_date <= p_today + 7
       )
     order by tp.next_review_on, tp.ease_factor, tp.id
     limit 20
  loop
    exit when v_topics >= p_max_topics;
    -- The first review always fits: a due review must never starve.
    exit when p_budget_minutes is not null and v_topics > 0 and v_used + 15 > p_budget_minutes;

    update public.topics
       set review_task_on = next_review_on
     where id = v_topic.id and user_id = p_user_id and review_task_on is distinct from next_review_on;
    continue when not found;

    -- Same wording as reviewCopy() in study-loop.ts.
    insert into public.tasks
      (user_id, topic_id, type, title, instructions, target_count, estimated_minutes, due_date, source)
    values
      (p_user_id, v_topic.id, 'spaced_review',
       left('Tekrar: ' || v_topic.title || ' — 5 soru', 200),
       'Konudan 5 soru çöz, kitaba ve notlara bakmadan; bitince kaç doğru yaptığını işaretle. '
         || 'Takıldığın soruyu "Takıldığın yerler"e yaz.',
       5, 15, p_today, 'spaced_repetition');

    v_used := v_used + 15;
    v_topics := v_topics + 1;
  end loop;

  return jsonb_build_object('topics', v_topics, 'tasks', v_topics);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. search_everything: hide archived courses & hidden general topics (2.9/2.10)
--    Base: _girdi/SEMA.sql latest definition.
-- ---------------------------------------------------------------------------
create or replace function public.search_everything(p_query text)
  returns table(kind text, id uuid, title text, detail text, snippet text, in_title boolean, changed timestamp with time zone)
  language plpgsql stable
  set search_path to ''
as $_$
declare
  v_words text[];
begin
  v_words := array(
    select w from regexp_split_to_table(public.fold_tr(btrim(coalesce(p_query, ''))), '[[:space:]]+') w
     where char_length(w) > 0
     limit 8
  );
  if cardinality(v_words) = 0 then
    return;
  end if;

  return query
  with found as (
    -- Notes: the title, the text, the tags.
    select 'note'::text as kind, n.id, n.title,
           case
             when n.kind = 'daily' then 'günlük not'
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || nullif(case when coalesce(t.is_general, false) then '' else t.title end, ''), '')
           end as detail,
           n.body as body, public.fold_tr(n.body) as body_folded,
           (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ')), w) > 0) from unnest(v_words) w) as in_title,
           n.updated_at as changed
      from public.notes n
      left join public.courses c on c.id = n.course_id
      left join public.topics t on t.id = n.topic_id
      left join public.mas_projects mp on mp.id = n.mas_project_id
      left join public.mas_project_pages pp on pp.id = n.mas_page_id
     where n.archived_at is null
       and (select bool_and(strpos(public.fold_tr(n.title || ' ' || array_to_string(n.tags, ' ') || ' ' || n.body), w) > 0) from unnest(v_words) w)
    union all
    -- Tasks: open or recent work.
    select 'task', k.id, k.title,
           case when t.is_general
                then coalesce(c.name, '') || ' · ' || to_char(k.due_date, 'DD.MM.YYYY')
                else coalesce(c.name, '') || ' › ' || coalesce(t.title, '') || ' · ' || to_char(k.due_date, 'DD.MM.YYYY')
           end,
           coalesce(k.instructions, ''), public.fold_tr(coalesce(k.instructions, '')),
           (select bool_and(strpos(public.fold_tr(k.title), w) > 0) from unnest(v_words) w),
           k.updated_at
      from public.tasks k
      join public.topics t on t.id = k.topic_id
      join public.courses c on c.id = t.course_id
     where k.parent_task_id is null
       and c.archived_at is null
       and (k.status in ('pending', 'in_progress') or k.due_date >= current_date - 60)
       and (select bool_and(strpos(public.fold_tr(k.title || ' ' || coalesce(k.instructions, '') || ' ' || case when t.is_general then '' else t.title end || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'topic', t.id, t.title, c.name || coalesce(' · ' || t.week_number || '. hafta', ''), '', '', true, t.updated_at
      from public.topics t
      join public.courses c on c.id = t.course_id
     where c.archived_at is null
       and not t.is_general
       and (select bool_and(strpos(public.fold_tr(t.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'course', c.id, c.name, coalesce(c.code, 'ders'), '', '', true, c.updated_at
      from public.courses c
     where c.archived_at is null
       and (select bool_and(strpos(public.fold_tr(c.name || ' ' || coalesce(c.code, '')), w) > 0) from unnest(v_words) w)
    union all
    select 'exam', e.id, e.title, c.name || ' · ' || to_char(e.exam_date, 'DD.MM.YYYY'), '', '', true, e.updated_at
      from public.exams e
      join public.courses c on c.id = e.course_id
     where c.archived_at is null
       and (select bool_and(strpos(public.fold_tr(e.title || ' ' || c.name), w) > 0) from unnest(v_words) w)
    union all
    select 'file', a.id, a.title,
           case
             when mp.id is not null then mp.title || coalesce(' › ' || pp.title, '')
             else coalesce(c.name, 'Genel') || coalesce(' › ' || nullif(case when coalesce(t.is_general, false) then '' else t.title end, ''), '')
           end,
           coalesce(f.snippet, ''), '', f.in_title, a.updated_at
      from public.search_files(p_query) f
      join public.attachments a on a.id = f.attachment_id
      left join public.courses c on c.id = a.course_id
      left join public.topics t on t.id = a.topic_id
      left join public.mas_projects mp on mp.id = a.mas_project_id
      left join public.mas_project_pages pp on pp.id = a.mas_page_id
  ),
  shaped as (
    select f.*,
           (select min(nullif(strpos(f.body_folded, w), 0)) from unnest(v_words) w) as first_at
      from found f
  )
  select s.kind, s.id, s.title, s.detail,
         case
           when s.kind = 'file' then nullif(s.body, '')
           when s.first_at is null then null
           else btrim(regexp_replace(
             regexp_replace(substr(s.body, greatest(1, s.first_at - 60), 180), '[[:space:]]+', ' ', 'g'),
             case when s.first_at > 61 then '^[^ ]* ' else '^$' end, ''))
         end,
         s.in_title, s.changed
    from shaped s
   order by s.in_title desc,
            case s.kind when 'note' then 0 when 'topic' then 1 when 'task' then 2 when 'course' then 3 when 'exam' then 4 else 5 end,
            s.changed desc nulls last
   limit 40;
end;
$_$;

-- ---------------------------------------------------------------------------
-- 7. apply_daily_checkin: keepLoop (default true) + suppressUntil (2.6) +
--    is_priority on new tasks (2.9).
--    Base: supabase/migrations/20261205000100_mcp_infra.sql latest definition.
-- ---------------------------------------------------------------------------
create or replace function public.apply_daily_checkin(
  p_user_id uuid,
  p_daily_log_id uuid,
  p_llm_model text,
  p_summary text,
  p_task_updates jsonb,
  p_topic_reviews jsonb,
  p_new_tasks jsonb,
  p_topic_flags jsonb default '[]'::jsonb,
  p_task_removals jsonb default '[]'::jsonb,
  p_task_moves jsonb default '[]'::jsonb,
  p_block_weekdays jsonb default '[]'::jsonb
) returns jsonb
  language plpgsql
  set search_path to ''
as $_$
declare
  v_log_status           public.processing_status;
  v_expected             integer;
  v_affected             integer;
  v_created_ids          uuid[];
  v_child_ids            uuid[];
  v_rem_deleted_children uuid[] := '{}';
  v_rem_deleted_parents  uuid[] := '{}';
  v_rem_skipped_children uuid[] := '{}';
  v_rem_skipped_parents  uuid[] := '{}';
  v_removed_ids          uuid[] := '{}';
  v_moved_ids            uuid[];
  v_block                smallint[];
  v_blocked_now          smallint[];
begin
  select status into v_log_status
    from public.daily_logs
   where id = p_daily_log_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log_status <> 'processing' then
    raise exception 'daily_log % is %, expected processing', p_daily_log_id, v_log_status
      using errcode = '55000';
  end if;

  v_expected := jsonb_array_length(p_task_updates);

  insert into public.daily_log_task_updates
    (user_id, daily_log_id, task_id, previous_status, new_status,
     confidence_level, problems_solved, note, correct_count,
     previous_completed_count, previous_confidence_level, previous_completed_at,
     previous_correct_count, previous_score_passed)
  select p_user_id, p_daily_log_id, t.id, t.status, u.new_status,
         u.confidence_level, coalesce(u.problems_solved, u.completed_count), u.note, u.correct_count,
         t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
    from jsonb_to_recordset(p_task_updates) as u(
           task_id uuid, new_status public.task_status, confidence_level smallint,
           problems_solved smallint, completed_count smallint, note text, correct_count smallint)
    join public.tasks t on t.id = u.task_id and t.user_id = p_user_id;

  get diagnostics v_affected = row_count;
  if v_affected <> v_expected then
    raise exception 'task_updates reference % unknown task(s)', v_expected - v_affected
      using errcode = '23503';
  end if;

  insert into public.daily_log_topic_updates
    (user_id, daily_log_id, topic_id, previous_ease_factor, previous_interval_days,
     previous_repetitions, previous_next_review_on, previous_last_reviewed_at,
     previous_has_advanced_material, previous_loop_preserved_steps,
     previous_loop_skipped_steps, previous_review_suppressed_until)
  select p_user_id, p_daily_log_id, tp.id, tp.ease_factor, tp.interval_days,
         tp.repetitions, tp.next_review_on, tp.last_reviewed_at, tp.has_advanced_material,
         tp.loop_preserved_steps, tp.loop_skipped_steps, tp.review_suppressed_until
    from public.topics tp
   where tp.user_id = p_user_id
     and tp.id in (
       select r.topic_id from jsonb_to_recordset(p_topic_reviews) as r(topic_id uuid)
       union
       select f.topic_id from jsonb_to_recordset(coalesce(p_topic_flags, '[]'::jsonb)) as f(topic_id uuid)
     )
  on conflict (daily_log_id, topic_id) do nothing;

  update public.tasks t
     set status           = u.new_status,
         confidence_level = coalesce(u.confidence_level, t.confidence_level),
         completed_count  = greatest(
                              0,
                              least(
                                coalesce(u.completed_count, t.completed_count + coalesce(u.problems_solved, 0)),
                                32767
                              )
                            ),
         -- Only a reported number is stored, and only then is it clamped.
         correct_count    = case
                              when coalesce(u.correct_count, t.correct_count) is null then null
                              else least(
                                     coalesce(u.correct_count, t.correct_count),
                                     greatest(
                                       0,
                                       least(
                                         coalesce(
                                           u.completed_count,
                                           t.completed_count + coalesce(u.problems_solved, 0)
                                         ),
                                         32767
                                       )
                                     )
                                   )
                            end,
         score_passed     = case
                              when u.score_passed is not null then u.score_passed
                              when u.correct_count is not null
                               and greatest(
                                     0,
                                     least(
                                       coalesce(
                                         u.completed_count,
                                         t.completed_count + coalesce(u.problems_solved, 0)
                                       ),
                                       32767
                                     )
                                   ) > 0
                              then (
                                least(
                                  u.correct_count,
                                  greatest(
                                    0,
                                    least(
                                      coalesce(
                                        u.completed_count,
                                        t.completed_count + coalesce(u.problems_solved, 0)
                                      ),
                                      32767
                                    )
                                  )
                                ) * 10
                                >= greatest(
                                     0,
                                     least(
                                       coalesce(
                                         u.completed_count,
                                         t.completed_count + coalesce(u.problems_solved, 0)
                                       ),
                                       32767
                                     )
                                   ) * 6
                              )
                              when u.new_status in ('pending', 'in_progress') then null
                              else t.score_passed
                            end,
         completed_at     = case when u.new_status = 'completed'
                                 then coalesce(t.completed_at, now()) end
    from jsonb_to_recordset(p_task_updates) as u(
           task_id uuid, new_status public.task_status, confidence_level smallint,
           problems_solved smallint, completed_count smallint, correct_count smallint,
           score_passed boolean)
   where t.id = u.task_id and t.user_id = p_user_id;

  v_expected := jsonb_array_length(p_topic_reviews);

  update public.topics tp
     set ease_factor      = r.ease_factor,
         interval_days    = r.interval_days,
         repetitions      = r.repetitions,
         next_review_on   = r.next_review_on,
         last_reviewed_at = now()
    from jsonb_to_recordset(p_topic_reviews) as r(
           topic_id uuid, ease_factor numeric, interval_days integer,
           repetitions integer, next_review_on date)
   where tp.id = r.topic_id and tp.user_id = p_user_id;

  get diagnostics v_affected = row_count;
  if v_affected <> v_expected then
    raise exception 'topic_reviews reference % unknown topic(s)', v_expected - v_affected
      using errcode = '23503';
  end if;

  update public.topics tp
     set has_advanced_material = f.has_advanced_material
    from jsonb_to_recordset(coalesce(p_topic_flags, '[]'::jsonb)) as f(
           topic_id uuid, has_advanced_material boolean)
   where tp.id = f.topic_id and tp.user_id = p_user_id and f.has_advanced_material is not null;

  -- §6 Task removals (R8 fix + 2.6 keepLoop/suppressUntil): split into sequential
  -- statements so the AFTER UPDATE/DELETE trigger tasks_sync_parent never collides
  -- with a parent row modified in the same SQL statement (SQLSTATE 27000), and
  -- completed steps of a partially completed group are never overwritten to skipped.
  if jsonb_array_length(coalesce(p_task_removals, '[]'::jsonb)) > 0 then
    -- 6.0 Record topic loop preservation / skip & review suppression before deleting tasks.
    with requested as (
      select distinct on (r.task_id)
             r.task_id,
             coalesce(r.keep_loop, true) as keep_loop,
             r.suppress_until
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb))
               as r(task_id uuid, reason text, keep_loop boolean, suppress_until date)
       where r.task_id is not null
    ),
    affected_tasks as (
      select distinct on (t.id)
             t.id, t.topic_id, t.type, t.status, t.is_extra,
             req.keep_loop, req.suppress_until
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
    ),
    step_effects as (
      select a.topic_id,
             case
               when a.is_extra or not a.keep_loop then null
               when a.type = 'concept_note' then 'concept_note'
               when a.type in ('feynman', 'derivation') then 'feynman'
               when a.type = 'learning' and not exists (select 1 from public.tasks c where c.parent_task_id = a.id) then 'feynman'
               when a.type in ('quiz', 'problem_set') then 'quiz'
               when a.type = 'advanced_problems' then 'advanced_problems'
               else null
             end as step_name,
             (a.status = 'completed') as was_completed,
             a.suppress_until
        from affected_tasks a
    ),
    topic_effects as (
      select se.topic_id,
             coalesce(array_agg(distinct se.step_name) filter (where se.step_name is not null and se.was_completed), '{}'::text[]) as add_preserved,
             coalesce(array_agg(distinct se.step_name) filter (where se.step_name is not null and not se.was_completed), '{}'::text[]) as add_skipped,
             max(se.suppress_until) as suppress_until
        from step_effects se
       group by se.topic_id
      having count(se.step_name) > 0 or max(se.suppress_until) is not null
    ),
    snapshotted_topics as (
      insert into public.daily_log_topic_updates
        (user_id, daily_log_id, topic_id, previous_ease_factor, previous_interval_days,
         previous_repetitions, previous_next_review_on, previous_last_reviewed_at,
         previous_has_advanced_material, previous_loop_preserved_steps,
         previous_loop_skipped_steps, previous_review_suppressed_until)
      select p_user_id, p_daily_log_id, tp.id, tp.ease_factor, tp.interval_days,
             tp.repetitions, tp.next_review_on, tp.last_reviewed_at, tp.has_advanced_material,
             tp.loop_preserved_steps, tp.loop_skipped_steps, tp.review_suppressed_until
        from topic_effects te
        join public.topics tp on tp.id = te.topic_id and tp.user_id = p_user_id
      on conflict (daily_log_id, topic_id) do nothing
      returning topic_id
    )
    update public.topics tp
       set loop_preserved_steps    = array(select distinct s from unnest(tp.loop_preserved_steps || te.add_preserved) as s order by s),
           loop_skipped_steps      = array(select distinct s from unnest(tp.loop_skipped_steps || te.add_skipped) as s order by s),
           review_suppressed_until = case
                                       when te.suppress_until is null then tp.review_suppressed_until
                                       when tp.review_suppressed_until is null then te.suppress_until
                                       else greatest(tp.review_suppressed_until, te.suppress_until)
                                     end
      from topic_effects te
     where tp.id = te.topic_id and tp.user_id = p_user_id;

    -- 6a. Clean child steps (directly requested or belonging to a requested parent).
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    clean_children as (
      select distinct on (t.id) t.id, to_jsonb(t) as snapshot, req.reason
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and t.parent_task_id is not null
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
       where t.completed_count = 0
         and t.status in ('pending', 'rescheduled')
         and not exists (select 1 from public.task_notes n where n.task_id = t.id)
         and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
    ),
    snapshotted as (
      insert into public.daily_log_task_deletions (user_id, daily_log_id, task_id, snapshot, reason)
      select p_user_id, p_daily_log_id, c.id, c.snapshot, left(c.reason, 200)
        from clean_children c
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    deleted as (
      delete from public.tasks t
       using clean_children c
       where t.id = c.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_deleted_children from deleted;

    -- 6b. Clean top-level tasks / containers that now have no remaining children.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    clean_parents as (
      select t.id, to_jsonb(t) as snapshot, req.reason
        from requested req
        join public.tasks t
          on t.id = req.task_id
         and t.user_id = p_user_id
         and t.parent_task_id is null
       where t.completed_count = 0
         and t.status in ('pending', 'rescheduled')
         and not exists (select 1 from public.task_notes n where n.task_id = t.id)
         and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
         and not exists (select 1 from public.tasks child where child.parent_task_id = t.id)
    ),
    snapshotted as (
      insert into public.daily_log_task_deletions (user_id, daily_log_id, task_id, snapshot, reason)
      select p_user_id, p_daily_log_id, p.id, p.snapshot, left(p.reason, 200)
        from clean_parents p
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    deleted as (
      delete from public.tasks t
       using clean_parents p
       where t.id = p.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_deleted_parents from deleted;

    -- 6c. Remaining non-clean, non-completed child steps: set aside as skipped.
    --     Completed sibling steps are never touched; tasks_sync_parent runs
    --     cleanly on the parent after this statement.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    aside_children as (
      select distinct on (t.id) t.id, t.status, t.completed_count, t.confidence_level,
             t.completed_at, t.correct_count, t.score_passed, req.reason
        from requested req
        join public.tasks t
          on t.user_id = p_user_id
         and t.parent_task_id is not null
         and (t.id = req.task_id or t.parent_task_id = req.task_id)
       where t.status not in ('completed', 'skipped')
    ),
    audited as (
      insert into public.daily_log_task_updates
        (user_id, daily_log_id, task_id, previous_status, new_status, note,
         previous_completed_count, previous_confidence_level, previous_completed_at,
         previous_correct_count, previous_score_passed)
      select p_user_id, p_daily_log_id, c.id, c.status, 'skipped', left(c.reason, 200),
             c.completed_count, c.confidence_level, c.completed_at, c.correct_count, c.score_passed
        from aside_children c
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    applied as (
      update public.tasks t
         set status = 'skipped'
        from aside_children c
       where t.id = c.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_skipped_children from applied;

    -- 6d. Remaining requested standalone tasks (no children left) that are not
    --     already skipped. Parents that still shelter children already had their
    --     status synced by tasks_sync_parent in 6a/6c.
    with requested as (
      select distinct on (r.task_id) r.task_id, r.reason
        from jsonb_to_recordset(coalesce(p_task_removals, '[]'::jsonb)) as r(task_id uuid, reason text)
       where r.task_id is not null
    ),
    aside_parents as (
      select t.id, t.status, t.completed_count, t.confidence_level,
             t.completed_at, t.correct_count, t.score_passed, req.reason
        from requested req
        join public.tasks t
          on t.id = req.task_id
         and t.user_id = p_user_id
         and t.parent_task_id is null
       where t.status <> 'skipped'
         and not exists (select 1 from public.tasks child where child.parent_task_id = t.id)
    ),
    audited as (
      insert into public.daily_log_task_updates
        (user_id, daily_log_id, task_id, previous_status, new_status, note,
         previous_completed_count, previous_confidence_level, previous_completed_at,
         previous_correct_count, previous_score_passed)
      select p_user_id, p_daily_log_id, p.id, p.status, 'skipped', left(p.reason, 200),
             p.completed_count, p.confidence_level, p.completed_at, p.correct_count, p.score_passed
        from aside_parents p
      on conflict (daily_log_id, task_id) do nothing
      returning task_id
    ),
    applied as (
      update public.tasks t
         set status = 'skipped'
        from aside_parents p
       where t.id = p.id and t.user_id = p_user_id
      returning t.id
    )
    select coalesce(array_agg(id), '{}') into v_rem_skipped_parents from applied;

    v_removed_ids := v_rem_deleted_children || v_rem_deleted_parents
                     || v_rem_skipped_children || v_rem_skipped_parents;
  end if;

  -- Days the student cannot work.
  --
  -- "Pazar gününü boşalt, o günün görevlerini bugünden başlayarak dağıt" is a
  -- move, not a removal: the work is still theirs, it just cannot be on that
  -- day. Which day each task lands on was decided by the planner, where the
  -- student's real capacity is known; here it is only written down.
  --
  -- The previous day is snapshotted like any other change, so the undo puts
  -- every task back on the day it came from. Minutes the student had pinned to
  -- particular days are dropped with the move: those days were chosen for a
  -- deadline that now sits elsewhere.
  with moves as (
    select distinct on (m.task_id) m.task_id, m.due_date
      from jsonb_to_recordset(coalesce(p_task_moves, '[]'::jsonb)) as m(task_id uuid, due_date date)
     where m.task_id is not null and m.due_date is not null
  ),
  movable as (
    select m.task_id, m.due_date
      from moves m
      join public.tasks t on t.id = m.task_id and t.user_id = p_user_id
     where t.due_date <> m.due_date
  ),
  audited as (
    insert into public.daily_log_task_updates
      (user_id, daily_log_id, task_id, previous_status, new_status, note, previous_due_date,
       previous_starts_on, previous_completed_count, previous_confidence_level,
       previous_completed_at, previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, t.id, t.status, t.status, 'Gün boşaltıldı', t.due_date,
           t.starts_on, t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
      from movable m
      join public.tasks t on t.id = m.task_id and t.user_id = p_user_id
    -- The same task may already have an audit row from a status change in this
    -- very check-in ("5 soru çözdüm, pazarı boşalt"). One row per task is the
    -- rule, so the day it came from is added to the row that is already there.
    on conflict (daily_log_id, task_id) do update
      set previous_due_date  = excluded.previous_due_date,
          previous_starts_on = excluded.previous_starts_on
    returning task_id
  ),
  moved as (
    update public.tasks t
       set due_date        = m.due_date,
           starts_on       = case when t.starts_on > m.due_date then m.due_date else t.starts_on end,
           day_allocations = null
      from movable m
     where t.id = m.task_id and t.user_id = p_user_id
    returning t.id
  )
  select coalesce(array_agg(id), '{}') into v_moved_ids from moved;

  -- A weekday the student says they can never work is a standing fact, not a
  -- fact about this week: it is stored on the profile, where every planner
  -- reads it. The previous value rides along on the log so the undo can put it
  -- back.
  select coalesce(array_agg(distinct value::smallint), '{}') into v_block
    from jsonb_array_elements_text(coalesce(p_block_weekdays, '[]'::jsonb)) as value
   where value ~ '^[1-7]$';

  if array_length(v_block, 1) is not null then
    select coalesce(array_agg(distinct w), '{}') into v_blocked_now
      from (
        select unnest(p.blocked_weekdays) as w from public.profiles p where p.id = p_user_id
        union
        select unnest(v_block)
      ) as merged;

    -- Never every day of the week: a plan with nowhere to go is not a plan.
    if coalesce(array_length(v_blocked_now, 1), 0) <= 6 then
      update public.daily_logs
         set previous_blocked_weekdays = (select p.blocked_weekdays from public.profiles p where p.id = p_user_id)
       where id = p_daily_log_id and previous_blocked_weekdays is null;
      update public.profiles set blocked_weekdays = v_blocked_now where id = p_user_id;
    end if;
  end if;

  with inserted as (
    insert into public.tasks
      (id, user_id, topic_id, type, title, instructions, target_count, estimated_minutes,
       due_date, starts_on, source, rescheduled_from_task_id, origin_daily_log_id, is_extra,
       is_priority)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.type, n.title, n.instructions,
           n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'ai_checkin_reschedule'::public.task_source),
           n.rescheduled_from_task_id, p_daily_log_id, coalesce(n.is_extra, false),
           coalesce(n.is_priority, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid,
             is_extra boolean, is_priority boolean)
     where n.parent_task_id is null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_created_ids from inserted;

  with inserted_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count,
       estimated_minutes, due_date, starts_on, source, origin_daily_log_id, is_extra,
       is_priority)
    select coalesce(n.id, gen_random_uuid()), p_user_id, n.topic_id, n.parent_task_id, n.type, n.title,
           n.instructions, n.target_count, n.estimated_minutes, n.due_date, n.starts_on,
           coalesce(n.source, 'homework'::public.task_source), p_daily_log_id, coalesce(n.is_extra, false),
           coalesce(n.is_priority, false)
      from jsonb_to_recordset(p_new_tasks) as n(
             id uuid, parent_task_id uuid, topic_id uuid, type public.task_type, title text,
             instructions text, target_count smallint, estimated_minutes smallint, due_date date,
             starts_on date, source public.task_source, rescheduled_from_task_id uuid,
             is_extra boolean, is_priority boolean)
      join public.tasks parent on parent.id = n.parent_task_id and parent.user_id = p_user_id
     where n.parent_task_id is not null
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_child_ids from inserted_children;

  update public.daily_logs
     set status        = 'succeeded',
         summary       = left(p_summary, 500),
         llm_model     = p_llm_model,
         error_message = null,
         processed_at  = now()
   where id = p_daily_log_id;

  return jsonb_build_object(
    'created_task_ids', to_jsonb(v_created_ids || v_child_ids),
    'removed_task_ids', to_jsonb(v_removed_ids),
    'moved_task_ids', to_jsonb(v_moved_ids)
  );
end;
$_$;

-- ---------------------------------------------------------------------------
-- 8. apply_checkin_edits & restore_checkin_edits: task topic_id edit (2.9) +
--    full exam metadata, app-chosen id & delete restore (1.2).
--    Base: supabase/migrations/20261205000100_mcp_infra.sql latest definitions.
-- ---------------------------------------------------------------------------
create or replace function public.apply_checkin_edits(
  p_user_id uuid,
  p_daily_log_id uuid,
  p_task_edits jsonb default '[]'::jsonb,
  p_task_groups jsonb default '[]'::jsonb,
  p_task_notes jsonb default '[]'::jsonb,
  p_time_logs jsonb default '[]'::jsonb,
  p_exam_changes jsonb default '[]'::jsonb,
  p_mistake_resolutions jsonb default '[]'::jsonb
) returns jsonb
  language plpgsql
  set search_path to ''
as $$
declare
  v_log           record;
  v_edited        integer := 0;
  v_grouped       integer := 0;
  v_noted         integer := 0;
  v_logged        integer := 0;
  v_exams         integer := 0;
  v_resolved      integer := 0;
  v_topic_edited  uuid[] := '{}';
begin
  select status, reverted_at into v_log
    from public.daily_logs
   where id = p_daily_log_id and user_id = p_user_id
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log.status <> 'succeeded' or v_log.reverted_at is not null then
    raise exception 'daily_log % is not an open, processed check-in', p_daily_log_id
      using errcode = '55000';
  end if;

  -- 1. Field edits. The request carries only the keys it wants changed, and
  --    the snapshot carries the same keys as they were: the undo needs no
  --    knowledge of which field meant what.
  with request as (
    select (x ->> 'task_id')::uuid as task_id,
           coalesce(x -> 'fields', '{}'::jsonb) as fields
      from jsonb_array_elements(coalesce(p_task_edits, '[]'::jsonb)) as x
     where x ? 'task_id'
  ),
  target as (
    select t.id,
           r.fields,
           jsonb_build_object(
             'title',             to_jsonb(t.title),
             'instructions',      to_jsonb(t.instructions),
             'type',              to_jsonb(t.type::text),
             'target_count',      to_jsonb(t.target_count),
             'estimated_minutes', to_jsonb(t.estimated_minutes),
             'starts_on',         to_jsonb(t.starts_on),
             'day_allocations',   coalesce(t.day_allocations, 'null'::jsonb),
             'pinned',            to_jsonb(t.pinned),
             'topic_id',          to_jsonb(t.topic_id)
           ) as snapshot,
           t.status, t.completed_count, t.confidence_level, t.completed_at, t.correct_count, t.score_passed
      from request r
      join public.tasks t on t.id = r.task_id and t.user_id = p_user_id
  ),
  audited as (
    insert into public.daily_log_task_updates as a
      (user_id, daily_log_id, task_id, previous_status, new_status, previous_fields,
       previous_completed_count, previous_confidence_level, previous_completed_at,
       previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, g.id, g.status, g.status, g.snapshot,
           g.completed_count, g.confidence_level, g.completed_at, g.correct_count, g.score_passed
      from target g
    on conflict (daily_log_id, task_id) do update
      set previous_fields = coalesce(a.previous_fields, excluded.previous_fields)
    returning a.task_id
  ),
  applied as (
    update public.tasks t
       set title = case when g.fields ? 'title'
                        then left(g.fields ->> 'title', 200) else t.title end,
           instructions = case when g.fields ? 'instructions'
                               then left(g.fields ->> 'instructions', 2000) else t.instructions end,
           type = case when g.fields ? 'type'
                       then (g.fields ->> 'type')::public.task_type else t.type end,
           target_count = case when g.fields ? 'target_count'
                               then (g.fields ->> 'target_count')::smallint else t.target_count end,
           estimated_minutes = case when g.fields ? 'estimated_minutes'
                                    then (g.fields ->> 'estimated_minutes')::smallint
                                    else t.estimated_minutes end,
           starts_on = case when g.fields ? 'starts_on'
                            then (g.fields ->> 'starts_on')::date else t.starts_on end,
           day_allocations = case
                               when not (g.fields ? 'day_allocations') then t.day_allocations
                               when g.fields -> 'day_allocations' = 'null'::jsonb then null
                               else g.fields -> 'day_allocations'
                             end,
           pinned = case when g.fields ? 'pinned'
                         then coalesce((g.fields ->> 'pinned')::boolean, t.pinned)
                         else t.pinned end,
           topic_id = case when g.fields ? 'topic_id' and (g.fields ->> 'topic_id') is not null
                                and exists (select 1 from public.topics tp
                                             where tp.id = (g.fields ->> 'topic_id')::uuid
                                               and tp.user_id = p_user_id)
                           then (g.fields ->> 'topic_id')::uuid
                           else t.topic_id end
      from target g
     where t.id = g.id and t.user_id = p_user_id
    returning t.id, (g.fields ? 'topic_id') as topic_changed
  )
  select count(*), coalesce(array_agg(id) filter (where topic_changed), '{}'::uuid[])
    into v_edited, v_topic_edited
    from applied;

  if cardinality(v_topic_edited) > 0 then
    update public.focus_sessions fs
       set topic_id  = t.topic_id,
           course_id = tp.course_id
      from public.tasks t
      join public.topics tp on tp.id = t.topic_id and tp.user_id = p_user_id
     where fs.user_id = p_user_id
       and fs.task_id = t.id
       and t.id = any(v_topic_edited)
       and (fs.topic_id is distinct from t.topic_id or fs.course_id is distinct from tp.course_id);
  end if;

  -- 2. Grouping. A task only becomes a step of another when the shape stays
  --    one level deep and neither row is the other's ancestor; anything else
  --    is dropped rather than raised, so one bad pair cannot lose a report.
  with request as (
    select (x ->> 'parent_task_id')::uuid as parent_id,
           child::uuid as child_id
      from jsonb_array_elements(coalesce(p_task_groups, '[]'::jsonb)) as x
      cross join lateral jsonb_array_elements_text(coalesce(x -> 'child_task_ids', '[]'::jsonb)) as child
  ),
  valid as (
    select distinct r.parent_id, c.id as child_id,
           jsonb_build_object('parent_task_id', to_jsonb(c.parent_task_id)) as snapshot,
           c.status, c.completed_count, c.confidence_level, c.completed_at, c.correct_count, c.score_passed
      from request r
      join public.tasks p on p.id = r.parent_id and p.user_id = p_user_id and p.parent_task_id is null
      join public.tasks c on c.id = r.child_id and c.user_id = p_user_id
     where c.id <> p.id
       and c.parent_task_id is distinct from p.id
       and not exists (select 1 from public.tasks g where g.parent_task_id = c.id)
  ),
  audited as (
    insert into public.daily_log_task_updates as a
      (user_id, daily_log_id, task_id, previous_status, new_status, previous_fields,
       previous_completed_count, previous_confidence_level, previous_completed_at,
       previous_correct_count, previous_score_passed)
    select p_user_id, p_daily_log_id, v.child_id, v.status, v.status, v.snapshot,
           v.completed_count, v.confidence_level, v.completed_at, v.correct_count, v.score_passed
      from valid v
    on conflict (daily_log_id, task_id) do update
      set previous_fields = coalesce(a.previous_fields, '{}'::jsonb) || excluded.previous_fields
    returning a.task_id
  ),
  attached as (
    update public.tasks t
       set parent_task_id = v.parent_id
      from valid v
     where t.id = v.child_id and t.user_id = p_user_id
    returning t.id
  )
  select count(*) into v_grouped from attached;

  -- 3. Notes the report dictates for a task.
  with added as (
    insert into public.task_notes (user_id, task_id, body, source_daily_log_id)
    select p_user_id, t.id, left(n.body, 2000), p_daily_log_id
      from jsonb_to_recordset(coalesce(p_task_notes, '[]'::jsonb)) as n(task_id uuid, body text)
      join public.tasks t on t.id = n.task_id and t.user_id = p_user_id
     where char_length(trim(coalesce(n.body, ''))) > 0
    returning id
  )
  select count(*) into v_noted from added;

  -- 4. Time the student says they spent. Stored as a closed session on the day
  --    it happened, exactly like a session logged by hand.
  with added as (
    insert into public.task_sessions (user_id, task_id, started_at, ended_at, minutes, source_daily_log_id)
    select p_user_id, t.id,
           (l.on_date + time '12:00')::timestamptz,
           (l.on_date + time '12:00')::timestamptz + make_interval(mins => l.minutes),
           l.minutes, p_daily_log_id
      from jsonb_to_recordset(coalesce(p_time_logs, '[]'::jsonb))
             as l(task_id uuid, minutes smallint, on_date date)
      join public.tasks t on t.id = l.task_id and t.user_id = p_user_id
     where l.minutes between 1 and 1440 and l.on_date is not null
    returning id
  )
  select count(*) into v_logged from added;

  -- 5. Exams: added, moved or called off. Each one keeps the row it replaced
  --    (and on delete, its topic scope and linked task ids so undo puts all back).
  with request as (
    select x,
           x ->> 'action' as action,
           (x ->> 'exam_id')::uuid as exam_id,
           (x ->> 'course_id')::uuid as course_id,
           x ->> 'title' as title,
           x ->> 'kind' as kind,
           (x ->> 'exam_date')::date as exam_date,
           (x ->> 'start_time')::time as start_time,
           (x ->> 'weight_percent')::numeric as weight_percent,
           (x ->> 'duration_minutes')::smallint as duration_minutes,
           x ->> 'location' as location,
           case when x -> 'format' = 'null'::jsonb then null else x -> 'format' end as format,
           case when x -> 'point_table' = 'null'::jsonb then null else x -> 'point_table' end as point_table
      from jsonb_array_elements(coalesce(p_exam_changes, '[]'::jsonb)) as x
  ),
  before as materialized (
    select r.action, e.id,
           to_jsonb(e)
             || case when r.action = 'delete' then jsonb_build_object(
                  '_exam_topic_ids', coalesce(
                    (select jsonb_agg(et.topic_id) from public.exam_topics et
                      where et.exam_id = e.id and et.user_id = p_user_id),
                    '[]'::jsonb
                  ),
                  '_linked_task_ids', coalesce(
                    (select jsonb_agg(t.id) from public.tasks t
                      where t.origin_exam_id = e.id and t.user_id = p_user_id),
                    '[]'::jsonb
                  )
                ) else '{}'::jsonb end as snapshot
      from request r
      join public.exams e on e.id = r.exam_id and e.user_id = p_user_id
  ),
  deleted as (
    delete from public.exams e
     using request r
     where r.action = 'delete' and e.id = r.exam_id and e.user_id = p_user_id
    returning e.id
  ),
  updated as (
    update public.exams e
       set course_id        = case when r.course_id is not null
                                        and exists (select 1 from public.courses c where c.id = r.course_id and c.user_id = p_user_id)
                                   then r.course_id else e.course_id end,
           title            = coalesce(left(r.title, 120), e.title),
           kind             = coalesce(r.kind::public.exam_kind, e.kind),
           exam_date        = coalesce(r.exam_date, e.exam_date),
           start_time       = case when r.x ? 'start_time' then r.start_time else e.start_time end,
           weight_percent   = case when r.x ? 'weight_percent' then r.weight_percent else e.weight_percent end,
           duration_minutes = case when r.x ? 'duration_minutes' then r.duration_minutes else e.duration_minutes end,
           location         = case when r.x ? 'location'
                                   then nullif(left(btrim(coalesce(r.location, '')), 120), '')
                                   else e.location end,
           format           = case when r.x ? 'format' then r.format else e.format end,
           point_table      = case when r.x ? 'point_table' then r.point_table else e.point_table end
      from request r
     where r.action = 'update' and e.id = r.exam_id and e.user_id = p_user_id
    returning e.id
  ),
  inserted as (
    insert into public.exams
      (id, user_id, course_id, kind, title, exam_date, start_time, weight_percent,
       duration_minutes, location, format, point_table)
    select coalesce(r.exam_id, gen_random_uuid()),
           p_user_id,
           c.id,
           coalesce(r.kind, 'other')::public.exam_kind,
           left(coalesce(r.title, 'Sınav'), 120),
           r.exam_date,
           r.start_time,
           r.weight_percent,
           r.duration_minutes,
           nullif(left(btrim(coalesce(r.location, '')), 120), ''),
           r.format,
           r.point_table
      from request r
      join public.courses c on c.id = r.course_id and c.user_id = p_user_id
     where r.action = 'insert' and r.exam_date is not null
    returning id
  ),
  audited as (
    insert into public.daily_log_exam_changes (user_id, daily_log_id, exam_id, action, previous)
    select p_user_id, p_daily_log_id, b.id, b.action, b.snapshot
      from before b
     where b.action in ('delete', 'update')
       and (b.id in (select id from deleted) or b.id in (select id from updated))
    union all
    select p_user_id, p_daily_log_id, i.id, 'insert', null from inserted i
    returning exam_id
  )
  select count(*) into v_exams from audited;

  -- 6. Book entries the student says they have now.
  with closed as (
    update public.topic_mistakes m
       set resolved_at = now(),
           resolved_by_daily_log_id = p_daily_log_id
      from jsonb_to_recordset(coalesce(p_mistake_resolutions, '[]'::jsonb)) as r(mistake_id uuid)
     where m.id = r.mistake_id and m.user_id = p_user_id and m.resolved_at is null
    returning m.id
  )
  select count(*) into v_resolved from closed;

  return jsonb_build_object(
    'edited', v_edited, 'grouped', v_grouped, 'noted', v_noted,
    'logged', v_logged, 'exams', v_exams, 'resolved', v_resolved
  );
end;
$$;

create or replace function public.restore_checkin_edits() returns trigger
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_topic_restored uuid[] := '{}';
begin
  -- 1. Every edited field, back to the value the snapshot holds. A key that is
  --    absent was never touched; a key holding JSON null was null before.
  with restored as (
    update public.tasks t
       set title = case when a.previous_fields ? 'title'
                        then coalesce(a.previous_fields ->> 'title', t.title) else t.title end,
           instructions = case when a.previous_fields ? 'instructions'
                               then a.previous_fields ->> 'instructions' else t.instructions end,
           type = case when a.previous_fields ? 'type'
                       then (a.previous_fields ->> 'type')::public.task_type else t.type end,
           target_count = case when a.previous_fields ? 'target_count'
                               then (a.previous_fields ->> 'target_count')::smallint
                               else t.target_count end,
           estimated_minutes = case when a.previous_fields ? 'estimated_minutes'
                                    then (a.previous_fields ->> 'estimated_minutes')::smallint
                                    else t.estimated_minutes end,
           starts_on = case when a.previous_fields ? 'starts_on'
                            then (a.previous_fields ->> 'starts_on')::date else t.starts_on end,
           day_allocations = case
                               when not (a.previous_fields ? 'day_allocations') then t.day_allocations
                               when a.previous_fields -> 'day_allocations' = 'null'::jsonb then null
                               else a.previous_fields -> 'day_allocations'
                             end,
           parent_task_id = case when a.previous_fields ? 'parent_task_id'
                                 then (a.previous_fields ->> 'parent_task_id')::uuid
                                 else t.parent_task_id end,
           pinned = case when a.previous_fields ? 'pinned'
                         then coalesce((a.previous_fields ->> 'pinned')::boolean, t.pinned)
                         else t.pinned end,
           topic_id = case when a.previous_fields ? 'topic_id'
                                and (a.previous_fields ->> 'topic_id') is not null
                                and exists (select 1 from public.topics tp
                                             where tp.id = (a.previous_fields ->> 'topic_id')::uuid
                                               and tp.user_id = new.user_id)
                           then (a.previous_fields ->> 'topic_id')::uuid
                           else t.topic_id end
      from public.daily_log_task_updates a
     where a.daily_log_id = new.id
       and a.user_id = new.user_id
       and a.previous_fields is not null
       and t.id = a.task_id
       and t.user_id = new.user_id
    returning t.id, (a.previous_fields ? 'topic_id') as topic_changed
  )
  select coalesce(array_agg(id) filter (where topic_changed), '{}'::uuid[])
    into v_topic_restored from restored;

  if cardinality(v_topic_restored) > 0 then
    update public.focus_sessions fs
       set topic_id  = t.topic_id,
           course_id = tp.course_id
      from public.tasks t
      join public.topics tp on tp.id = t.topic_id and tp.user_id = new.user_id
     where fs.user_id = new.user_id
       and fs.task_id = t.id
       and t.id = any(v_topic_restored)
       and (fs.topic_id is distinct from t.topic_id or fs.course_id is distinct from tp.course_id);
  end if;

  -- 2. Notes and time this check-in added. Anything the student wrote or timed
  --    themselves carries no source log and is left alone.
  delete from public.task_notes
   where source_daily_log_id = new.id and user_id = new.user_id;

  delete from public.task_sessions
   where source_daily_log_id = new.id and user_id = new.user_id;

  -- 3. Book entries it closed are open again; ones ticked off by hand stay shut.
  update public.topic_mistakes
     set resolved_at = null, resolved_by_daily_log_id = null
   where resolved_by_daily_log_id = new.id and user_id = new.user_id;

  -- 4. Exams, in the order that keeps the calendar consistent: take back what
  --    it added, then put back what it changed or called off (plus scope/links).
  delete from public.exams e
   using public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'insert' and e.id = c.exam_id and e.user_id = new.user_id;

  update public.exams e
     set course_id        = (c.previous ->> 'course_id')::uuid,
         kind             = (c.previous ->> 'kind')::public.exam_kind,
         title            = c.previous ->> 'title',
         exam_date        = (c.previous ->> 'exam_date')::date,
         start_time       = (c.previous ->> 'start_time')::time,
         weight_percent   = (c.previous ->> 'weight_percent')::numeric,
         duration_minutes = (c.previous ->> 'duration_minutes')::smallint,
         location         = c.previous ->> 'location',
         format           = case when c.previous -> 'format' = 'null'::jsonb then null else c.previous -> 'format' end,
         point_table      = case when c.previous -> 'point_table' = 'null'::jsonb then null else c.previous -> 'point_table' end
    from public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'update' and e.id = c.exam_id and e.user_id = new.user_id;

  insert into public.exams
    (id, user_id, course_id, kind, title, exam_date, start_time, weight_percent,
     duration_minutes, location, format, point_table, created_at)
  select (c.previous ->> 'id')::uuid, new.user_id, (c.previous ->> 'course_id')::uuid,
         (c.previous ->> 'kind')::public.exam_kind, c.previous ->> 'title',
         (c.previous ->> 'exam_date')::date, (c.previous ->> 'start_time')::time,
         (c.previous ->> 'weight_percent')::numeric,
         (c.previous ->> 'duration_minutes')::smallint,
         c.previous ->> 'location',
         case when c.previous -> 'format' = 'null'::jsonb then null else c.previous -> 'format' end,
         case when c.previous -> 'point_table' = 'null'::jsonb then null else c.previous -> 'point_table' end,
         coalesce((c.previous ->> 'created_at')::timestamptz, now())
    from public.daily_log_exam_changes c
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'delete'
     -- The course may have gone in the meantime; an exam cannot outlive it.
     and exists (
       select 1 from public.courses co
        where co.id = (c.previous ->> 'course_id')::uuid and co.user_id = new.user_id
     )
  on conflict (id) do nothing;

  insert into public.exam_topics (exam_id, topic_id, user_id)
  select c.exam_id, tp.id, new.user_id
    from public.daily_log_exam_changes c
    cross join lateral jsonb_array_elements_text(coalesce(c.previous -> '_exam_topic_ids', '[]'::jsonb)) as t(val)
    join public.exams ex on ex.id = c.exam_id and ex.user_id = new.user_id
    join public.topics tp on tp.id = t.val::uuid and tp.user_id = new.user_id
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'delete'
  on conflict (exam_id, topic_id) do nothing;

  update public.tasks k
     set origin_exam_id = c.exam_id
    from public.daily_log_exam_changes c
    cross join lateral jsonb_array_elements_text(coalesce(c.previous -> '_linked_task_ids', '[]'::jsonb)) as lt(val)
    join public.exams ex on ex.id = c.exam_id and ex.user_id = new.user_id
   where c.daily_log_id = new.id and c.user_id = new.user_id
     and c.action = 'delete'
     and k.id = lt.val::uuid and k.user_id = new.user_id
     and k.origin_exam_id is null;

  -- 5. A container this check-in created to group existing work is empty now
  --    that its steps have been handed back. revert_daily_checkin could not
  --    remove it while it still sheltered them, so it goes here — and only if
  --    it is still untouched, which is the same test that function applies.
  delete from public.tasks t
   where t.user_id = new.user_id
     and t.origin_daily_log_id = new.id
     and t.status = 'pending'
     and t.completed_count = 0
     and not exists (select 1 from public.tasks c where c.parent_task_id = t.id)
     and not exists (select 1 from public.task_notes n where n.task_id = t.id)
     and not exists (select 1 from public.task_sessions s where s.task_id = t.id);

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. revert_daily_checkin: restore loop_preserved_steps, loop_skipped_steps,
--    and review_suppressed_until (2.6).
--    Base: supabase/migrations/20261205000100_mcp_infra.sql latest definition.
-- ---------------------------------------------------------------------------
create or replace function public.revert_daily_checkin(p_daily_log_id uuid) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user            uuid := auth.uid();
  v_log             record;
  v_tasks_restored  integer := 0;
  v_topics_restored integer := 0;
  v_tasks_deleted   integer := 0;
  v_tasks_recreated integer := 0;
  v_children_back   integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select id, status, reverted_at, previous_blocked_weekdays into v_log
    from public.daily_logs
   where id = p_daily_log_id and user_id = v_user
     for update;

  if not found then
    raise exception 'daily_log % not found', p_daily_log_id using errcode = 'P0002';
  end if;
  if v_log.status <> 'succeeded' then
    raise exception 'only a processed check-in can be undone' using errcode = '55000';
  end if;
  if v_log.reverted_at is not null then
    raise exception 'this check-in was already undone' using errcode = '55000';
  end if;

  update public.tasks t
     set status           = a.previous_status,
         -- A task this check-in moved to another day goes back to its own day,
         -- and to the day its window opened on before the move.
         due_date         = coalesce(a.previous_due_date, t.due_date),
         starts_on        = case when a.previous_due_date is null then t.starts_on else a.previous_starts_on end,
         completed_count  = coalesce(a.previous_completed_count, t.completed_count),
         correct_count    = a.previous_correct_count,
         confidence_level = a.previous_confidence_level,
         completed_at     = a.previous_completed_at,
         score_passed     = a.previous_score_passed
    from public.daily_log_task_updates a
   where a.daily_log_id = p_daily_log_id
     and a.user_id = v_user
     and t.id = a.task_id
     and t.user_id = v_user;
  get diagnostics v_tasks_restored = row_count;

  -- Deleted rows come back from their snapshots: parents first, so the steps
  -- have something to hang off.
  with restored as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, completed_at, created_at,
       pinned, is_extra, score_passed)
    select (d.snapshot ->> 'id')::uuid, v_user, (d.snapshot ->> 'topic_id')::uuid, null,
           (d.snapshot ->> 'type')::public.task_type,
           d.snapshot ->> 'title', d.snapshot ->> 'instructions',
           (d.snapshot ->> 'target_count')::smallint,
           coalesce((d.snapshot ->> 'completed_count')::smallint, 0),
           (d.snapshot ->> 'correct_count')::smallint,
           (d.snapshot ->> 'estimated_minutes')::smallint,
           (d.snapshot ->> 'due_date')::date,
           (d.snapshot ->> 'starts_on')::date,
           (d.snapshot ->> 'status')::public.task_status,
           (d.snapshot ->> 'confidence_level')::smallint,
           (d.snapshot ->> 'source')::public.task_source,
           (d.snapshot ->> 'rescheduled_from_task_id')::uuid,
           (d.snapshot ->> 'origin_daily_log_id')::uuid,
           (d.snapshot ->> 'origin_exam_id')::uuid,
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
      from public.daily_log_task_deletions d
     where d.daily_log_id = p_daily_log_id
       and d.user_id = v_user
       and d.snapshot ->> 'parent_task_id' is null
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_tasks_recreated from restored;

  with restored_children as (
    insert into public.tasks
      (id, user_id, topic_id, parent_task_id, type, title, instructions, target_count, completed_count,
       correct_count, estimated_minutes, due_date, starts_on, status, confidence_level, source,
       rescheduled_from_task_id, origin_daily_log_id, origin_exam_id, completed_at, created_at,
       pinned, is_extra, score_passed)
    select (d.snapshot ->> 'id')::uuid, v_user, (d.snapshot ->> 'topic_id')::uuid,
           (d.snapshot ->> 'parent_task_id')::uuid,
           (d.snapshot ->> 'type')::public.task_type,
           d.snapshot ->> 'title', d.snapshot ->> 'instructions',
           (d.snapshot ->> 'target_count')::smallint,
           coalesce((d.snapshot ->> 'completed_count')::smallint, 0),
           (d.snapshot ->> 'correct_count')::smallint,
           (d.snapshot ->> 'estimated_minutes')::smallint,
           (d.snapshot ->> 'due_date')::date,
           (d.snapshot ->> 'starts_on')::date,
           (d.snapshot ->> 'status')::public.task_status,
           (d.snapshot ->> 'confidence_level')::smallint,
           (d.snapshot ->> 'source')::public.task_source,
           (d.snapshot ->> 'rescheduled_from_task_id')::uuid,
           (d.snapshot ->> 'origin_daily_log_id')::uuid,
           (d.snapshot ->> 'origin_exam_id')::uuid,
           (d.snapshot ->> 'completed_at')::timestamptz,
           coalesce((d.snapshot ->> 'created_at')::timestamptz, now()),
           coalesce((d.snapshot ->> 'pinned')::boolean, false),
           coalesce((d.snapshot ->> 'is_extra')::boolean, false),
           (d.snapshot ->> 'score_passed')::boolean
      from public.daily_log_task_deletions d
     where d.daily_log_id = p_daily_log_id
       and d.user_id = v_user
       and d.snapshot ->> 'parent_task_id' is not null
       -- Only when the parent is back (or never left).
       and exists (select 1 from public.tasks p where p.id = (d.snapshot ->> 'parent_task_id')::uuid)
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_children_back from restored_children;

  update public.topics tp
     set ease_factor             = s.previous_ease_factor,
         interval_days           = s.previous_interval_days,
         repetitions             = s.previous_repetitions,
         next_review_on          = s.previous_next_review_on,
         last_reviewed_at        = s.previous_last_reviewed_at,
         has_advanced_material   = s.previous_has_advanced_material,
         loop_preserved_steps    = coalesce(s.previous_loop_preserved_steps, tp.loop_preserved_steps),
         loop_skipped_steps      = coalesce(s.previous_loop_skipped_steps, tp.loop_skipped_steps),
         review_suppressed_until = case
                                     when s.previous_loop_preserved_steps is not null
                                     then s.previous_review_suppressed_until
                                     else tp.review_suppressed_until
                                   end
    from public.daily_log_topic_updates s
   where s.daily_log_id = p_daily_log_id
     and s.user_id = v_user
     and tp.id = s.topic_id
     and tp.user_id = v_user;
  get diagnostics v_topics_restored = row_count;

  -- Work this check-in created, unless the student has since used it — and a
  -- parent counts as used when any of its steps has been.
  with removable as (
    select t.id, t.parent_task_id
      from public.tasks t
     where t.user_id = v_user
       and t.origin_daily_log_id = p_daily_log_id
       and t.status = 'pending'
       and t.completed_count = 0
       and not exists (select 1 from public.task_notes n where n.task_id = t.id)
       and not exists (select 1 from public.task_sessions s where s.task_id = t.id)
  ),
  keepers as (
    select p.id
      from public.tasks p
     where p.user_id = v_user
       and exists (
         select 1 from public.tasks c
          where c.parent_task_id = p.id and c.id not in (select id from removable)
       )
  ),
  removed_children as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is not null and t.id not in (select id from keepers)
    returning 1
  ),
  removed_parents as (
    delete from public.tasks t
     using removable r
     where t.id = r.id and r.parent_task_id is null and t.id not in (select id from keepers)
    returning 1
  )
  select (select count(*) from removed_children) + (select count(*) from removed_parents)
    into v_tasks_deleted;

  delete from public.topic_mistakes
   where user_id = v_user and source_daily_log_id = p_daily_log_id;

  -- Study time recorded by this change set (record_task_results logTime:true).
  delete from public.focus_sessions f
   using public.daily_log_focus_sessions df
   where df.daily_log_id = p_daily_log_id
     and df.user_id = v_user
     and f.id = df.focus_session_id
     and f.user_id = v_user;

  delete from public.daily_log_focus_sessions
   where daily_log_id = p_daily_log_id and user_id = v_user;

  -- A weekday this check-in closed opens again.
  if v_log.previous_blocked_weekdays is not null then
    update public.profiles
       set blocked_weekdays = v_log.previous_blocked_weekdays
     where id = v_user;
  end if;

  update public.daily_logs set reverted_at = now() where id = p_daily_log_id;

  return jsonb_build_object(
    'tasks_restored', v_tasks_restored,
    'topics_restored', v_topics_restored,
    'tasks_deleted', v_tasks_deleted,
    'tasks_recreated', v_tasks_recreated + v_children_back
  );
end;
$$;
