import { courseAccent, useCourses, useSetCourseArchived } from '@entities/course';
import { CourseDialog } from '@features/course-add';
import { SchoolCalendarCallout } from '@features/lms-calendar-connect';
import { SyllabusFindingsCallout } from '@features/syllabus-review';
import { coursePath, paths, SETTINGS_SECTIONS } from '@shared/config';
import { formatRelativeDay, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, buttonStyles, EmptyState, ErrorState, Page, Skeleton } from '@shared/ui';
import { Archive, ArchiveRestore, ArrowUpRight, BookOpen, CalendarClock, FileUp, GraduationCap, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

/** Every course at a glance: topics, the next exam; a click opens the course. */
export function CoursesPage() {
  const today = useToday();
  const courses = useCourses(today);
  const setArchived = useSetCourseArchived();
  const navigate = useNavigate();
  // "?ekle=ders": other screens send a student without a course straight to the dialog.
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(params.get('ekle') === 'ders');
  const closeAdd = () => {
    setAdding(false);
    if (params.has('ekle')) setParams({}, { replace: true });
  };
  const active = (courses.data ?? []).filter((course) => !course.archivedAt);
  const archived = (courses.data ?? []).filter((course) => Boolean(course.archivedAt));

  return (
    <Page
      title="Dersler"
      description="Her dersin konuları izlence sırasıyla, sınavları ve çalışma süresi."
      width="wide"
      actions={
        <>
          <Link to={`${paths.settings}#${SETTINGS_SECTIONS.syllabus}`} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
            <FileUp className="size-4" aria-hidden />
            İzlence yükle
          </Link>
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Ders ekle
          </Button>
        </>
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
        <EmptyState
          icon={GraduationCap}
          title="Henüz ders yok"
          message="Dersin adını yazman yeter. İzlencen varsa yükle: ders, konular ve sınavlar kendiliğinden çıkar."
          action={{ label: 'Ders ekle', onClick: () => setAdding(true) }}
        />
      ) : (
        <div className="space-y-8">
          <SyllabusFindingsCallout />
          {active.length > 0 ? <SchoolCalendarCallout /> : null}
          {active.length === 0 ? (
            <EmptyState icon={Archive} title="Aktif ders yok" message="Tüm derslerin arşivde. Aşağıdan istediğin dersi geri getirebilirsin." />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {active.map((course) => {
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

          {archived.length > 0 ? (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-fg-muted">
                <Archive className="size-4" aria-hidden />
                <h2>Arşivlenen dersler ({archived.length})</h2>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {archived.map((course) => (
                  <div key={course.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-3 opacity-80">
                    <Link to={coursePath(course.id)} className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-fg hover:text-primary">{course.name}</p>
                        <Badge tone="neutral">Arşivli</Badge>
                      </div>
                      <p className="text-xs text-fg-muted">{course.code ?? 'Kodsuz ders'} · {course.topicCount} konu</p>
                    </Link>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={ArchiveRestore}
                      loading={setArchived.isPending && setArchived.variables?.courseId === course.id}
                      onClick={() =>
                        setArchived.mutate(
                          { courseId: course.id, archived: false, courseName: course.name },
                          {
                            onSuccess: () => showToast(`${course.name} geri getirildi.`, 'success'),
                            onError: (error) => showToast(describeError(error).message, 'danger'),
                          },
                        )
                      }
                    >
                      Geri getir
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
      {adding ? <CourseDialog onClose={closeAdd} onAdded={(courseId) => void navigate(coursePath(courseId))} /> : null}
    </Page>
  );
}
