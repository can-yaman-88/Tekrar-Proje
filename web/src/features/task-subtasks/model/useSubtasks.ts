import { isHomework, isMixedSet, taskKeys, taskRepository, useTaskSteps, type Task } from '@entities/task';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

const MAX_STEPS = 10;

/**
 * The steps of one task.
 *
 * Steps are a homework thing: the loop's own tasks (konsept, Feynman, sınav)
 * are single sittings and stay that way. Anything else already carries steps
 * because a check-in or the weekly plan made them, and those keep working.
 * Ticking a step goes through the same status change as the board's tick; the
 * screen passes it in.
 */
export function useSubtasks(task: Task, { onUngrouped }: { onUngrouped?: () => void } = {}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const steps = useTaskSteps(task.id);

  const rows = steps.data ?? [];
  const canAdd = isHomework(task) || rows.length > 0;
  // A mixed set's steps are one topic each, laid out by the exam plan: they
  // are scored, not added to, removed or scattered.
  const canEdit = !isMixedSet(task);

  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: taskKeys.all }), [queryClient]);

  const add = useMutation({
    mutationKey: [...taskKeys.all, 'add-step'],
    mutationFn: (title: string) =>
      taskRepository.addSubtask(task, {
        title,
        // The parent's estimate is shared out as steps are added, so a group
        // never costs more than the work it was created from.
        estimatedMinutes:
          task.estimatedMinutes === null ? null : Math.max(5, Math.round(task.estimatedMinutes / (rows.length + 1))),
        targetCount: null,
      }),
    onSuccess: async () => {
      setDraft('');
      await invalidate();
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  // "Grubu dağıt": the steps become tasks of their own. The container is
  // usually gone afterwards, so the screen showing it is told to leave.
  const ungroup = useMutation({
    mutationKey: [...taskKeys.all, 'ungroup'],
    mutationFn: () => taskRepository.ungroup(task.id),
    onSuccess: async (result) => {
      await invalidate();
      showToast(`${result.freed} adım ayrı görev oldu.`, 'success');
      if (result.container !== 'kept') onUngrouped?.();
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const remove = useMutation({
    mutationKey: [...taskKeys.all, 'remove-step'],
    mutationFn: (subtaskId: string) => taskRepository.remove(subtaskId),
    onSuccess: invalidate,
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    canAdd,
    canEdit,
    isLoading: steps.isPending,
    steps: rows,
    rows: rows.map((step) => ({
      id: step.id,
      title: step.title,
      isDone: step.status === 'completed',
      dueDate: step.dueDate,
      estimatedMinutes: step.estimatedMinutes,
    })),
    draft,
    onChangeDraft: setDraft,
    canSubmit: draft.trim().length > 1 && rows.length < MAX_STEPS && !add.isPending,
    isAdding: add.isPending,
    maxSteps: MAX_STEPS,
    onAdd: () => {
      const title = draft.trim();
      if (title.length < 2) return;
      if (rows.length >= MAX_STEPS) {
        showToast(`Bir görevde en fazla ${MAX_STEPS} adım olabilir.`, 'info');
        return;
      }
      add.mutate(title.slice(0, 200));
    },
    onRemove: async (subtaskId: string) => {
      const step = rows.find((row) => row.id === subtaskId);
      const confirmed = await confirmAction({
        title: 'Adım silinsin mi?',
        message: `"${step?.title ?? 'Adım'}" ve notları kalıcı olarak silinir. Ekleri silinmez; konunun eklerinde kalır.`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (confirmed) remove.mutate(subtaskId);
    },
    isRemoving: remove.isPending,
    /** Only a task that has steps can be taken apart. */
    canUngroup: canEdit && rows.length > 0 && task.parentTaskId === null,
    onUngroup: async () => {
      const confirmed = await confirmAction({
        title: 'Grup dağıtılsın mı?',
        message:
          'Her adım ayrı bir görev olur ve kendi kartıyla listede görünür. Üzerinde hiç çalışılmamış kapsayıcı silinir; çalışılmışsa kenara alınır.',
        confirmLabel: 'Grubu dağıt',
      });
      if (confirmed) ungroup.mutate();
    },
    isUngrouping: ungroup.isPending,
  };
}

export type SubtaskController = ReturnType<typeof useSubtasks>;
