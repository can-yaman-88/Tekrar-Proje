-- İlk kurulum: "konularını gir" is also answered by "konusuz çalış"
-- (courses.general_study, 20261227100000) — such a course is planned as a
-- whole and has nothing to list. Everything else reads as before.
create or replace function public.setup_progress()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'aiKey',         exists (select 1 from public.profiles p where p.id = auth.uid() and p.llm_key_set_at is not null),
    'courses',       exists (select 1 from public.courses c where c.user_id = auth.uid()),
    'topics',        exists (select 1 from public.topics t where t.user_id = auth.uid() and not t.is_general)
                     or exists (select 1 from public.courses c where c.user_id = auth.uid() and c.general_study),
    'exams',         exists (select 1 from public.exams e where e.user_id = auth.uid()),
    'termWeek',      exists (select 1 from public.courses c where c.user_id = auth.uid() and c.term_start_date is not null),
    'classSessions', exists (select 1 from public.class_sessions s where s.user_id = auth.uid()),
    'capacity',      exists (select 1 from public.profiles p
                              where p.id = auth.uid()
                                and (p.capacity_overrides <> '{}'::jsonb or cardinality(p.blocked_weekdays) > 0)),
    'plan',          exists (select 1 from public.weekly_plan_runs r where r.user_id = auth.uid() and r.status = 'applied')
                     or exists (select 1 from public.tasks t
                                 where t.user_id = auth.uid() and t.source in ('ai_weekly_plan', 'exam_cram')),
    'session',       exists (select 1 from public.task_sessions s where s.user_id = auth.uid() and s.source_daily_log_id is null)
                     or exists (select 1 from public.focus_sessions f where f.user_id = auth.uid()),
    'checkIn',       exists (select 1 from public.daily_logs l where l.user_id = auth.uid())
  )
$$;
