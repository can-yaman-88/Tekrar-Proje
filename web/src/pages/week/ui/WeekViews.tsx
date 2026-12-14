import type { IsoDate } from '@contracts/enums.contract';
import { cn } from '@shared/lib/cn';
import { APP_LOCALE } from '@shared/lib/date';
import { Badge, Skeleton } from '@shared/ui';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WeekDayView } from '../model/useWeekPage';
import { DayBudgetMenu } from './DayBudgetMenu';
import { DayLoadBar } from './DayLoadBar';
import { BoardTaskRow, ListTaskRow } from './WeekTaskRow';

export interface WeekViewProps {
  days: WeekDayView[];
  weekStart: IsoDate;
  isLoading: boolean;
  onToggle: (taskId: string) => void;
  pendingId: string | null;
  /** Saves a day's own budget (H6); null goes back to the weekday's usual number. */
  onSetBudget?: (date: IsoDate, minutes: number | null) => void;
  budgetPending?: boolean;
  className?: string;
}

/** Today and the days after it take a budget of their own; past days are settled. */
function BudgetControl({ day, onSetBudget, budgetPending }: { day: WeekDayView } & Pick<WeekViewProps, 'onSetBudget' | 'budgetPending'>) {
  if (!onSetBudget || day.isPast) return null;
  return <DayBudgetMenu date={day.date} dayLabel={dayLong(day.date)} ownBudget={day.ownBudget} disabled={budgetPending} onSetBudget={onSetBudget} />;
}

/** "(güne özel)" next to a day's load when its budget is its own. */
function OwnBudgetTag({ day }: { day: WeekDayView }) {
  if (day.ownBudget === null) return null;
  return (
    <span className="shrink-0 text-[11px] text-primary" title="Bu güne özel bütçe">
      güne özel
    </span>
  );
}

const noon = (date: IsoDate) => new Date(`${date}T12:00:00`);
/** "Per", "29". */
const dayParts = (date: IsoDate) => ({
  weekday: noon(date).toLocaleDateString(APP_LOCALE, { weekday: 'short' }),
  number: noon(date).getDate(),
});
/** "29 Ekim Perşembe". */
const dayLong = (date: IsoDate) => noon(date).toLocaleDateString(APP_LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });

function LoadLabel({ day, className }: { day: WeekDayView; className?: string }) {
  if (!day.load.label) return null;
  return (
    <span
      className={cn('truncate tabular-nums', day.load.tone === 'warning' ? 'text-warning' : 'text-fg-muted', className)}
      title={day.load.label}
    >
      {day.load.label}
    </span>
  );
}

/**
 * Pano: the seven days side by side, all in sight on a wide screen. When the
 * window is narrower the row scrolls sideways, starting at today.
 */
