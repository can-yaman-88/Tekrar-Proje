import { cn } from '@shared/lib/cn';
import type { DayLoad } from '../model/weekBoard';

/** Finished work (green), then open work, against the day's budget; past the budget it turns amber and the budget gets a tick. */
export function DayLoadBar({ load, className }: { load: DayLoad; className?: string }) {
  const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;
  return (
    <div aria-hidden className={cn('relative h-1.5 overflow-hidden rounded-full bg-border', className)}>
      <div className="absolute inset-y-0 left-0 bg-success" style={{ width: percent(load.doneShare) }} />
      <div
        className={cn('absolute inset-y-0', load.tone === 'warning' ? 'bg-warning' : 'bg-primary/50')}
        style={{ left: percent(load.doneShare), width: percent(load.openShare) }}
      />
      {load.budgetAt !== null ? <div className="absolute inset-y-0 w-0.5 bg-fg/70" style={{ left: percent(load.budgetAt) }} /> : null}
    </div>
  );
}
