import { formatMinutes } from '@shared/lib/date';
import { cn } from '@shared/lib/cn';
import { useId, useState } from 'react';

export interface WeekBar {
  date: string;
  /** "Pzt" */
  label: string;
  /** "13 Ekim Pazartesi", for the tooltip and the table. */
  fullLabel: string;
  minutes: number;
  completed: number;
}

const CHART_HEIGHT = 144;

/** Clean round ticks: the top of the axis is the next 30 / 60 / 120 minutes above the tallest day. */
function axisMax(max: number): number {
  const step = max <= 120 ? 30 : max <= 360 ? 60 : 120;
  return Math.max(step, Math.ceil(max / step) * step);
}

/**
 * Seven columns, one per day: height is the day's minutes, the line under it
 * the tasks finished. One series, so one colour and no legend; only the
 * tallest day carries its number, the rest are in the tooltip and the table.
 */
export function WeekBarChart({ days, caption }: { days: readonly WeekBar[]; caption: string }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const tableId = useId();
  const max = axisMax(Math.max(0, ...days.map((day) => day.minutes)));
  const peak = days.reduce<WeekBar | null>((best, day) => (day.minutes > (best?.minutes ?? 0) ? day : best), null);
  const ticks = [0, max / 2, max];

  return (
    <figure className="space-y-3">
      {asTable ? (
        <table id={tableId} className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              <th scope="col" className="py-2 font-medium">
                Gün
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Süre
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Biten görev
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row" className="py-2 text-left font-normal text-fg">
                  {day.fullLabel}
                </th>
                <td className="py-2 text-right text-fg tabular-nums">{formatMinutes(day.minutes)}</td>
                <td className="py-2 text-right text-fg-muted tabular-nums">{day.completed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="flex gap-3">
          {/* Recessive axis: three clean ticks, hairline grid. */}
          <div className="relative w-10 shrink-0 text-right text-xs text-fg-muted tabular-nums" style={{ height: CHART_HEIGHT }} aria-hidden>
            {ticks.map((tick) => (
              <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: CHART_HEIGHT - (tick / max) * CHART_HEIGHT }}>
                {tick >= 60 && tick % 60 === 0 ? `${tick / 60} sa` : `${tick} dk`}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height: CHART_HEIGHT }}>
              {ticks.map((tick) => (
                <div
                  key={tick}
                  aria-hidden
                  className="absolute inset-x-0 h-px bg-border"
                  style={{ top: CHART_HEIGHT - (tick / max) * CHART_HEIGHT }}
                />
              ))}
              <ul className="absolute inset-0 grid grid-cols-7" role="list" aria-label={caption}>
                {days.map((day) => {
                  const height = day.minutes === 0 ? 0 : Math.max(3, (day.minutes / max) * CHART_HEIGHT);
                  const isPeak = peak?.date === day.date && day.minutes > 0;
                  const isHovered = hovered === day.date;
                  return (
                    <li key={day.date} className="relative flex justify-center">
                      {/* The whole column is the hit target, larger than the bar itself. */}
                      <button
                        type="button"
                        aria-label={`${day.fullLabel}: ${formatMinutes(day.minutes)}, ${day.completed} görev bitti`}
                        onMouseEnter={() => setHovered(day.date)}
                        onMouseLeave={() => setHovered(null)}
                        onFocus={() => setHovered(day.date)}
                        onBlur={() => setHovered(null)}
                        className="absolute inset-0 cursor-default rounded-md focus-visible:outline-2 focus-visible:outline-primary"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'pointer-events-none absolute bottom-0 w-full max-w-6 rounded-t-[4px] transition-colors',
                          isHovered ? 'bg-primary-hover' : 'bg-primary',
                        )}
                        style={{ height }}
                      />
                      {isPeak && !isHovered ? (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute text-xs font-medium whitespace-nowrap text-fg-muted tabular-nums"
                          style={{ bottom: height + 4 }}
                        >
                          {formatMinutes(day.minutes)}
                        </span>
                      ) : null}
                      {isHovered ? (
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute z-10 rounded-lg border border-border bg-surface px-3 py-2 text-xs whitespace-nowrap text-fg shadow-raised"
                          style={{ bottom: height + 6 }}
                        >
                          <span className="block font-medium">{day.fullLabel}</span>
                          <span className="block text-fg-muted tabular-nums">
                            {formatMinutes(day.minutes)} · {day.completed} görev
                          </span>
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="mt-2 grid grid-cols-7 text-center" aria-hidden>
              {days.map((day) => (
                <div key={day.date} className="space-y-0.5">
                  <p className="text-xs text-fg">{day.label}</p>
                  <p className={cn('text-xs tabular-nums', day.completed > 0 ? 'text-fg-muted' : 'text-fg-muted')}>
                    {day.completed} görev
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span>{caption}</span>
        <button
          type="button"
          aria-controls={asTable ? tableId : undefined}
          aria-pressed={asTable}
          onClick={() => setAsTable((value) => !value)}
          className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          {asTable ? 'Grafik olarak göster' : 'Tablo olarak göster'}
        </button>
      </figcaption>
    </figure>
  );
}
