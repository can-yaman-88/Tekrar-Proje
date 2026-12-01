import { clockOf, timeRangeLabel } from '@domain/mas-day';
import { projectInk, type MasTask } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { useEffect, useState } from 'react';
import type { DayPlannerModel } from '../model/useDayPlanner';

const HOUR_PX = 56;

/** Minutes past midnight now, read again every minute. */
function useNowMinutes(enabled: boolean): number {
  const read = () => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  };
  const [minutes, setMinutes] = useState(read);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setMinutes(read()), 60_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return minutes;
}

/** The day's timed tasks as blocks on the clock; an empty hour opens a new task at that time. */
export function DayTimeline({ vm, onEdit, onNewAt }: { vm: DayPlannerModel; onEdit: (task: MasTask) => void; onNewAt: (time: string) => void }) {
  const { from, to } = vm.view.hours;
  const hours = Array.from({ length: to - from }, (_, index) => from + index);
  const now = useNowMinutes(vm.isToday);
  const byId = new Map(vm.view.timed.map((task) => [task.id, task]));
  const top = (minutes: number) => ((minutes - from * 60) / 60) * HOUR_PX;
  return (
    <div className="relative" style={{ height: hours.length * HOUR_PX }}>
      {hours.map((hour) => (
        <button
          key={hour}
          type="button"
          onClick={() => onNewAt(clockOf(hour * 60))}
          aria-label={`${clockOf(hour * 60)} için yeni görev`}
          className="group absolute inset-x-0 flex border-t border-border/70 text-left hover:bg-surface-hover/40"
          style={{ top: top(hour * 60), height: HOUR_PX }}
        >
          <span className="w-12 shrink-0 pt-0.5 pl-1 font-mono text-[11px] text-fg-subtle tabular-nums">{clockOf(hour * 60)}</span>
          <span className="hidden pt-1 text-[11px] text-fg-subtle group-hover:inline">+ görev</span>
        </button>
      ))}
      <div className="pointer-events-none absolute inset-y-0 right-1 left-12">
        {vm.view.blocks.map((block) => {
          const task = byId.get(block.id);
          if (!task?.startTime) return null;
          const project = task.projectId ? vm.projectById.get(task.projectId) : undefined;
          const done = task.status === 'done';
          return (
            <button
              key={block.id}
              type="button"
              onClick={() => onEdit(task)}
              className={cn(
                'pointer-events-auto absolute overflow-hidden rounded-lg border px-2 py-1 text-left text-xs shadow-soft transition-colors',
                done ? 'border-border bg-surface text-fg-muted opacity-70' : 'border-primary/50 bg-primary-muted text-fg hover:border-primary',
              )}
              style={{
                top: top(block.start) + 1,
                height: Math.max(22, ((block.end - block.start) / 60) * HOUR_PX - 2),
                left: `${(block.column / block.columns) * 100}%`,
                width: `calc(${100 / block.columns}% - 4px)`,
                borderLeftWidth: 3,
                borderLeftColor: project ? projectInk(project.color) : undefined,
              }}
            >
              <span className={cn('block truncate font-medium', done && 'line-through')}>
                {task.priority > 0 ? `${'!'.repeat(task.priority)} ` : ''}
                {task.title}
              </span>
              <span className="block truncate font-mono text-[10px] text-fg-muted tabular-nums">{timeRangeLabel(task.startTime, task.estimatedMinutes)}</span>
            </button>
          );
        })}
        {vm.isToday && now >= from * 60 && now <= to * 60 ? (
          <div className="absolute inset-x-0 border-t-2 border-danger" style={{ top: top(now) }} aria-label={`şimdi ${clockOf(now)}`}>
            <span className="absolute -top-1.5 -left-1.5 size-3 rounded-full bg-danger" aria-hidden />
          </div>
        ) : null}
      </div>
    </div>
  );
}
