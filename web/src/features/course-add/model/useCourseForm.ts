import { zodResolver } from '@hookform/resolvers/zod';
import { courseAccent, type CourseRef, useCourses, useCreateCourse, useUpdateCourse } from '@entities/course';
import { useToday } from '@shared/lib/date';
import { describeError, isAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { accentPalette } from '@shared/ui';
import { useForm } from 'react-hook-form';
import { CourseFormSchema, type CourseFormOutput, type CourseFormValues, nextCourseColor } from '../domain/course.schema';

export interface CourseFormOptions {
  /** The course being changed; none when a new one is added. */
  course?: CourseRef;
  onSaved: (courseId: string, name: string) => void;
}

/** "Ders ekle" and "Dersi düzenle": the same three fields. */
export function useCourseForm({ course, onSaved }: CourseFormOptions) {
  const today = useToday();
  const courses = useCourses(today);
  const create = useCreateCourse();
  const update = useUpdateCourse();
  const suggested = nextCourseColor(accentPalette, (courses.data ?? []).map(courseAccent));

  const form = useForm<CourseFormValues, unknown, CourseFormOutput>({
    resolver: zodResolver(CourseFormSchema),
    defaultValues: { name: course?.name ?? '', code: course?.code ?? '', colorHex: course ? courseAccent(course) : suggested },
  });

  const onError = (error: Error) => {
    if (isAppError(error) && error.kind === 'conflict') form.setError('name', { message: 'Bu adla bir dersin zaten var.' });
    else showToast(describeError(error).message, 'danger');
  };

  return {
    form,
    colors: accentPalette,
    isSaving: create.isPending || update.isPending,
    onSubmit: form.handleSubmit((draft) => {
      if (course) {
        update.mutate({ courseId: course.id, draft }, { onError, onSuccess: () => onSaved(course.id, draft.name) });
        return;
      }
      create.mutate({ draft }, { onError, onSuccess: (courseId) => onSaved(courseId, draft.name) });
    }),
  };
}
