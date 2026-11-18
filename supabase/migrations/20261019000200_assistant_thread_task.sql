-- =============================================================================
-- A conversation opened from a task.
--
-- "Asistanla çalış" on a task's page opens a new conversation pointed at that
-- task, and the conversation is then one of the task's "Ekler", next to its
-- PDFs and links, so the student finds it again where the work is.
--
--   assistant_threads.task_id   the task the conversation was opened from.
--                               Set by the Edge Function when it creates the
--                               thread; the student may let go of it (null)
--                               from the task's page. A deleted task lets go
--                               of its conversations; they stay in the list.
-- =============================================================================

alter table public.assistant_threads
  add column task_id uuid;

-- (task_id, user_id): a conversation can only belong to one of its owner's tasks.
alter table public.assistant_threads
  add constraint assistant_threads_task_fk
    foreign key (task_id, user_id) references public.tasks (id, user_id)
    on delete set null (task_id);

create index assistant_threads_task_idx on public.assistant_threads (task_id, last_message_at desc)
  where task_id is not null;

comment on column public.assistant_threads.task_id is
  'The task the conversation was opened from ("Asistanla çalış"); it shows under that task''s attachments.';

grant update (task_id) on public.assistant_threads to authenticated;
