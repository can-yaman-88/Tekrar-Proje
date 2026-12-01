import { useCreateMasTask, useDeleteMasTask, useUpdateMasTask, type MasTask } from '@entities/mas';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';
import {
  emptyMasTaskForm,
  formFromTask,
  type MasTaskDefaults,
  type MasTaskForm,
  type MilestoneOption,
  toMasTaskChanges,
  toNewMasTask,
  validateMasTaskForm,
  withMilestone,
  withProject,
} from '../domain/mas-task-form';

const onError = (cause: Error) => showToast(`${describeError(cause).message} Değişiklik geri alındı.`, 'danger');

/**
 * One MAS task, new or being edited. The write shows at once (optimistic) and
 * is put back with a message if the server says no.
 */
export function useMasTaskForm({
  task = null,
  projectId = null,
  defaults = {},
  onDone,
}: {
  task?: MasTask | null;
  projectId?: string | null;
  defaults?: MasTaskDefaults;
  onDone?: () => void;
}) {
  const today = useToday();
  const [form, setForm] = useState<MasTaskForm>(() => (task ? formFromTask(task) : emptyMasTaskForm(today, projectId, defaults)));
  const [error, setError] = useState<string | null>(null);
  const create = useCreateMasTask();
  const update = useUpdateMasTask();
  const remove = useDeleteMasTask();

  const patch = useCallback((changes: Partial<MasTaskForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...changes }));
  }, []);

  const setProject = useCallback((id: string | null) => setForm((current) => withProject(current, id)), []);
  const setMilestone = useCallback(
    (milestone: Pick<MilestoneOption, 'id' | 'projectId'> | null) => setForm((current) => withMilestone(current, milestone)),
    [],
  );
  const setConsumes = useCallback((value: boolean) => patch({ consumesCapacity: value, capacityTouched: true }), [patch]);
  const setPage = useCallback((pageId: string | null) => patch({ pageId }), [patch]);

  const submit = useCallback(() => {
    const problem = validateMasTaskForm(form);
    if (problem) {
      setError(problem);
      return false;
    }
    if (task) {
      update.mutate({ id: task.id, changes: toMasTaskChanges(form) }, { onError });
    } else {
      create.mutate(toNewMasTask(form, crypto.randomUUID()), { onError });
      // Ready for the next one: the project, the day and the week's milestone stay, the rest clears.
      setForm((current) => ({
        ...emptyMasTaskForm(today, current.projectId, { milestoneId: current.milestoneId, pageId: current.pageId }),
        scheduledDate: current.scheduledDate,
        minutes: current.minutes,
        startTime: '',
      }));
    }
    onDone?.();
    return true;
  }, [create, form, onDone, task, today, update]);

  const deleteTask = useCallback(() => {
    if (!task) return;
    remove.mutate(task.id, { onError });
    onDone?.();
  }, [onDone, remove, task]);

  /** A routine's day is skipped, not deleted: deleted, the routine would write it again. */
  const skipTask = useCallback(() => {
    if (!task) return;
    update.mutate({ id: task.id, changes: { status: 'skipped' } }, { onError });
    onDone?.();
  }, [onDone, task, update]);

  return { form, error, today, patch, setProject, setMilestone, setConsumes, setPage, submit, deleteTask, skipTask, isEditing: task !== null };
}

export type MasTaskFormController = ReturnType<typeof useMasTaskForm>;
