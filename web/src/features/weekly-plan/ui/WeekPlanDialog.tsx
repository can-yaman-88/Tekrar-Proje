import type { WeeklyPlanMode } from '@contracts/weekly-plan.contract';
import { useCourses } from '@entities/course';
import { paths } from '@shared/config';
import { addDays, formatShortDate, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, buttonStyles, CheckField, Dialog, EmptyState, ErrorState, SegmentedControl, Skeleton } from '@shared/ui';
import { CalendarCheck, GraduationCap } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApplyWeekPlan, useRevertPlanRun, useWeekPlanPreview } from '../model/plan-runs.queries';
import { buildWeekPreview, weekToPlan } from '../model/weekPreview';

type Week = 'this' | 'next';
const WEEKS = [
  { value: 'this' as const, label: 'Bu hafta' },
  { value: 'next' as const, label: 'Gelecek hafta' },
];

export interface WeekPlanDialogProps {
  /** Left out: this week, or next week on a Sunday. */
  week?: Week;
  onClose: () => void;
}

/**
 * "Haftayı planla": the planner's own rules lay out the week, the student sees
 * it day by day and applies it or not. No AI and no key; every applied plan is
 * taken back from the toast or from Geçmiş. Mount it only while it is open.
 */
export function WeekPlanDialog({ week: firstWeek, onClose }: WeekPlanDialogProps) {
  const today = useToday();
  const [week, setWeek] = useState<Week>(firstWeek ?? weekToPlan(today));
  const [mode, setMode] = useState<WeeklyPlanMode>('replace');
  const weekStart = addDays(weekStartOf(today), week === 'next' ? 7 : 0);
  const courses = useCourses(today);
  const preview = useWeekPlanPreview(weekStart, mode, today);
  const apply = useApplyWeekPlan();
  const revert = useRevertPlanRun();

  const plan = preview.data;
  const view = plan ? buildWeekPreview(plan) : null;
  const runId = plan?.runId ?? null;
  const noCourse = courses.data?.every((course) => course.archivedAt) ?? false;
  const error = preview.isError ? describeError(preview.error) : null;
  // A plan that only clears old work is still a plan the student can apply.
  const isEmpty = view !== null && (runId === null || (view.days.length === 0 && view.removed.length === 0));

  const onApply = () => {
    if (runId === null) return;
    apply.mutate(runId, {
      onSuccess: (result) => {
        showToast(`Plan uygulandı: ${result.created} görev.`, 'success', {
          label: 'Geri al',
          onClick: () =>
            revert.mutate(runId, {
              onSuccess: () => showToast('Plan geri alındı.', 'success'),
              onError: (cause) => showToast(describeError(cause).message, 'danger'),
            }),
        });
        onClose();
      },
      onError: (cause) => {
        showToast(describeError(cause).message, 'danger');
        // The week moved under the preview: show the plan for the week as it is now.
        void preview.refetch();
      },
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Haftayı planla"
      description={`${formatShortDate(weekStart < today ? today : weekStart)} – ${formatShortDate(addDays(weekStart, 6))}. Uygulamadan hiçbir şey değişmez.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={apply.isPending}>
            Vazgeç
          </Button>
          <Button onClick={onApply} loading={apply.isPending} disabled={runId === null || isEmpty || preview.isFetching}>
            Planı uygula
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl<Week> label="Hangi hafta" options={WEEKS} value={week} onChange={setWeek} disabled={apply.isPending} />

        {error ? (
          <ErrorState title={error.title} message={error.message} action={{ label: 'Tekrar dene', onClick: () => void preview.refetch() }} />
        ) : preview.isFetching || view === null ? (
          <div className="space-y-3" aria-busy>
            <p className="text-[15px] text-fg-muted">Plan hazırlanıyor…</p>
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : isEmpty ? (
          <div className="pb-2 text-center">
            {noCourse ? (
              <EmptyState icon={GraduationCap} title="Önce bir ders ekle" message="Plan, derslerinin konularını günlere dağıtır." className="py-6" />
            ) : (
              <EmptyState icon={CalendarCheck} title="Bu haftaya eklenecek iş yok" message={view.notes[0] ?? 'Haftan zaten dolu görünüyor.'} className="py-6" />
            )}
            <Link to={noCourse ? `${paths.courses}?ekle=ders` : paths.courses} className={buttonStyles({ variant: 'secondary' })} onClick={onClose}>
              {noCourse ? 'Ders ekle' : 'Derslere git'}
            </Link>
          </div>
        ) : (
          <>
            <p className="text-[15px] font-semibold text-fg" aria-live="polite">
              {view.summary}
            </p>
            <ul className="space-y-3">
              {view.days.map((day) => (
                <li key={day.date} className="rounded-xl border border-border">
                  <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-2">
                    <h3 className="text-[15px] font-semibold text-fg">{day.label}</h3>
                    <span className="text-[13px] text-fg-muted tabular-nums">{day.totalLabel}</span>
                  </div>
                  <ul className="divide-y divide-border">
                    {day.items.map((item) => (
                      <li key={item.key} className="px-4 py-2.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="min-w-0 text-[15px] text-fg">{item.title}</p>
                          {item.minutesLabel ? <span className="shrink-0 text-[13px] text-fg-muted tabular-nums">{item.minutesLabel}</span> : null}
                        </div>
                        <p className="text-[13px] text-fg-muted">{[item.courseLabel, item.reason].filter(Boolean).join(' · ')}</p>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            {view.replacedLabel || view.keptLabel || view.notes.length > 0 ? (
              <div className="space-y-1.5 text-[13px] text-fg-muted">
                {view.replacedLabel ? (
                  <details>
                    <summary className="cursor-pointer py-1">{view.replacedLabel}</summary>
                    <ul className="list-disc space-y-0.5 pl-5">
                      {view.removed.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {view.keptLabel ? <p>{view.keptLabel}</p> : null}
                {view.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            ) : null}
          </>
        )}

        {/* Only worth asking when the plan would take something off the board, or has been told not to. */}
        {mode === 'add' || (view !== null && view.removed.length > 0) ? (
          <CheckField
            label="Önceki plan yerinde kalsın"
            description="Yeni işler onun üstüne eklenir."
            checked={mode === 'add'}
            onChange={(checked) => setMode(checked ? 'add' : 'replace')}
            disabled={preview.isFetching || apply.isPending}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
