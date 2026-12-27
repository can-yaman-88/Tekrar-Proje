import { cn } from '@shared/lib/cn';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The id of the text that names it. */
  labelledBy?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
}

/** An on/off setting that takes effect at once. */
export function Switch({ checked, onChange, labelledBy, label, disabled = false, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 pointer-coarse:after:content-['']",
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
        checked ? 'bg-primary' : 'bg-border-strong',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn('inline-block size-5 rounded-full bg-surface shadow-soft transition-transform', checked ? 'translate-x-5.5' : 'translate-x-0.5')}
      />
    </button>
  );
}
