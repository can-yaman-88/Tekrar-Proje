import { useClassSchedule } from '@entities/class-session';
import { useScheduleDays, type ScheduleEditorController } from '@features/class-schedule';
import { ClassSessionRow } from '@features/class-schedule';
import { Card, CardHeader, EmptyState, Skeleton } from '@shared/ui';
import { CalendarDays } from 'lucide-react';

export interface ClassScheduleCardProps {
  editor: ScheduleEditorController;
}

/** The week's timetable, day by day: what the planner reads for busy days and teaching days. */
export function ClassScheduleCard({ editor }: ClassScheduleCardProps) {
  const schedule = useClassSchedule();
  const days = useScheduleDays(schedule.data);

  return (
    <Card>
      <CardHeader
        icon={CalendarDays}
        title="Ders programı"
        description="Program sen değiştirmedikçe olduğu gibi kalır. Planlayıcı ders günlerini ve o günün yoğunluğunu buradan okur; laboratuvar saatleri plana iş konmaz ama günü dolu sayar."
      />
      <div className="space-y-4 px-5 pb-5">
        {schedule.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : days.every((day) => day.sessions.length === 0) ? (
          <EmptyState icon={CalendarDays} title="Program boş" message="Aşağıdan ilk dersini ekle." className="py-6" />
        ) : (
          days
            .filter((day) => day.sessions.length > 0)
            .map((day) => (
              <section key={day.weekday} aria-label={day.label} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-sm font-semibold text-fg">{day.label}</h3>
                  {day.totalLabel ? <p className="text-[13px] text-fg-muted">{day.totalLabel}</p> : null}
                </div>
                <ul className="space-y-1.5">
                  {day.sessions.map((session) => (
                    <ClassSessionRow
                      key={session.id}
                      session={session}
                      onRemove={editor.onRemove}
                      removeDisabled={editor.isRemoving}
                    />
                  ))}
                </ul>
              </section>
            ))
        )}
      </div>
    </Card>
  );
}
