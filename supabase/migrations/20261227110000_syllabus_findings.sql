-- Teslimleri izlenceden okuma: what a syllabus names besides its topics —
-- exams and hand-ins — waits for the student's yes.
--
-- syllabus_uploads.findings holds what was read (contract:
-- _shared/contracts/syllabus.contract.ts, SyllabusFindingsSchema) until the
-- student settles it: corrects the list, leaves out what is wrong, and has the
-- rest written. Exams become exams; hand-ins become homework, due on their
-- day, on the course's hidden "Genel" topic.
alter table public.syllabus_uploads
  add column findings jsonb,
  add column findings_settled_at timestamptz,
  add constraint syllabus_uploads_findings_shape
    check (findings is null or (jsonb_typeof(findings) = 'object' and octet_length(findings::text) <= 65536));

comment on column public.syllabus_uploads.findings is
  'Exams and hand-ins read off the syllabus, waiting for the student (SyllabusFindingsSchema); null when there were none.';
comment on column public.syllabus_uploads.findings_settled_at is
  'When the student went over the findings; null while they wait.';

-- A browser insert stays a bare pending request (see 20261215160000).
drop policy if exists "syllabus_uploads_insert_own_pending" on public.syllabus_uploads;
create policy "syllabus_uploads_insert_own_pending" on public.syllabus_uploads
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and course_id is null
    and llm_model is null
    and processed_at is null
    and error_message is null
    and findings is null
    and findings_settled_at is null
  );

-- Writes what the student approved and closes the list, in one transaction:
-- pressed twice, it writes once. Empty lists only close it ("hiçbiri").
create or replace function public.settle_syllabus_findings(
  p_upload_id uuid,
  p_exams     jsonb default '[]'::jsonb,
  p_deadlines jsonb default '[]'::jsonb
) returns jsonb
  language plpgsql security definer
  set search_path to ''
as $$
declare
  v_user      uuid := auth.uid();
  v_upload    public.syllabus_uploads%rowtype;
  v_general   uuid;
  v_exams     integer := 0;
  v_deadlines integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(p_exams) is distinct from 'array' or jsonb_typeof(p_deadlines) is distinct from 'array'
     or jsonb_array_length(p_exams) > 40 or jsonb_array_length(p_deadlines) > 60 then
    raise exception 'exams and deadlines must be short lists' using errcode = '22023';
  end if;

  select * into v_upload from public.syllabus_uploads where id = p_upload_id and user_id = v_user for update;
  if not found or v_upload.findings is null then
    raise exception 'nothing to settle for upload %', p_upload_id using errcode = 'P0002';
  end if;
  if v_upload.findings_settled_at is not null then
    raise exception 'upload % is settled already', p_upload_id using errcode = '55000';
  end if;
  if v_upload.course_id is null then
    raise exception 'the course of upload % is gone', p_upload_id using errcode = 'P0002';
  end if;

  -- An exam the course already has on that day is left as it is.
  with incoming as (
    select e.kind, left(btrim(e.title), 120) as title, e.date, e.weight_percent
      from jsonb_to_recordset(p_exams) as e(kind public.exam_kind, title text, date date, weight_percent numeric)
     where btrim(coalesce(e.title, '')) <> '' and e.date is not null
  ), inserted as (
    insert into public.exams (user_id, course_id, kind, title, exam_date, weight_percent)
    select distinct on (lower(i.title), i.date) v_user, v_upload.course_id, coalesce(i.kind, 'other'::public.exam_kind), i.title, i.date, i.weight_percent
      from incoming i
     where not exists (
       select 1 from public.exams existing
        where existing.course_id = v_upload.course_id
          and lower(existing.title) = lower(i.title)
          and existing.exam_date = i.date
     )
    returning 1
  )
  select count(*) into v_exams from inserted;

  insert into public.exam_topics (exam_id, topic_id, user_id)
  select distinct ex.id, tp.id, v_user
    from jsonb_to_recordset(p_exams) as i(title text, date date, topic_weeks jsonb)
    join public.exams ex
      on ex.course_id = v_upload.course_id and lower(ex.title) = lower(left(btrim(i.title), 120)) and ex.exam_date = i.date
    join lateral jsonb_array_elements_text(
      case when jsonb_typeof(i.topic_weeks) = 'array' then i.topic_weeks else '[]'::jsonb end) as w(week) on true
    join public.topics tp
      on tp.course_id = v_upload.course_id and tp.week_number = w.week::smallint and not tp.is_general
  on conflict (exam_id, topic_id) do nothing;

  if jsonb_array_length(p_deadlines) > 0 then
    v_general := public.course_general_topic(v_upload.course_id);
    with incoming as (
      select left(btrim(d.title), 200) as title, d.date, d.minutes
        from jsonb_to_recordset(p_deadlines) as d(title text, date date, minutes integer)
       where btrim(coalesce(d.title, '')) <> '' and d.date is not null
    ), inserted as (
      insert into public.tasks (user_id, topic_id, type, title, source, due_date, estimated_minutes)
      select distinct on (lower(i.title), i.date) v_user, v_general, 'problem_set'::public.task_type, i.title,
             'homework'::public.task_source, i.date,
             least(600, greatest(5, coalesce(i.minutes, 60)))
        from incoming i
       where not exists (
         select 1
           from public.tasks existing
           join public.topics tp on tp.id = existing.topic_id
          where tp.course_id = v_upload.course_id
            and lower(existing.title) = lower(i.title)
            and existing.due_date = i.date
       )
      returning 1
    )
    select count(*) into v_deadlines from inserted;
  end if;

  update public.syllabus_uploads set findings_settled_at = now() where id = p_upload_id;

  return jsonb_build_object('exams_added', v_exams, 'deadlines_added', v_deadlines);
end;
$$;

revoke all on function public.settle_syllabus_findings(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.settle_syllabus_findings(uuid, jsonb, jsonb) to authenticated, service_role;

comment on function public.settle_syllabus_findings(uuid, jsonb, jsonb) is
  'Writes the exams and hand-ins the student approved from a syllabus and closes its list.';
