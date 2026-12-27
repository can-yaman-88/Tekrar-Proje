import { courseAccent, type CourseWithStats, useDeleteCourse } from '@entities/course';
import { CourseDialog, CourseQuickAdd } from '@features/course-add';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { IconButton } from '@shared/ui';
import { PencilLine, Trash2 } from 'lucide-react';
import { useState } from 'react';

/** "Hangi derslerin var?" */
export function CoursesStep({ courses }: { courses: readonly CourseWithStats[] }) {
  const remove = useDeleteCourse();
  const [editing, setEditing] = useState<CourseWithStats | null>(null);

  const onRemove = async (course: CourseWithStats) => {
    const confirmed = await confirmAction({
      title: `${course.name} silinsin mi?`,
      message: 'Konuları, sınavları ve görevleri de silinir. Bu geri alınamaz.',
      confirmLabel: 'Dersi sil',
      tone: 'danger',
    });
    if (confirmed) remove.mutate(course.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
  };

  return (
    <div className="space-y-4">
      <CourseQuickAdd />
      {courses.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Eklediğin dersler">
          {courses.map((course) => (
            <li key={course.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: courseAccent(course) }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[15px] text-fg">{course.name}</span>
              <IconButton icon={PencilLine} label={`${course.name} dersini düzenle`} onClick={() => setEditing(course)} />
              <IconButton icon={Trash2} label={`${course.name} dersini sil`} disabled={remove.isPending} onClick={() => void onRemove(course)} />
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? <CourseDialog course={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
