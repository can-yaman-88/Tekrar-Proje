-- ============================================================================
-- Okul radarı: school homework marked applied that never became a task.
--
-- "/okul" used to give the check-in planner only the topics in the study loop,
-- while the radar's reader picks a homework's topic from all of a course's
-- topics. Homework on a course kept out of the loop (English II, every topic
-- outside it) was dropped by the planner without a word, and its update was
-- still marked applied: gone from the inbox, no task anywhere.
--
-- lms-sync now keeps those topics and leaves such an update in the inbox. The
-- ones already caught are put back here: applied, with no task recorded, a
-- suggestion of new work only, and no task of that title from its check-in.
-- ============================================================================

update public.lms_events e
   set status = 'pending', daily_log_id = null, triaged_at = null
 where e.status = 'applied'
   and cardinality(e.applied_task_ids) = 0
   and jsonb_array_length(coalesce(e.proposal #> '{changes,plannedWork}', '[]'::jsonb)) > 0
   and jsonb_array_length(coalesce(e.proposal #> '{changes,examChanges}', '[]'::jsonb)) = 0
   and jsonb_array_length(coalesce(e.proposal #> '{changes,examScopes}', '[]'::jsonb)) = 0
   and jsonb_array_length(coalesce(e.proposal #> '{changes,taskNotes}', '[]'::jsonb)) = 0
   and not exists (
     select 1
       from public.tasks t
      where t.user_id = e.user_id
        and e.daily_log_id is not null
        and t.origin_daily_log_id = e.daily_log_id
        and t.title in (select jsonb_array_elements(e.proposal #> '{changes,plannedWork}') ->> 'title')
   );
