import type { IsoDate } from '@contracts/enums.contract';
import {
  isReviewTask,
  nextStatusOnToggle,
  taskKeys,
  taskMutationKeys,
  taskRepository,
  withStatus,
  type Task,
  type TaskStatus,
} from '@entities/task';
import { reviewKeys, topicKeys } from '@entities/topic';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { patchTaskCaches, restoreTaskCaches, type TaskCacheSnapshot } from './patchTaskCaches';

/** What a status change carries. */
export interface ToggleVariables {
  task: Task;
  status: TaskStatus;
  /** The day the student did it. */
  on: IsoDate;
  /** 1–5 when they rated how it went (review tasks ask). */
  confidence: number | null;
}

/** A rating of 1 means it did not come back: the work counts as failed, and the topic returns soon. */
export const statusForRating = (confidence: number): TaskStatus => (confidence <= 1 ? 'failed' : 'completed');

/**
 * Ticks a task (or a step) everywhere at once, rolls back on failure and
 * reconciles with the server afterwards. Status only changes through
 * `set_task_status`: finishing work there also counts as a review of its
 * topic, and taking the tick back takes the review back.
 */
export function useToggleTaskStatus() {
  const queryClient = useQueryClient();

  const mutation = useMutation<Task, Error, ToggleVariables, { snapshot: TaskCacheSnapshot }>({
    mutationKey: taskMutationKeys.toggle,
    mutationFn: ({ task, status, on, confidence }) => taskRepository.updateStatus(task.id, status, { on, confidence }),
    onMutate: async ({ task, status }) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.all });
      return { snapshot: patchTaskCaches(queryClient, task.id, (cached) => withStatus(cached, status)) };
    },
    onError: (error, _variables, context) => {
      restoreTaskCaches(queryClient, context?.snapshot);
      showToast(`${describeError(error).title} — değişiklik geri alındı.`, 'danger');
    },
    onSuccess: (updated) => {
      patchTaskCaches(queryClient, updated.id, () => updated);
    },
    // A group's own status follows its steps (a trigger), and the topic's
    // review schedule moves with finished work: everything is refetched.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: topicKeys.all }),
        queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
      ]),
  });

  // Finishing a review task asks how it went: that answer is the "son güven"
  // the topic shows, and a 1 sends the topic back tomorrow.
  const [rating, setRating] = useState<Task | null>(null);
  const { mutate } = mutation;

  const toggle = useCallback(
    (task: Task) => {
      if (task.status !== 'completed' && isReviewTask(task)) {
        setRating(task);
        return;
      }
      mutate({ task, status: nextStatusOnToggle(task), on: todayLocal(), confidence: null });
    },
    [mutate],
  );

  return {
    toggle,
    pendingTaskId: mutation.isPending ? (mutation.variables?.task.id ?? null) : null,
    /** State for the rating dialog; render it with ConfidenceDialog. */
    rating: {
      open: rating !== null,
      title: 'Tekrar nasıl geçti?',
      subtitle: rating ? `${rating.topic.title} · ${rating.title}` : null,
      onSelect: (confidence: number) => {
        if (rating) mutate({ task: rating, status: statusForRating(confidence), on: todayLocal(), confidence });
        setRating(null);
      },
      onDismiss: () => setRating(null),
      /** Finish it without a rating: counted as a plain pass. */
      secondary: {
        label: 'Puanlamadan bitir',
        onClick: () => {
          if (rating) mutate({ task: rating, status: 'completed', on: todayLocal(), confidence: null });
          setRating(null);
        },
      },
    },
  };
}

export type ToggleController = ReturnType<typeof useToggleTaskStatus>;
