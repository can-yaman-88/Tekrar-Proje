import { useCreateMasRoutine, useDeleteMasRoutine, useUpdateMasRoutine, type MasRoutine } from '@entities/mas';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';
import {
  emptyRoutineForm,
  formFromRoutine,
  type RoutineForm,
  toggleWeekday,
  toNewRoutine,
  toRoutineChanges,
  validateRoutineForm,
  withRoutineProject,
} from '../domain/routine-form';

const onError = (cause: Error) => showToast(`${describeError(cause).message} Değişiklik geri alındı.`, 'danger');

/** One routine, new or being edited; its days follow it as soon as it is saved. */
export function useRoutineForm({ routine, projectId = null, onDone }: { routine: MasRoutine | null; projectId?: string | null; onDone?: () => void }) {
  const today = useToday();
  const [form, setForm] = useState<RoutineForm>(() => (routine ? formFromRoutine(routine) : emptyRoutineForm(today, projectId)));
  const [error, setError] = useState<string | null>(null);
  const create = useCreateMasRoutine();
  const update = useUpdateMasRoutine();
  const remove = useDeleteMasRoutine();

  const patch = useCallback((changes: Partial<RoutineForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...changes }));
  }, []);

  const submit = useCallback(() => {
    const problem = validateRoutineForm(form);
    if (problem) {
      setError(problem);
      return;
    }
    if (routine) update.mutate({ id: routine.id, changes: toRoutineChanges(form) }, { onError });
    else create.mutate(toNewRoutine(form, crypto.randomUUID()), { onError });
    onDone?.();
  }, [create, form, onDone, routine, update]);

  return {
    form,
    error,
    today,
    patch,
    setProject: (id: string | null) => setForm((current) => withRoutineProject(current, id)),
    setConsumes: (value: boolean) => patch({ consumesCapacity: value, capacityTouched: true }),
    toggleDay: (day: number) => setForm((current) => ({ ...current, weekdays: toggleWeekday(current.weekdays, day) })),
    submit,
    deleteRoutine: () => {
      if (!routine) return;
      remove.mutate(routine.id, { onError });
      onDone?.();
    },
    isEditing: routine !== null,
  };
}

export type RoutineFormController = ReturnType<typeof useRoutineForm>;
