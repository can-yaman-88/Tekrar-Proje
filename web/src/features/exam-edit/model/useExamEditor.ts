import { zodResolver } from '@hookform/resolvers/zod';
import { examKeys, examRepository, topicIdsInWeeks } from '@entities/exam';
import { topicKeys, useCourseTopics } from '@entities/topic';
import { addDays, todayLocal } from '@shared/lib/date';
import { describeError, isAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { ExamFormSchema, type ExamFormOutput, type ExamFormValues } from '../domain/exam.schema';

/**
 * The manual way in. Syllabi that date their exams by week — or not at all —
 * leave the student with nothing to plan around; this is how they fill it in.
 * The weeks it covers are linked in the same step: an exam with no topics
 * has nothing to plan.
 */
export function useExamEditor(courseId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: examKeys.all }),
      queryClient.invalidateQueries({ queryKey: ['courses'] }),
    ]);
  const topics = useCourseTopics(courseId);

  const form = useForm<ExamFormValues, unknown, ExamFormOutput>({
    resolver: zodResolver(ExamFormSchema),
    defaultValues: { kind: 'midterm', title: 'Vize 1', examDate: addDays(todayLocal(), 14), fromWeek: '', untilWeek: '' },
  });

  const add = useMutation({
    networkMode: 'always',
    mutationFn: async (values: ExamFormOutput) => {
      const examId = await examRepository.create({ courseId, kind: values.kind, title: values.title, examDate: values.examDate });
      const topicIds = topicIdsInWeeks(topics.data ?? [], values.fromWeek, values.untilWeek);
      const asked = values.fromWeek !== null || values.untilWeek !== null;
      if (topicIds.length === 0) return { linked: 0, asked };
      try {
        return { linked: await examRepository.setTopics(examId, topicIds), asked };
      } catch {
        // The exam is there; its topics can be picked on its own screen.
        return { linked: -1, asked };
      }
    },
    onSuccess: async ({ linked, asked }) => {
      await invalidate();
      if (linked > 0) void queryClient.invalidateQueries({ queryKey: topicKeys.all });
      form.reset({ ...form.getValues(), fromWeek: '', untilWeek: '' });
      showToast(
        linked > 0
          ? `Sınav eklendi; ${linked} konu bağlandı.`
          : linked < 0
            ? 'Sınav eklendi ama konular bağlanamadı; sınav ekranından seçebilirsin.'
            : asked
              ? 'Sınav eklendi; o haftalarda konu yok. Konuları sınav ekranından seçebilirsin.'
              : 'Sınav eklendi. Kapsadığı konuları sınav ekranından seçebilirsin.',
        linked < 0 ? 'info' : 'success',
      );
    },
    onError: (error) =>
      showToast(isAppError(error) && error.kind === 'conflict' ? 'Bu sınav zaten ekli.' : describeError(error).message, 'danger'),
  });

  const move = useMutation({
    networkMode: 'always',
    mutationFn: ({ examId, examDate }: { examId: string; examDate: string }) => examRepository.updateDate(examId, examDate),
    onSuccess: async () => {
      await invalidate();
      showToast('Sınav tarihi güncellendi.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const remove = useMutation({
    networkMode: 'always',
    mutationFn: (examId: string) => examRepository.remove(examId),
    onSuccess: async () => {
      await invalidate();
      showToast('Sınav silindi.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    register: form.register,
    errors: {
      title: form.formState.errors.title?.message ?? null,
      examDate: form.formState.errors.examDate?.message ?? null,
      fromWeek: form.formState.errors.fromWeek?.message ?? null,
      untilWeek: form.formState.errors.untilWeek?.message ?? null,
    },
    isSaving: add.isPending,
    onSubmit: form.handleSubmit((values) => add.mutate(values)),
    onMove: (examId: string, examDate: string) => move.mutate({ examId, examDate }),
    isMoving: move.isPending,
    onRemove: (examId: string) => remove.mutate(examId),
    isRemoving: remove.isPending,
  };
}

export type ExamEditorController = ReturnType<typeof useExamEditor>;
