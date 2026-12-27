-- "Konusuz planla": a course whose topics the student does not want to enter
-- still gets work. While such a course has no topic to study, the weekly plan
-- gives it one general sitting a week, on its hidden "Genel" topic
-- (generate-weekly-plan/planner.ts). Off for every course until the student
-- turns it on, so no existing plan changes.
alter table public.courses add column general_study boolean not null default false;

comment on column public.courses.general_study is
  'Planned without topics: one general sitting a week while the course has no topic to study.';

-- The "Genel" topic is made here, once, so that planning a week never writes a topic.
create or replace function public.set_course_general_study(p_course_id uuid, p_on boolean) returns void
  language plpgsql
  set search_path to ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'p_on is required' using errcode = '22023';
  end if;
  -- Also checks that the course is the caller's own.
  perform public.course_general_topic(p_course_id);
  update public.courses set general_study = p_on where id = p_course_id and user_id = auth.uid();
end;
$$;

revoke all on function public.set_course_general_study(uuid, boolean) from public, anon;
grant execute on function public.set_course_general_study(uuid, boolean) to authenticated, service_role;

comment on function public.set_course_general_study(uuid, boolean) is
  'Turns "Konusuz planla" on or off for the caller''s own course.';
