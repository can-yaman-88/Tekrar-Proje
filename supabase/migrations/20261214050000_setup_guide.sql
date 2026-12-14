-- =============================================================================
-- Kurulum: the first-steps page (/kurulum)
--
-- profiles.setup_guide: what the student did with the first-steps list — the
-- steps they skipped, and whether they closed it. Whether a step is done is
-- never stored: setup_progress() reads it from their own rows, so a step
-- done anywhere (a syllabus from Ayarlar, a check-in) ticks itself. The rules
-- that turn these facts into steps are in _shared/domain/setup-guide.ts.
-- Accounts already using the app (they have a course) never see the list:
-- it starts closed for them.
-- =============================================================================

create or replace function public.setup_guide_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and (not (p ? 'skipped')
          or (jsonb_typeof(p -> 'skipped') = 'array'
              and jsonb_array_length(p -> 'skipped') <= 20
              and not exists (
                select 1
                  from jsonb_array_elements(p -> 'skipped') as step
                 where jsonb_typeof(step) <> 'string' or char_length(step #>> '{}') > 40)))
     and (not (p ? 'closedAt') or jsonb_typeof(p -> 'closedAt') in ('string', 'null'))
$$;

comment on function public.setup_guide_valid(jsonb) is
  'Shape check for profiles.setup_guide: {skipped?: string[] (≤ 20), closedAt?: string | null}.';

alter table public.profiles add column setup_guide jsonb;

-- Everyone already using the app is past the list.
update public.profiles p
   set setup_guide = case
         when exists (select 1 from public.courses c where c.user_id = p.id)
           then jsonb_build_object('closedAt', to_jsonb(now()))
         else '{}'::jsonb
       end;

alter table public.profiles
  alter column setup_guide set default '{}'::jsonb,
  alter column setup_guide set not null,
  add constraint profiles_setup_guide_valid check (public.setup_guide_valid(setup_guide));

comment on column public.profiles.setup_guide is
  'Kurulum list: steps the student skipped and when they closed it. Done is read from their rows (setup_progress).';

grant update (setup_guide) on public.profiles to authenticated;

-- What the student's rows say about each first step. Security invoker: RLS
-- and auth.uid() keep it to the caller's own rows.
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
    'topics',        exists (select 1 from public.topics t where t.user_id = auth.uid()),
    'exams',         exists (select 1 from public.exams e where e.user_id = auth.uid()),
    'termWeek',      exists (select 1 from public.courses c where c.user_id = auth.uid() and c.term_start_date is not null),
    'classSessions', exists (select 1 from public.class_sessions s where s.user_id = auth.uid()),
    'capacity',      exists (select 1 from public.profiles p
                              where p.id = auth.uid()
                                and (p.capacity_overrides <> '{}'::jsonb or cardinality(p.blocked_weekdays) > 0)),
    -- "Asistanla planla": a weekly plan applied, or work the planner put on the
    -- board (a weekly plan, an exam plan). A task added by hand does not count.
    'plan',          exists (select 1 from public.weekly_plan_runs r where r.user_id = auth.uid() and r.status = 'applied')
                     or exists (select 1 from public.tasks t
                                 where t.user_id = auth.uid() and t.source in ('ai_weekly_plan', 'exam_cram')),
    -- Timed with the app's own clock or the Focus Timer; minutes told in a check-in do not count.
    'session',       exists (select 1 from public.task_sessions s where s.user_id = auth.uid() and s.source_daily_log_id is null)
                     or exists (select 1 from public.focus_sessions f where f.user_id = auth.uid()),
    'checkIn',       exists (select 1 from public.daily_logs l where l.user_id = auth.uid())
  )
$$;

comment on function public.setup_progress() is
  'The caller''s first steps as facts (aiKey, courses, topics, exams, termWeek, classSessions, capacity, plan, session, checkIn).';

revoke execute on function public.setup_progress() from public, anon;
grant execute on function public.setup_progress() to authenticated, service_role;