export function WeekBoardView({ days, weekStart, isLoading, onToggle, pendingId, onSetBudget, budgetPending, className }: WeekViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scroller.current;
    if (!element || isLoading || element.scrollWidth <= element.clientWidth) return;
    const today = element.querySelector<HTMLElement>('[data-today]');
    element.scrollLeft = today ? Math.max(0, today.offsetLeft - 8) : 0;
  }, [isLoading, weekStart]);

  return (
    <div ref={scroller} className={cn('relative overflow-x-auto pb-2', className)}>
      <div className="grid min-w-[56rem] grid-cols-7 gap-2">
        {days.map((day) => {
          const { weekday, number } = dayParts(day.date);
          return (
            <section
              key={day.date}
              data-today={day.isToday || undefined}
              aria-label={dayLong(day.date)}
              className={cn(
                'flex min-w-0 flex-col rounded-xl border p-1.5',
                day.isToday ? 'border-primary/50 bg-primary-muted/25' : 'border-border bg-surface-muted/40',
              )}
            >
              <header className="space-y-1.5 px-1.5 pt-1 pb-2">
                <div className="flex items-baseline gap-1.5">
                  <span className={cn('text-[11px] font-semibold tracking-wide uppercase', day.isToday ? 'text-primary' : 'text-fg-muted')}>
                    {weekday}
                  </span>
                  <span className={cn('text-lg leading-none font-semibold tabular-nums', day.isToday ? 'text-primary' : 'text-fg')}>{number}</span>
                  <span className="ml-auto flex items-center gap-1">
                    {day.items.length > 0 ? (
                      <span className="text-[11px] text-fg-muted tabular-nums" title={`${day.doneCount}/${day.items.length} tamam`}>
                        {day.doneCount}/{day.items.length}
                      </span>
                    ) : null}
                    <BudgetControl day={day} onSetBudget={onSetBudget} budgetPending={budgetPending} />
                  </span>
                </div>
                <DayLoadBar load={day.load} />
                <p className="flex h-4 gap-1.5 text-[11px] tabular-nums" title={day.load.label ?? undefined}>
                  {day.load.planned ? <span className="min-w-0 truncate text-fg-muted">{day.load.planned}</span> : null}
                  {day.load.note ? (
                    <span className={cn('truncate', day.load.planned && 'ml-auto shrink-0', day.load.tone === 'warning' ? 'text-warning' : 'text-fg-subtle')}>
                      {day.load.note}
                    </span>
                  ) : null}
                </p>
                {day.ownBudget !== null ? (
                  <p className="text-[11px] text-primary">güne özel bütçe</p>
                ) : null}
              </header>
              {isLoading ? (
                <div className="space-y-1.5">
                  <Skeleton className="h-14 w-full rounded-lg" />
                  <Skeleton className="h-14 w-full rounded-lg" />
                </div>
              ) : day.items.length === 0 ? (
                <p className="px-1.5 pb-1 text-xs text-fg-subtle">Boş</p>
              ) : (
                <ul className="space-y-1.5">
                  {day.items.map((item) => (
                    <li key={item.card.id}>
                      <BoardTaskRow item={item} onToggle={onToggle} pendingId={pendingId} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Liste: the days one under another, each task on a line of its own. A past
 * day whose work is all done folds to its heading.
 */
export function WeekListView({ days, isLoading, onToggle, pendingId, onSetBudget, budgetPending, className }: WeekViewProps) {
  return (
    <div className={cn('space-y-5', className)}>
      {days.map((day) => (
        <ListDay
          key={day.date}
          day={day}
          isLoading={isLoading}
          onToggle={onToggle}
          pendingId={pendingId}
          onSetBudget={onSetBudget}
          budgetPending={budgetPending}
        />
      ))}
    </div>
  );
}

function ListDay({
  day,
  isLoading,
  onToggle,
  pendingId,
  onSetBudget,
  budgetPending,
}: { day: WeekDayView } & Pick<WeekViewProps, 'isLoading' | 'onToggle' | 'pendingId' | 'onSetBudget' | 'budgetPending'>) {
  const settled = day.isPast && day.items.length > 0 && day.doneCount === day.items.length;
  const [unfolded, setUnfolded] = useState(false);
  const open = !settled || unfolded;
  const empty = !isLoading && day.items.length === 0;
  const headingId = `week-day-${day.date}`;

  return (
    <section aria-labelledby={headingId}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-2">
        <h2 id={headingId} className={cn('text-sm font-semibold first-letter:uppercase', day.isToday ? 'text-primary' : 'text-fg')}>
          {dayLong(day.date)}
        </h2>
        {day.isToday ? <Badge tone="primary">bugün</Badge> : null}
        {empty ? <span className="text-xs text-fg-subtle">boş</span> : null}
        {settled ? (
          <button
            type="button"
            onClick={() => setUnfolded((value) => !value)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-success hover:bg-surface-hover"
          >
            <Check className="size-3.5" aria-hidden />
            {day.items.length} görev tamam
            <ChevronDown className={cn('size-3.5 text-fg-muted transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        ) : !empty && !isLoading ? (
          <span className="text-xs text-fg-muted tabular-nums">
            {day.doneCount}/{day.items.length} tamam
          </span>
        ) : null}
        <div className="ml-auto flex min-w-0 items-center gap-2.5 text-xs">
          <OwnBudgetTag day={day} />
          <LoadLabel day={day} />
          {empty && !day.load.label ? null : <DayLoadBar load={day.load} className="w-16 shrink-0 sm:w-28" />}
          <BudgetControl day={day} onSetBudget={onSetBudget} budgetPending={budgetPending} />
        </div>
      </header>
      {isLoading ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : empty || !open ? null : (
        <ul
          className={cn(
            'divide-y divide-border overflow-hidden rounded-xl border bg-surface shadow-soft',
            day.isToday ? 'border-primary/50' : 'border-border',
          )}
        >
          {day.items.map((item) => (
            <li key={item.card.id}>
              <ListTaskRow item={item} onToggle={onToggle} pendingId={pendingId} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
