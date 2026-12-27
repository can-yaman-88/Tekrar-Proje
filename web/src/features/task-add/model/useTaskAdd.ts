import { zodResolver } from '@hookform/resolvers/zod';
import type { IsoDate } from '@contracts/enums.contract';
import { useCourses } from '@entities/course';
import { guessTaskGroup, newTaskKind, type TaskGroup, useCreateTasks } from '@entities/task';
import { topicKeys, topicRepository, useCourseTopics } from '@entities/topic';
import { addDays, formatRelativeDay, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { defaultDaysAhead, defaultMinutes, TaskAddSchema, type TaskAddOutput, type TaskAddValues } from '../domain/task-add.schema';

export interface TaskAddOptions {
  courseId?: string;
  topicId?: string;
  onAdded: () => void;
}

/**
 * "Görev ekle". The label follows the task's own words and the day and the
 * minutes follow the label, until the student sets one of them by hand.
 */
export function useTaskAdd({ courseId, topicId, onAdded }: TaskAddOptions) {
  const today = useToday();
  const queryClient = useQueryClient();
  const courses = useCourses(today);
  const active = (courses.data ?? []).filter((course) => !course.archivedAt);
  const create = useCreateTasks();
  const [touched, setTouched] = useState({ group: false, dueDate: false, minutes: false });

  const form = useForm<TaskAddValues, unknown, TaskAddOutput>({
    resolver: zodResolver(TaskAddSchema),
    defaultValues: { title: '', courseId: courseId ?? '', topicId: topicId ?? '', group: 'concepts', dueDate: today, minutes: defaultMinutes('concepts') },
  });
  const [picked, group] = useWatch({ control: form.control, name: ['courseId', 'group'] });
  // One course only: there is nothing to pick.
  const effectiveCourse = picked || (active.length === 1 ? (active[0]?.id ?? '') : '');
  const topics = useCourseTopics(effectiveCourse, effectiveCourse !== '');

  const applyGroup = (next: TaskGroup) => {
    form.setValue('group', next);
    if (!touched.dueDate) form.setValue('dueDate', addDays(today, defaultDaysAhead(next)));
    if (!touched.minutes) form.setValue('minutes', defaultMinutes(next));
  };

  const save = useMutation({
    networkMode: 'always',
    mutationFn: async (values: TaskAddOutput) => {
      const topic = values.topicId || (await topicRepository.generalTopicOf(values.courseId));
      await create.mutateAsync([
        {
          id: crypto.randomUUID(),
          topicId: topic,
          title: values.title,
          ...newTaskKind(values.group),
          dueDate: values.dueDate as IsoDate,
          estimatedMinutes: values.minutes,
        },
      ]);
    },
    onSuccess: (_result, values) => {
      void queryClient.invalidateQueries({ queryKey: topicKeys.all });
      const day = formatRelativeDay(values.dueDate, today);
      showToast(values.group === 'homework' ? `Ödev eklendi. Teslimi ${day}.` : `Görev eklendi: ${day}.`, 'success');
      onAdded();
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    form,
    isLoading: courses.isPending,
    courses: active,
    courseId: effectiveCourse,
    topics: topics.data ?? [],
    group,
    isSaving: save.isPending,
    onTitle: (title: string) => {
      form.setValue('title', title, { shouldValidate: form.formState.isSubmitted });
      if (!touched.group) applyGroup(guessTaskGroup(title));
    },
    onCourse: (id: string) => {
      form.setValue('courseId', id, { shouldValidate: form.formState.isSubmitted });
      form.setValue('topicId', '');
    },
    onGroup: (next: TaskGroup) => {
      setTouched((current) => ({ ...current, group: true }));
      applyGroup(next);
    },
    onTouch: (field: 'dueDate' | 'minutes') => setTouched((current) => ({ ...current, [field]: true })),
    onSubmit: () => {
      if (!form.getValues('courseId') && effectiveCourse) form.setValue('courseId', effectiveCourse);
      return form.handleSubmit((values) => save.mutate(values))();
    },
  };
}
