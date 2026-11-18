import { cn } from '@shared/lib/cn';
import { formatDayShort, formatMinutes, formatShortDate } from '@shared/lib/date';
import { Button, Skeleton } from '@shared/ui';
import { BarChart3, ChevronLeft, ChevronRight, GraduationCap } from 'lucide-react';
import type { WeekDayLoad } from '@features/mas-week-load';
import type { MasWeeklyModel } from '../../model/useMasWeekly';

/** Haftanın özeti: the week in one sentence, then its seven days side by side. */
export function WeekOverview({ vm }: { vm: MasWeeklyModel }) {
  // One scale for the whole week, so a long day looks long next to a short one.
  const scale = Math.max(1, ...vm.days.map((day) => Math.max(day.pulse.capacityMinutes, day.pulse.academicMinutes + day.pulse.deepMinutes)));
  return (
    <section aria-labelledby="mas-week-title" className="neon-panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <BarChart3 className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-week-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Haftanın özeti
        </h2>
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={vm.previous} aria-label="Önceki hafta">
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <span className="min-w-[9.5rem] text-center font-mono text-[13px] text-fg tabular-nums">
            {formatShortDate(vm.weekStart)} – {formatShortDate(vm.weekEnd)}
          </span>
          <Button size="sm" variant="ghost" onClick={vm.next} aria-label="Sonraki hafta">
            <ChevronRight className="size-4" aria-hidden />
          </Button>
          {vm.isThisWeek ? null : (
            <Button size="sm" variant="secondary" onClick={vm.thisWeek}>
              Bu hafta
            </Button>
          )}
        </div>
      </div>

      {vm.isLoading ? <Skeleton className="h-5 w-3/4" /> : <p className="text-[15px] text-fg">{vm.summary.sentence}</p>}

      {vm.loadsReady ? (
        <ol className="grid grid-cols-7 gap-1.5 sm:gap-2.5" aria-label="Haftanın günleri: akademik yük, MAS derin iş, kalan boşluk">
          {vm.days.map((day) => (
            <DayColumn key={day.date} day={day} scale={scale} isToday={day.date === vm.today} />
          ))}
        </ol>
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
        <Swatch className="bg-[var(--neon-cyan)]" label="Akademik yük" />
        <Swatch className="bg-primary" label="MAS derin iş" />
        <Swatch className="border border-primary/50" label="Kalan boşluk" />
      </div>
    </section>
  );
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('size-2.5 rounded-sm', className)} aria-hidden />
      {label}
    </span>
  );
}

/** "45dk", "2,5sa" — a day's free time in a phone-wide column. */
function compactMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)}dk`;
  return `${(Math.round((minutes / 60) * 10) / 10).toString().replace('.', ',')}sa`;
}

function DayColumn({ day, scale, isToday }: { day: WeekDayLoad; scale: number; isToday: boolean }) {
  const { pulse } = day;
  const height = (minutes: number) => `${Math.min(100, (minutes / scale) * 100)}%`;
  const [weekday, ...rest] = formatDayShort(day.date).split(' ');
  const label =
    `${formatDayShort(day.date)}: akademik ${formatMinutes(pulse.academicMinutes)}, MAS derin iş ${formatMinutes(pulse.deepMinutes)}, ` +
    (pulse.overMinutes > 0 ? `${formatMinutes(pulse.overMinutes)} aşım` : `${formatMinutes(pulse.freeMinutes)} boş`) +
    (day.exams.length > 0 ? `; sınav: ${day.exams.join(', ')}` : '');
  return (
    <li className={cn('flex min-w-0 flex-col items-stretch gap-1.5 rounded-xl border p-1.5 sm:p-2', isToday ? 'border-primary/70 neon-ring' : 'border-border')} aria-label={label}>
      <div className="flex items-baseline justify-between gap-1">
        <span className={cn('font-mono text-[11px] uppercase sm:text-xs', isToday ? 'text-primary' : 'text-fg-muted')}>{weekday}</span>
        <span className="hidden font-mono text-[11px] text-fg-subtle sm:inline">{rest.join(' ')}</span>
      </div>
      <div className="relative flex h-28 flex-col justify-end overflow-hidden rounded-md bg-background" aria-hidden>
        {/* The free room sits on top of what the day holds, up to its budget. */}
        <span
          className="w-full bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--neon)_14%,transparent)_0_5px,transparent_5px_10px)]"
          style={{ height: height(pulse.freeMinutes) }}
        />
        <span className="w-full bg-primary neon:shadow-[0_0_10px_var(--neon)]" style={{ height: height(pulse.deepMinutes) }} />
        <span className="w-full bg-[var(--neon-cyan)]" style={{ height: height(pulse.academicMinutes) }} />
        {pulse.overMinutes > 0 ? <span className="absolute inset-x-0 top-0 h-1 bg-danger" /> : null}
        {day.exams.length > 0 ? (
          <span className="absolute top-1 left-1/2 -translate-x-1/2 rounded-full bg-warning-muted p-0.5 text-warning">
            <GraduationCap className="size-3" />
          </span>
        ) : null}
      </div>
      <p className={cn('truncate text-center font-mono text-[11px] tabular-nums', pulse.overMinutes > 0 ? 'text-danger' : 'text-fg-muted')}>
        {pulse.overMinutes > 0 ? '−' : ''}
        <span className="sm:hidden">{compactMinutes(pulse.overMinutes > 0 ? pulse.overMinutes : pulse.freeMinutes)}</span>
        <span className="hidden sm:inline">{formatMinutes(pulse.overMinutes > 0 ? pulse.overMinutes : pulse.freeMinutes)}</span>
      </p>
      <dl className="hidden space-y-0.5 text-[11px] text-fg-subtle lg:block">
        <div className="flex justify-between gap-1">
          <dt>ak.</dt>
          <dd className="font-mono text-fg-muted tabular-nums">{formatMinutes(pulse.academicMinutes)}</dd>
        </div>
        <div className="flex justify-between gap-1">
          <dt>MAS</dt>
          <dd className="font-mono text-fg-muted tabular-nums">{formatMinutes(pulse.deepMinutes)}</dd>
        </div>
      </dl>
    </li>
  );
}
