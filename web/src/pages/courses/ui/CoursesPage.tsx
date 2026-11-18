import { courseAccent, useCourses } from '@entities/course';
import { coursePath, paths } from '@shared/config';
import { formatRelativeDay, useToday } from '@shared/lib/date';
import { buttonStyles, EmptyState, ErrorState, Page, Skeleton } from '@shared/ui';
import { describeError } from '@shared/lib/errors';
import { ArrowUpRight, BookOpen, CalendarClock, FileUp, GraduationCap } from 'lucide-react';
import { Link } from 'react-router';

/** Every course at a glance: topics, the next exam; a click opens the course. */
export function CoursesPage() {
  const today = useToday();
  const courses = useCourses(today);

  return (
    <Page
      title="Dersler"
      description="Her dersin konuları izlence sırasıyla, sınavları ve çalışma süresi."
      width="wide"
      actions={
        <Link to={paths.settings} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <FileUp className="size-4" aria-hidden />
          İzlence yükle
        </Link>
      }
    >
      {courses.isError ? (
        <ErrorState title="Dersler açılamadı" message={describeError(courses.error).message} action={{ label: 'Tekrar dene', onClick: () => void courses.refetch() }} />
      ) : courses.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : courses.data.length === 0 ? (
        <EmptyState icon={GraduationCap} title="Henüz ders yok" message="Ayarlar'dan bir PDF izlence yükle; ders, konular ve sınavlar otomatik çıkar." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {courses.data.map((course) => {
            const accent = courseAccent(course);
            return (
              <Link
                key={course.id}
                to={coursePath(course.id)}
                className="group relative overflow-hidden rounded-xl border border-border bg-surface p-5 shadow-soft transition-all hover:-translate-y-0.5 hover:border-border-strong hover:shadow-raised"
              >
                <span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: accent }} aria-hidden />
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-soft" style={{ backgroundColor: accent }}>
                    <BookOpen className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-fg">{course.name}</p>
                    <p className="text-xs text-fg-muted">{course.code ?? 'Kodsuz ders'}</p>
                  </div>
                  <ArrowUpRight className="size-4 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
                  <span>
                    <span className="font-semibold text-fg tabular-nums">{course.topicCount}</span> konu
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock className="size-3.5" aria-hidden />
                    {course.nextExam ? (
                      <>
                        {course.nextExam.title} · <span className="font-medium text-fg">{formatRelativeDay(course.nextExam.examDate, today)}</span>
                      </>
                    ) : (
                      'yaklaşan sınav yok'
                    )}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </Page>
  );
}
