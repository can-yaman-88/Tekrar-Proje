import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Card, CardBody, CardHeader } from '@shared/ui';
import { Clock } from 'lucide-react';
import type { TimeOfDayRow, WeekdayAverageRow } from '../model/stats';

export interface PatternCardProps {
  weekdays: readonly WeekdayAverageRow[];
  timeOfDay: readonly TimeOfDayRow[];
}

/** Weekday averages (Pzt…Paz) and time-of-day distribution (sabah/öğle/akşam/gece). */
export function PatternCard({ weekdays, timeOfDay }: PatternCardProps) {
  const maxWeekday = Math.max(1, ...weekdays.map((row) => row.averageMinutes));
  const peakWeekday = weekdays.reduce((best, row) => Math.max(best, row.averageMinutes), 0);

  const maxTimeOfDay = Math.max(1, ...timeOfDay.map((row) => row.totalMinutes));
  const peakTimeOfDay = timeOfDay.reduce((best, row) => Math.max(best, row.totalMinutes), 0);

  return (
    <Card>
      <CardHeader
        icon={Clock}
        title="Düzen"
        description="Haftanın günlerine göre ortalama ve günün saatlerine göre dağılım."
      />
      <CardBody className="grid gap-6 border-t border-border pt-4 md:grid-cols-2">
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
            Haftanın günleri (günlük ort.)
          </h3>
          <ul className="space-y-2">
            {weekdays.map((row) => {
              const width = row.averageMinutes > 0 ? Math.max(3, Math.round((row.averageMinutes / maxWeekday) * 100)) : 0;
              const isPeak = peakWeekday > 0 && row.averageMinutes === peakWeekday;
              return (
                <li key={row.weekday} className="flex items-center gap-3 text-sm">
                  <span className={cn('w-8 shrink-0 text-xs', isPeak ? 'font-semibold text-fg' : 'text-fg-muted')}>
                    {row.label}
                  </span>
                  <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-300"
                      style={{ width: `${width}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      'w-20 shrink-0 text-right text-xs tabular-nums',
                      isPeak ? 'font-semibold text-fg' : 'text-fg-muted',
                    )}
                  >
                    {formatMinutes(row.averageMinutes)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
            Günün saatleri
          </h3>
          <ul className="space-y-2.5">
            {timeOfDay.map((row) => {
              const width = row.totalMinutes > 0 ? Math.max(3, Math.round((row.totalMinutes / maxTimeOfDay) * 100)) : 0;
              const isPeak = peakTimeOfDay > 0 && row.totalMinutes === peakTimeOfDay;
              const pct = Math.round(row.share * 100);
              return (
                <li key={row.bucket} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className={cn(isPeak ? 'font-semibold text-fg' : 'text-fg')}>
                      {row.label}{' '}
                      <span className="font-normal text-fg-subtle tabular-nums">{row.hoursLabel}</span>
                    </span>
                    <span className={cn('shrink-0 tabular-nums', isPeak ? 'font-semibold text-fg' : 'text-fg-muted')}>
                      {formatMinutes(row.totalMinutes)} · %{pct}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted" aria-hidden>
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${width}%`, backgroundColor: 'var(--neon-cyan)' }}
                    />
                  </div>
                  {row.averageMinutes > 0 ? (
                    <p className="text-[11px] text-fg-subtle tabular-nums">
                      Günlük ort. {formatMinutes(row.averageMinutes)} · {row.sessions} oturum
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      </CardBody>
    </Card>
  );
}
