import type { IsoDate } from '@contracts/enums.contract';
import { isHomework, isMixedSet, isOpen, taskKeys, taskRepository, type Task } from '@entities/task';
import { addDays, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/** Homework keeps the day someone else set, a mixed set its exam's, and a pinned task the student's own word. */
export const canPostpone = (task: Task): boolean => isOpen(task) && !isHomework(task) && !isMixedSet(task) && !task.pinned;

/** The task and its open steps whose day has come: they move together. */
export const idsToMove = (task: Task, board: readonly Task[], today: IsoDate): string[] => [
  task.id,
  ...board.filter((step) => step.parentTaskId === task.id && isOpen(step) && step.dueDate <= today).map((step) => step.id),
];

/** "Yarına bırak": the task leaves today for tomorrow, with a way back. */
export function usePostponeTask() {
  const today = useToday();
  const queryClient = useQueryClient();
  const move = useMutation({
    mutationKey: [...taskKeys.all, 'postpone'],
    mutationFn: ({ ids, to }: { ids: readonly string[]; to: IsoDate }) => taskRepository.moveMany(ids, to),
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });

  return {
    isPending: move.isPending,
    postpone: (task: Task, board: readonly Task[]) => {
      const ids = idsToMove(task, board, today);
      move.mutate(
        { ids, to: addDays(today, 1) },
        {
          // A late task comes back as today's: move_tasks takes no day further back than yesterday.
          onSuccess: () =>
            showToast('Yarına bırakıldı.', 'success', { label: 'Geri al', onClick: () => move.mutate({ ids, to: today }) }),
        },
      );
    },
  };
}
