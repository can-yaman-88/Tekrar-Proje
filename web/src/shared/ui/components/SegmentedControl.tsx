import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { cn } from '../../lib/cn';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

export interface SegmentedControlProps<T extends string> {
  /** Names the group for screen readers. */
  label: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Shown, but no choice can be made (say why next to it). */
  disabled?: boolean;
  className?: string;
}

/** A row of mutually exclusive choices. Real radio buttons underneath: arrow keys move between them. */
export function SegmentedControl<T extends string>({ label, options, value, onChange, disabled = false, className }: SegmentedControlProps<T>) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn('inline-flex rounded-lg border border-border bg-surface-muted p-0.5', disabled && 'opacity-60', className)}
    >
      {options.map(({ value: optionValue, label: optionLabel, icon: Icon }) => {
        const checked = optionValue === value;
        return (
          <label
            key={optionValue}
            className={cn(
              'relative inline-flex h-8 pointer-coarse:h-11 items-center gap-2 rounded-md px-3 text-xs font-medium transition-colors',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
              disabled ? 'cursor-not-allowed' : 'cursor-pointer',
              checked ? 'bg-surface text-fg shadow-soft' : cn('text-fg-muted', !disabled && 'hover:text-fg'),
            )}
          >
            <input
              type="radio"
              name={name}
              value={optionValue}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(optionValue)}
              className="sr-only"
            />
            {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
            {optionLabel}
          </label>
        );
      })}
    </div>
  );
}
