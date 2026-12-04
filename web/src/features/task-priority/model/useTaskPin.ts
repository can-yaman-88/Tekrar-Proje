import { taskKeys, taskMutationKeys, taskRepository, type Task } from '@entities/task';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/**
 * "Sabitle" by hand — automatic planners (week shape, clearances, holds,
 * backlog spread, plan regeneration) will not move or remove a pinned task.
 */
export function useTaskPin(task: Task) {
  const queryClient = useQueryClient();
  const mutation = useMutation<Task, Error, { taskId: string; pinned: boolean }>({
    mutationKey: taskMutationKeys.setPinned,
    mutationFn: ({ taskId, pinned }) => taskRepository.setPinned(taskId, pinned),
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      showToast(
        updated.pinned
          ? 'Görev sabitlendi; otomatik planlayıcılar yerini değiştirmez.'
          : 'Sabitleme kaldırıldı.',
        'success',
      );
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });

  return {
    isPinned: mutation.isPending ? (mutation.variables?.pinned ?? false) : task.pinned,
    isSaving: mutation.isPending,
    /** Only open work needs pinning against automatic planners. */
    isAvailable: task.status === 'pending' || task.status === 'in_progress',
    toggle: () => mutation.mutate({ taskId: task.id, pinned: !task.pinned }),
  };
}

export type TaskPinController = ReturnType<typeof useTaskPin>;
