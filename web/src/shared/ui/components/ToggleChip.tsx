import type { ComponentProps } from 'react';
import { cn } from '../../lib/cn';

export interface ToggleChipProps extends Omit<ComponentProps<'button'>, 'type'> {
  selected: boolean;
  /** A number after the label ("Feynman 3"). */
  count?: number | null;
}

/** A filter that is on or off; a row of them reads as a filter bar. */
export function ToggleChip({ selected, count, className, children, ...rest }: ToggleChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors',
        selected
          ? 'border-primary bg-primary text-on-primary'
          : 'border-border bg-surface text-fg-muted hover:border-border-strong hover:text-fg',
        className,
      )}
      {...rest}
    >
      {children}
      {count === null || count === undefined ? null : (
        <span
          className={cn(
            'min-w-5 rounded-full px-1.5 text-center text-[11px] tabular-nums',
            selected ? 'bg-on-primary/20' : 'bg-surface-muted',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
