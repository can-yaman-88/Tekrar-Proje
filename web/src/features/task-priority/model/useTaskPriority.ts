import { taskKeys, taskMutationKeys, taskRepository, type Task } from '@entities/task';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/**
 * "Acil" by hand — the same flag a report sets with "fizik ödevi acil". An
 * urgent task goes to the top of the board, above even overdue work.
 */
export function useTaskPriority(task: Task) {
  const queryClient = useQueryClient();
  const mutation = useMutation<Task, Error, { taskId: string; isPriority: boolean }>({
    mutationKey: taskMutationKeys.setPriority,
    mutationFn: ({ taskId, isPriority }) => taskRepository.setPriority(taskId, isPriority),
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      showToast(updated.isPriority ? 'Acil olarak işaretlendi; listede en üste çıkar.' : 'Artık acil değil.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });

  return {
    isPriority: mutation.isPending ? (mutation.variables?.isPriority ?? false) : task.isPriority,
    isSaving: mutation.isPending,
    /** Only open work can be urgent. */
    isAvailable: task.status === 'pending' || task.status === 'in_progress',
    toggle: () => mutation.mutate({ taskId: task.id, isPriority: !task.isPriority }),
  };
}

export type TaskPriorityController = ReturnType<typeof useTaskPriority>;
