import { courseAccent, useCourses, useCreateCourse } from '@entities/course';
import { useToday } from '@shared/lib/date';
import { describeError, isAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { accentPalette, Button, TextField } from '@shared/ui';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { CourseFormSchema, nextCourseColor } from '../domain/course.schema';

/** One course after another: a name, Enter, the next one. Code and colour can wait. */
export function CourseQuickAdd() {
  const courses = useCourses(useToday());
  const create = useCreateCourse();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const parsed = CourseFormSchema.safeParse({
      name,
      code: '',
      colorHex: nextCourseColor(accentPalette, (courses.data ?? []).map(courseAccent)),
    });
    if (!parsed.success) {
      setError('Dersin adını yaz, en az 2 karakter.');
      return;
    }
    create.mutate(
      { draft: parsed.data },
      {
        onSuccess: () => setName(''),
        onError: (cause) => {
          if (isAppError(cause) && cause.kind === 'conflict') setError('Bu adla bir dersin zaten var.');
          else showToast(describeError(cause).message, 'danger');
        },
      },
    );
  };

  return (
    <form
      className="flex items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!create.isPending) add();
      }}
      noValidate
    >
      <TextField
        label="Dersin adı"
        hideLabel
        name="courseName"
        placeholder="Dersin adı, örn. Statik"
        maxLength={120}
        autoComplete="off"
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
        className="flex-1"
      />
      <Button type="submit" variant="secondary" icon={Plus} loading={create.isPending}>
        Ekle
      </Button>
    </form>
  );
}
