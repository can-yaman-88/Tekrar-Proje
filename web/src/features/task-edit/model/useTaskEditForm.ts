import { zodResolver } from '@hookform/resolvers/zod';
import {
  isHomework,
  relabelTask,
  taskGroupOf,
  taskKeys,
  taskMutationKeys,
  taskRepository,
  type Task,
  type TaskPatch,
  type TaskStatus,
} from '@entities/task';
import { reviewKeys, topicKeys } from '@entities/topic';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { TaskEditSchema, type TaskEditOutput, type TaskEditValues } from '../domain/task-edit.schema';

const toFormValues = (task: Task): TaskEditValues => ({
  // The label the card shows and the filter finds it under, "Ödev" included.
  label: taskGroupOf(task),
  instructions: task.instructions ?? '',
  dueDate: task.dueDate,
  startsOn: task.startsOn ?? '',
  targetCount: task.targetCount ?? '',
  completedCount: task.completedCount,
  estimatedMinutes: task.estimatedMinutes ?? '',
});

/**
 * Edit form + status change + delete for one task. Only ever called with a
 * loaded task: the form reads its defaults once.
 */
export function useTaskEditForm(task: Task, options: { onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: taskKeys.all });

  const form = useForm<TaskEditValues, unknown, TaskEditOutput>({
    resolver: zodResolver(TaskEditSchema),
    defaultValues: toFormValues(task),
  });

  // A check-in, another tab or the phone can rewrite the task while this page
  // is open; adopt the new values unless there are unsaved edits.
  const isDirty = form.formState.isDirty;
  const label = useWatch({ control: form.control, name: 'label' });
  useEffect(() => {
    if (!isDirty) form.reset(toFormValues(task));
  }, [task, isDirty, form]);

  const save = useMutation({
    mutationKey: taskMutationKeys.update,
    mutationFn: async ({ taskId, patch }: { taskId: string; patch: TaskPatch }) => {
      const updated = await taskRepository.update(taskId, patch);
      // A card's steps carry its homework mark with it, on and off.
      const homework = isHomework(updated);
      if (updated.parentTaskId === null && homework !== isHomework(task)) {
        await taskRepository.setStepsHomework(taskId, homework);
      }
      return updated;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(task.id), updated);
      form.reset(toFormValues(updated));
      showToast('Görev güncellendi.', 'success');
      return invalidate();
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const changeStatus = useMutation({
    mutationKey: taskMutationKeys.setStatus,
    mutationFn: ({ taskId, status }: { taskId: string; status: TaskStatus }) =>
      taskRepository.updateStatus(taskId, status),
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(task.id), updated);
      // Finishing or failing work moves its topic's review schedule too.
      return Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: topicKeys.all }),
        queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
      ]);
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const remove = useMutation({
    mutationKey: taskMutationKeys.remove,
    mutationFn: (taskId: string) => taskRepository.remove(taskId),
    onSuccess: async () => {
      await invalidate();
      showToast('Görev silindi.', 'success');
      options.onDeleted();
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    register: form.register,
    control: form.control,
    setValue: form.setValue,
    errors: form.formState.errors,
    isDirty,
    /** "Ödev" is picked (saved or not): the deadline fields and their help show. */
    isHomework: label === 'homework',
    /** The saved task is homework and the student picked another label. */
    dropsHomework: isHomework(task) && label !== 'homework',
    onReset: () => form.reset(toFormValues(task)),
    onSubmit: form.handleSubmit(
      (values) =>
        save.mutate({
          taskId: task.id,
          patch: {
            title: task.title,
            ...relabelTask(task, values.label),
            instructions: values.instructions,
            dueDate: values.dueDate,
            startsOn: values.startsOn,
            // The allocation table has its own card; editing the task must not
            // silently wipe the days the student pinned there.
            dayAllocations: task.dayAllocations,
            targetCount: values.targetCount,
            completedCount: values.completedCount,
            estimatedMinutes: values.estimatedMinutes,
            confidenceLevel: task.confidenceLevel,
          },
        }),
      (errors) => {
        const first = Object.values(errors).find((error) => error?.message);
        showToast(first?.message ?? 'Formda hatalı bir alan var.', 'danger');
      },
    ),
    isSaving: save.isPending,
    status: changeStatus.isPending ? (changeStatus.variables?.status ?? task.status) : task.status,
    onChangeStatus: (status: TaskStatus) => {
      if (status !== task.status) changeStatus.mutate({ taskId: task.id, status });
    },
    isChangingStatus: changeStatus.isPending,
    onDelete: async () => {
      const confirmed = await confirmAction({
        title: 'Görev silinsin mi?',
        // Deleting a task never deletes its material: it stays with the topic.
        message:
          task.attachmentCount > 0
            ? `"${task.title}" ve notları kalıcı olarak silinecek. Ekleri silinmez; konunun eklerinde kalır.`
            : `"${task.title}" ve notları kalıcı olarak silinecek.`,
        confirmLabel: 'Görevi sil',
        tone: 'danger',
      });
      if (confirmed) remove.mutate(task.id);
    },
    isDeleting: remove.isPending,
  };
}

export type TaskEditController = ReturnType<typeof useTaskEditForm>;
