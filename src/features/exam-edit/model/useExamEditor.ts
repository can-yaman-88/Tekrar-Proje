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
 */
export function useExamEditor(courseId: string) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: examKeys.all });
  const topics = useCourseTopics(courseId);

  const form = useForm<ExamFormValues, unknown, ExamFormOutput>({
    resolver: zodResolver(ExamFormSchema),
    defaultValues: {
      kind: 'midterm',
      title: 'Vize 1',
      examDate: addDays(todayLocal(), 14),
      fromWeek: '',
      untilWeek: '',
    },
  });

  const add = useMutation({
    // The exam and the topics it covers, in one step for the student: an exam
    // with no topics has nothing to plan.
    mutationFn: async (values: ExamFormOutput) => {
      const examId = await examRepository.create({
        courseId,
        kind: values.kind,
        title: values.title,
        examDate: values.examDate,
      });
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
      form.resetField('fromWeek');
      form.resetField('untilWeek');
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
      showToast(
        isAppError(error) && error.kind === 'conflict'
          ? 'Bu sınav zaten ekli.'
          : describeError(error).message,
        'danger',
      ),
  });

  const remove = useMutation({
    mutationFn: (examId: string) => examRepository.remove(examId),
    onSuccess: invalidate,
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    control: form.control,
    errors: {
      title: form.formState.errors.title?.message ?? null,
      examDate: form.formState.errors.examDate?.message ?? null,
      fromWeek: form.formState.errors.fromWeek?.message ?? null,
      untilWeek: form.formState.errors.untilWeek?.message ?? null,
    },
    isSaving: add.isPending,
    onSubmit: form.handleSubmit(
      (values) => add.mutate(values),
      (errors) => {
        const first = Object.values(errors).find((error) => error?.message);
        showToast(first?.message ?? 'Formda hatalı bir alan var.', 'danger');
      },
    ),
    onRemove: (examId: string) => remove.mutate(examId),
    isRemoving: remove.isPending,
  };
}

export type ExamEditorController = ReturnType<typeof useExamEditor>;
