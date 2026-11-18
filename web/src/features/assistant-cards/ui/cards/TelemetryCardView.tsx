import type { TelemetryCard, TelemetryExamPace } from '@contracts/assistant.contract';
import { examPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort, formatMinutes } from '@shared/lib/date';
import { Activity, CalendarClock, Gauge } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CardShell } from '../CardShell';

/** Day by day: what capacity allowed, what was planned, what was studied (task timer and Focus Timer). */
export function CapacityChart({ days }: { days: TelemetryCard['days'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(30, ...days.flatMap((day) => [day.capacityMinutes, day.plannedMinutes, day.actualMinutes]));
  const percent = (minutes: number) => `${Math.min(100, (minutes / max) * 100)}%`;
  const shown = hover !== null ? days[hover] : null;
  const labelEvery = Math.max(1, Math.ceil(days.length / 10));
  const totals = days.reduce(
    (sum, day) => ({ capacity: sum.capacity + day.capacityMinutes, planned: sum.planned + day.plannedMinutes, actual: sum.actual + day.actualMinutes }),
    { capacity: 0, planned: 0, actual: 0 },
  );

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-warning" /> Kapasite {formatMinutes(totals.capacity)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary/25" /> Planlanan {formatMinutes(totals.planned)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" /> Çalışılan {formatMinutes(totals.actual)}
        </span>
      </div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <div role="img" aria-label="Gün gün kapasite, plan ve gerçekleşen çalışma" className="flex h-32 items-end gap-[3px] border-b border-border">
          {days.map((day, index) => (
            <div key={day.date} onMouseEnter={() => setHover(index)} className="relative flex h-full min-w-0 flex-1 items-end justify-center">
              <div className={cn('absolute inset-x-0 bottom-0 rounded-t-sm bg-primary/20', hover === index && 'bg-primary/30')} style={{ height: percent(day.plannedMinutes) }} />
              <div
                className={cn('relative w-[55%] rounded-t-sm', day.actualMinutes >= day.capacityMinutes * 0.8 && day.actualMinutes > 0 ? 'bg-success' : 'bg-primary')}
                style={{ height: percent(day.actualMinutes) }}
              />
              {day.capacityMinutes > 0 ? (
                <div className="absolute inset-x-0 border-t-2 border-dashed border-warning/80" style={{ bottom: percent(day.capacityMinutes) }} />
              ) : null}
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-[3px]">
          {days.map((day, index) => (
            <span key={day.date} className="min-w-0 flex-1 text-center text-[10px] text-fg-subtle tabular-nums">
              {index % labelEvery === 0 ? day.date.slice(8) : ''}
            </span>
          ))}
        </div>
        {shown ? (
          <div className="pointer-events-none absolute top-0 right-0 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-soft">
            <p className="font-medium text-fg">{formatDayShort(shown.date)}</p>
            <p className="text-fg-muted">
              Kapasite {formatMinutes(shown.capacityMinutes)} · Plan {formatMinutes(shown.plannedMinutes)} · Çalışılan{' '}
              <span className="font-medium text-fg">{formatMinutes(shown.actualMinutes)}</span>
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** "Günde +X dk çalışırsam ne zaman biter?" — the student's own numbers, the pace they would make. */
export function PaceSimulator({ exam }: { exam: TelemetryExamPace }) {
  const [extra, setExtra] = useState(0);
  const sliderId = useId();
  const projection = useMemo(() => {
    const extraPerWeek = exam.minutesPerTopic ? (extra * 7) / exam.minutesPerTopic : 0;
    const pace = exam.pacePerWeek + extraPerWeek;
    const weeksNeeded = pace > 0 ? exam.topicsLeft / pace : Number.POSITIVE_INFINITY;
    const weeksLeft = Math.max(0, exam.daysLeft) / 7;
    return { pace, weeksNeeded, weeksLeft, makesIt: weeksNeeded <= weeksLeft };
  }, [exam, extra]);
  const ratio = exam.neededPerWeek > 0 ? Math.min(1, exam.pacePerWeek / exam.neededPerWeek) : 1;
  const fmt = (value: number) => value.toLocaleString('tr-TR', { maximumFractionDigits: 1 });

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link to={examPath(exam.examId)} className="text-sm font-semibold text-fg hover:text-primary">
          {exam.title}
        </Link>
        <span className={cn('text-xs font-medium', exam.daysLeft <= 7 ? 'text-danger' : 'text-fg-muted')}>
          {exam.daysLeft} gün sonra · {exam.topicsLeft}/{exam.topicsTotal} konu kaldı
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted">
        <div className={cn('h-full rounded-full', ratio >= 1 ? 'bg-success' : ratio >= 0.6 ? 'bg-warning' : 'bg-danger')} style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-fg-muted">
        Şu anki hızın haftada <span className="font-medium text-fg">{fmt(exam.pacePerWeek)}</span> konu, gereken{' '}
        <span className="font-medium text-fg">{fmt(exam.neededPerWeek)}</span>. Sınava kadar günde ortalama {formatMinutes(exam.freeMinutesPerDay)} boş
        kapasiten var.
      </p>
      {exam.minutesPerTopic ? (
        <div className="mt-3">
          <label htmlFor={sliderId} className="flex items-center justify-between text-xs font-medium text-fg">
            <span>Günde +{extra} dk çalışırsam</span>
            <span className="text-fg-subtle">bir konu sana ~{formatMinutes(exam.minutesPerTopic)}</span>
          </label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={180}
            step={15}
            value={extra}
            onChange={(event) => setExtra(Number(event.target.value))}
            className="mt-1.5 w-full accent-primary"
          />
          <p className={cn('mt-1 text-xs', projection.makesIt ? 'text-success' : 'text-warning')}>
            Haftada {fmt(projection.pace)} konu →{' '}
            {Number.isFinite(projection.weeksNeeded) ? `${fmt(projection.weeksNeeded)} haftada biter` : 'bu hızla bitmez'}; sınava {fmt(projection.weeksLeft)} hafta var.{' '}
            {projection.makesIt ? 'Yetişir.' : 'Yetişmez.'}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-fg-subtle">Bir konunun sana kaç dakikaya mal olduğu henüz ölçülmedi; birkaç konu bitince simülatör açılır.</p>
      )}
    </div>
  );
}

export function TelemetryCardView({ card }: { card: TelemetryCard }) {
  return (
    <CardShell icon={Activity} title={card.title} subtitle={`${formatDayShort(card.from)} – ${formatDayShort(card.to)}`}>
      <div className="space-y-4">
        {card.days.length > 0 ? <CapacityChart days={card.days} /> : null}
        {card.capacityNote ? (
          <p className="flex items-start gap-1.5 text-xs text-fg-muted">
            <Gauge className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {card.capacityNote}
          </p>
        ) : null}
        {card.estimates.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-muted text-fg-muted">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Görev türü</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Tahmin</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Gerçek</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Sapma</th>
                </tr>
              </thead>
              <tbody>
                {card.estimates.map((row) => {
                  const drift = row.estimatedMinutes > 0 ? Math.round(((row.actualMinutes - row.estimatedMinutes) / row.estimatedMinutes) * 100) : 0;
                  return (
                    <tr key={row.taskType} className="border-t border-border">
                      <td className="px-2.5 py-1.5 text-fg">
                        {row.label} <span className="text-fg-subtle">({row.samples})</span>
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums">{formatMinutes(row.estimatedMinutes)}</td>
                      <td className="px-2.5 py-1.5 text-right font-medium tabular-nums">{formatMinutes(row.actualMinutes)}</td>
                      <td className={cn('px-2.5 py-1.5 text-right tabular-nums', Math.abs(drift) >= 25 ? (drift > 0 ? 'text-danger' : 'text-success') : 'text-fg-muted')}>
                        {drift > 0 ? '+' : ''}
                        {drift}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        {card.exams.length > 0 ? (
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">
              <CalendarClock className="size-3.5" aria-hidden /> Sınav hızı
            </p>
            {card.exams.map((exam) => (
              <PaceSimulator key={exam.examId} exam={exam} />
            ))}
          </div>
        ) : null}
        {card.lines.length > 0 ? (
          <ul className="space-y-0.5 text-xs text-fg-muted">
            {card.lines.map((line) => (
              <li key={line}>• {line}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </CardShell>
  );
}
