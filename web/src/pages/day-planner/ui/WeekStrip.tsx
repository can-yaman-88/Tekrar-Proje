import { cn } from '@shared/lib/cn';
import { addDays, formatDayShort, formatMinutes } from '@shared/lib/date';
import { IconButton } from '@shared/ui';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import type { DayPlannerModel } from '../model/useDayPlanner';

/** The week around the day: seven buttons, each with its count and how much of it is done. */
export function WeekStrip({ vm }: { vm: DayPlannerModel }) {
  return (
    <div className="flex items-stretch gap-1.5">
      <IconButton icon={ChevronLeft} label="Önceki hafta" onClick={() => vm.goTo(addDays(vm.weekStart, -7))} className="self-center" />
      <ol className="grid min-w-0 flex-1 grid-cols-7 gap-1.5">
        {vm.strip.map((item) => {
          const share = item.load.plannedMinutes > 0 ? item.load.doneMinutes / item.load.plannedMinutes : 0;
          return (
            <li key={item.date} className="min-w-0">
              <button
                type="button"
                onClick={() => vm.goTo(item.date)}
                aria-current={item.isSelected ? 'date' : undefined}
                className={cn(
                  'flex w-full min-w-0 flex-col items-center gap-0.5 rounded-xl border px-1 py-2 transition-colors',
                  item.isSelected ? 'border-primary bg-primary-muted text-primary neon-ring' : 'border-border hover:border-border-strong hover:bg-surface-hover',
                )}
              >
                <span className={cn('font-mono text-[11px] tracking-wide uppercase', item.isToday ? 'text-primary' : 'text-fg-subtle')}>
                  {formatDayShort(item.date).split(' ')[0]}
                </span>
                <span className="font-mono text-base font-semibold tabular-nums">{Number(item.date.slice(8, 10))}</span>
                <span className="flex h-4 items-center gap-1 font-mono text-[11px] text-fg-muted tabular-nums">
                  {item.closed ? <Lock className="size-3" aria-label="kapandı" /> : null}
                  {item.load.count > 0 ? `${item.load.done}/${item.load.count}` : '·'}
                </span>
                <span className="hidden h-3 font-mono text-[10px] text-fg-subtle tabular-nums sm:block">
                  {item.load.plannedMinutes > 0 ? formatMinutes(item.load.plannedMinutes) : ''}
                </span>
                <span className="mt-0.5 h-1 w-3/4 overflow-hidden rounded-full bg-border" aria-hidden>
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round(share * 100)}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <IconButton icon={ChevronRight} label="Sonraki hafta" onClick={() => vm.goTo(addDays(vm.weekStart, 7))} className="self-center" />
    </div>
  );
}
