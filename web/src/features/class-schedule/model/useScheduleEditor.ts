import { zodResolver } from '@hookform/resolvers/zod';
import {
  classSessionKeys,
  classSessionRepository,
  type ClassSession,
  type Weekday,
} from '@entities/class-session';
import { describeError, isAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { SessionFormSchema, type SessionFormOutput, type SessionFormValues } from '../domain/session.schema';

/** Add, update, remove timetable entries and single-date exceptions. Nothing here runs on its own. */
export function useScheduleEditor(defaultCourseId: string | null) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: classSessionKeys.all });

  const form = useForm<SessionFormValues, unknown, SessionFormOutput>({
    resolver: zodResolver(SessionFormSchema),
    defaultValues: {
      courseId: defaultCourseId ?? '',
      title: '',
      kind: 'lecture',
      weekday: 1,
      startTime: '09:00',
      endTime: '10:50',
      isLab: false,
      attend: true,
      location: '',
      validFrom: '',
      validUntil: '',
    },
  });

  const add = useMutation({
    mutationFn: (values: SessionFormOutput) =>
      classSessionRepository.create({
        courseId: values.courseId,
        title: values.title,
        kind: values.kind,
        weekday: values.weekday as Weekday,
        startTime: values.startTime,
        endTime: values.endTime,
        isLab: values.isLab,
        attend: values.attend,
        location: values.location,
        validFrom: values.validFrom,
        validUntil: values.validUntil,
      }),
    onSuccess: async () => {
      await invalidate();
      form.reset({ ...form.getValues(), title: '', location: '' });
      showToast('Program bloğu eklendi.', 'success');
    },
    onError: (error) =>
      // The unique slot constraint is the common case: say it in plain words.
      showToast(
        isAppError(error) && error.kind === 'conflict'
          ? 'Bu ders bu gün ve saatte zaten ekli.'
          : describeError(error).message,
        'danger',
      ),
  });

  const toggleAttend = useMutation({
    mutationFn: (session: ClassSession) =>
      classSessionRepository.update(session.id, { attend: !session.attend }),
    onSuccess: async (_data, session) => {
      await invalidate();
      showToast(
        session.attend
          ? 'Blok "katılmıyorum" olarak işaretlendi; artık kapasiteden düşmez.'
          : 'Blok "katılıyorum" olarak işaretlendi.',
        'info',
      );
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const addException = useMutation({
    mutationFn: (input: { sessionId: string; exceptionDate: string; note?: string | null }) =>
      classSessionRepository.upsertException({
        sessionId: input.sessionId,
        exceptionDate: input.exceptionDate,
        cancelled: true,
        note: input.note ?? null,
      }),
    onSuccess: async () => {
      await invalidate();
      showToast('Tek günlük iptal istisnası kaydedildi.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const removeException = useMutation({
    mutationFn: (exceptionId: string) => classSessionRepository.removeException(exceptionId),
    onSuccess: async () => {
      await invalidate();
      showToast('İstisna kaldırıldı.', 'info');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const remove = useMutation({
    mutationFn: (sessionId: string) => classSessionRepository.remove(sessionId),
    onSuccess: invalidate,
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    control: form.control,
    errors: {
      courseId: form.formState.errors.courseId?.message ?? null,
      title: form.formState.errors.title?.message ?? null,
      startTime: form.formState.errors.startTime?.message ?? null,
      endTime: form.formState.errors.endTime?.message ?? null,
      location: form.formState.errors.location?.message ?? null,
      validFrom: form.formState.errors.validFrom?.message ?? null,
      validUntil: form.formState.errors.validUntil?.message ?? null,
    },
    isSaving: add.isPending,
    onSubmit: form.handleSubmit(
      (values) => add.mutate(values),
      (errors) => {
        const first = Object.values(errors).find((error) => error?.message);
        showToast(first?.message ?? 'Formda hatalı bir alan var.', 'danger');
      },
    ),
    onToggleAttend: (session: ClassSession) => toggleAttend.mutate(session),
    isTogglingAttend: toggleAttend.isPending,
    onAddException: (sessionId: string, exceptionDate: string, note?: string | null) =>
      addException.mutate({ sessionId, exceptionDate, note }),
    onRemoveException: (exceptionId: string) => removeException.mutate(exceptionId),
    isUpdatingException: addException.isPending || removeException.isPending,
    onRemove: (sessionId: string) => remove.mutate(sessionId),
    isRemoving: remove.isPending,
  };
}

export type ScheduleEditorController = ReturnType<typeof useScheduleEditor>;
