import { cn } from '@shared/lib/cn';
import type { NavSection } from '../model/useSections';

/** What waits in a section: the number beside its name, or a dot on its icon where there is no room. */
export function WaitingMark({ waiting, floating }: { waiting: NavSection['waiting']; floating: boolean }) {
  if (!waiting) return null;
  const said = `${waiting.count} ${waiting.label}`;
  if (floating) {
    return (
      <>
        <span
          aria-hidden
          className={cn('absolute top-2 left-1/2 ml-2 size-2 rounded-full', waiting.urgent ? 'bg-warning' : 'bg-primary')}
        />
        <span className="sr-only">, {said}</span>
      </>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums',
        waiting.urgent ? 'bg-warning-muted text-warning' : 'bg-surface-muted text-fg',
      )}
    >
      <span aria-hidden>{waiting.count}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}
