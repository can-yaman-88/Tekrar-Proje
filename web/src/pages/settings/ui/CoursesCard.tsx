import { useDeleteCourse, useSetCourseArchived, type CourseWithStats } from '@entities/course';
import { formatRelativeDay } from '@shared/lib/date';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Card, CardHeader, EmptyState, Skeleton } from '@shared/ui';
import { Archive, ArchiveRestore, BookOpen, Trash2 } from 'lucide-react';
import type { IsoDate } from '@contracts/enums.contract';
import { coursePath } from '@shared/config';
import { Link } from 'react-router';

export interface CoursesCardProps {
  courses: readonly CourseWithStats[] | undefined;
  isLoading: boolean;
  today: IsoDate;
}

/** Every course: topics in cycle, next exam, delete. Term start is shared (see TermWeekCard). */
export function CoursesCard({ courses, isLoading, today }: CoursesCardProps) {
  const remove = useDeleteCourse();
  const setArchived = useSetCourseArchived();

  return (
    <Card>
      <CardHeader
        icon={BookOpen}
        title="Dersler"
        description="İzlence yükleyince dersler burada oluşur. Bir dersi silmek konularını, sınavlarını, görevlerini ve program satırlarını da siler."
      />
      <div className="space-y-2 px-5 pb-5">
        {isLoading ? (
          <>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </>
        ) : !courses || courses.length === 0 ? (
          <EmptyState icon={BookOpen} title="Henüz ders yok" message="Yukarıdan bir PDF izlence yükle; ders ve konular otomatik çıkar." className="py-6" />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {courses.map((course) => (
              <li key={course.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Link to={coursePath(course.id)} className="block truncate text-sm font-medium text-fg hover:text-primary">
                    {course.name}
                  </Link>
                  <p className="text-[13px] text-fg-muted">
                    {course.topicCount} konu
                    {course.nextExam
                      ? ` · sıradaki sınav: ${course.nextExam.title} (${formatRelativeDay(course.nextExam.examDate, today)})`
                      : ' · yaklaşan sınav yok'}
                  </p>
                </div>
                {course.code ? <Badge tone="neutral">{course.code}</Badge> : null}
                {course.archivedAt ? <Badge tone="warning">Arşivli</Badge> : null}
                <Button
                  variant="ghost"
                  size="sm"
                  icon={course.archivedAt ? ArchiveRestore : Archive}
                  loading={setArchived.isPending && setArchived.variables?.courseId === course.id}
                  disabled={setArchived.isPending}
                  onClick={() =>
                    setArchived.mutate(
                      { courseId: course.id, archived: !course.archivedAt, courseName: course.name },
                      {
                        onSuccess: () =>
                          showToast(course.archivedAt ? `${course.name} geri getirildi.` : `${course.name} arşivlendi.`, 'success'),
                        onError: (error) => showToast(describeError(error).message, 'danger'),
                      },
                    )
                  }
                >
                  {course.archivedAt ? 'Geri getir' : 'Arşivle'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Trash2}
                  aria-label={`${course.name} dersini sil`}
                  loading={remove.isPending && remove.variables === course.id}
                  disabled={remove.isPending}
                  onClick={() => {
                    void confirmAction({
                      title: `${course.name} silinsin mi?`,
                      message: 'Konuları, sınavları, görevleri ve program satırları da silinir. Bu geri alınamaz.',
                      confirmLabel: 'Dersi sil',
                      tone: 'danger',
                    }).then((confirmed) => {
                      if (!confirmed) return;
                      remove.mutate(course.id, {
                        onSuccess: () => showToast(`${course.name} silindi.`, 'success'),
                        onError: (error) => showToast(describeError(error).message, 'danger'),
                      });
                    });
                  }}
                >
                  Sil
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
