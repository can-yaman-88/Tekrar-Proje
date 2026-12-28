import type { LmsCourse, LmsSource } from '@contracts/lms.contract';
import { APP } from '@domain/app-name';
import { suggestCourseMatches } from '@domain/lms';
import { type LmsMatchableCourse, useLmsCourses, useRefreshLmsCourses, useSetCourseLmsLink } from '@entities/lms';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Skeleton } from '@shared/ui';
import { Link2, RefreshCw, Sparkles } from 'lucide-react';
import { useMemo } from 'react';

const lmsLabel = (course: LmsCourse): string =>
  course.shortname && course.shortname !== course.fullname ? `${course.shortname} · ${course.fullname}` : course.fullname;

/**
 * Ders eşleştirme: which Moodle course each Tekrar course is. Only matched
 * courses are read; a Moodle course is matched to one Tekrar course at most.
 * Sure matches (a shared course code, the same name) are offered at once.
 * Through the calendar link the list holds the courses the calendar has named.
 */
export function LmsCourseMap({ lmsCourses, source = 'app' }: { lmsCourses: readonly LmsCourse[]; source?: LmsSource }) {
  const calendar = source === 'calendar';
  const courses = useLmsCourses();
  const setLink = useSetCourseLmsLink();
  const refresh = useRefreshLmsCourses();

  const list = useMemo(() => courses.data ?? [], [courses.data]);
  const suggestions = useMemo(() => {
    const taken = new Set(list.map((course) => course.lmsCourseId).filter((id): id is number => id !== null));
    return suggestCourseMatches(
      list.filter((course) => course.lmsCourseId === null),
      lmsCourses,
      taken,
    );
  }, [list, lmsCourses]);
  const byId = useMemo(() => new Map(lmsCourses.map((course) => [course.id, course])), [lmsCourses]);

  const choose = (course: LmsMatchableCourse, lmsCourseId: number | null) =>
    setLink.mutate(
      { courseId: course.id, lmsCourseId },
      { onError: (error) => showToast(describeError(error).message, 'danger') },
    );

  const acceptAll = async () => {
    try {
      for (const [courseId, lmsCourseId] of suggestions) await setLink.mutateAsync({ courseId, lmsCourseId });
      showToast(`${suggestions.size} ders eşleştirildi.`, 'success');
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };

  const refreshList = () =>
    refresh.mutate(undefined, {
      onSuccess: (status) => showToast(`${calendar ? 'Takvimde' : "Moodle'da"} ${status.courses.length} ders var.`, 'info'),
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });

  if (courses.isPending) return <Skeleton className="h-28 w-full" />;
  const matched = list.filter((course) => course.lmsCourseId !== null).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-fg-muted">
          {calendar
            ? 'Radar yalnızca eşleştirdiğin derslerin takvimini (teslimler, sınavlar) okur.'
            : 'Radar yalnızca eşleştirdiğin derslerin ödevlerini, duyurularını ve takvimini okur.'}{' '}
          <span className="text-fg">
            {matched}/{list.length} ders eşleşmiş.
          </span>
        </p>
        {suggestions.size > 0 ? (
          <Button size="sm" icon={Sparkles} loading={setLink.isPending} onClick={() => void acceptAll()}>
            {suggestions.size} öneriyi uygula
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={RefreshCw} loading={refresh.isPending} onClick={refreshList}>
          {calendar ? 'Takvimi yeniden oku' : 'Moodle derslerini yenile'}
        </Button>
      </div>

      {list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-fg-muted">
          {APP.at} henüz ders yok. Önce Dersler ekranından ders ekle, sonra burada eşleştir.
        </p>
      ) : lmsCourses.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-fg-muted">
          {calendar
            ? 'Takvimde henüz bir derse ait etkinlik yok. Hocalar teslim ya da sınav ekledikçe dersler burada belirir.'
            : 'Moodle bu hesapta ders listelemedi. "Moodle derslerini yenile" ile tekrar sor.'}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {list.map((course) => {
            const suggestion = course.lmsCourseId === null ? suggestions.get(course.id) : undefined;
            const suggested = suggestion === undefined ? undefined : byId.get(suggestion);
            return (
              <li key={course.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 sm:w-56 sm:shrink-0">
                  <p className="truncate text-sm font-medium text-fg">{course.name}</p>
                  {course.code ? <p className="truncate text-xs text-fg-muted">{course.code}</p> : null}
                </div>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Link2 className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  <select
                    aria-label={`${course.name} için Moodle dersi`}
                    value={course.lmsCourseId ?? ''}
                    onChange={(event) => choose(course, event.target.value === '' ? null : Number(event.target.value))}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none"
                  >
                    <option value="">— eşleşme yok —</option>
                    {lmsCourses.map((lms) => (
                      <option key={lms.id} value={lms.id}>
                        {lmsLabel(lms)}
                      </option>
                    ))}
                  </select>
                </div>
                {suggested ? (
                  <button
                    type="button"
                    onClick={() => choose(course, suggested.id)}
                    className="self-start rounded-full sm:self-center"
                    title={`Öneri: ${lmsLabel(suggested)}`}
                  >
                    <Badge tone="primary" className="max-w-56 truncate">
                      Öneri: {suggested.shortname || suggested.fullname}
                    </Badge>
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
