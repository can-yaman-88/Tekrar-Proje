import { type AssistantThread, useTaskThreads, useTurnsInFlight, useUpdateThread, withTurnsInFlight } from '@entities/assistant';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';

export interface TaskChatsController {
  threads: AssistantThread[];
  /** Conversations whose answer this tab is still waiting on. */
  busyIds: ReadonlySet<string>;
  isLoading: boolean;
  /** Takes a conversation off the task; it stays in the assistant's list. */
  unlink: (thread: AssistantThread) => void;
}

/**
 * The conversations opened from a task's page, newest first. One just asked
 * shows before the server's row is read, and one taken off the task goes at
 * once (put back if that fails).
 */
export function useTaskChats(taskId: string): TaskChatsController {
  const query = useTaskThreads(taskId);
  const inFlight = useTurnsInFlight();
  const { mutate } = useUpdateThread();
  const threads = useMemo(
    () => withTurnsInFlight(query.data ?? [], inFlight).filter((thread) => thread.taskId === taskId),
    [inFlight, query.data, taskId],
  );
  const busyIds = useMemo(() => new Set(inFlight.keys()), [inFlight]);
  const unlink = useCallback(
    (thread: AssistantThread) =>
      mutate(
        { threadId: thread.id, taskId: null },
        {
          onSuccess: () => showToast('Sohbet görevden ayrıldı; asistandaki listede duruyor.', 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    [mutate],
  );
  return { threads, busyIds, isLoading: query.isPending, unlink };
}
