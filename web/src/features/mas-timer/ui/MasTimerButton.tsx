import type { MasTask } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { Play, Square } from 'lucide-react';
import { useElapsed, useMasTimer } from '../model/useMasTimer';

/** ▶ on a MAS task's row; while the clock runs for it, the time and ⏹. */
export function MasTimerButton({ task, className }: { task: MasTask; className?: string }) {
  const timer = useMasTimer();
  const mine = timer.isRunningFor(task.id);
  const elapsed = useElapsed(mine ? (timer.session?.startedAt ?? null) : null);
  if (mine) {
    return (
      <button
        type="button"
        onClick={timer.stop}
        disabled={timer.busy}
        aria-label={`${task.title}: sayacı durdur (${elapsed.label})`}
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-primary bg-primary-muted px-2 font-mono text-xs text-primary tabular-nums neon-ring',
          className,
        )}
      >
        <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
        {elapsed.label}
        <Square className="size-3" aria-hidden />
      </button>
    );
  }
  if (task.status !== 'todo') return null;
  return (
    <button
      type="button"
      onClick={() => void timer.startFor(task)}
      disabled={timer.busy}
      aria-label={`${task.title}: sayacı başlat`}
      title="Sayacı başlat"
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle opacity-70 transition-opacity group-hover:opacity-100 hover:bg-surface-hover hover:text-primary focus-visible:opacity-100',
        className,
      )}
    >
      <Play className="size-3.5" aria-hidden />
    </button>
  );
}
