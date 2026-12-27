import { Check } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Spinner } from './Spinner';

export interface CheckButtonProps {
  checked: boolean;
  onToggle: () => void;
  /** Says what ticking does: `"Gauss seti" görevini tamamla`. */
  label: string;
  disabled?: boolean;
  busy?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/** The tick of a task or a step: a real checkbox to assistive technology. */
export function CheckButton({ checked, onToggle, label, disabled, busy, size = 'md', className }: CheckButtonProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={(event) => {
        // Cards are clickable too; the tick must not also open the task.
        event.stopPropagation();
        onToggle();
      }}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-full border-2 transition-colors',
        // The circle stays small; a finger gets 44 px around it.
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-3 pointer-coarse:after:content-['']",
        'disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm' ? 'size-5' : 'size-6',
        checked
          ? 'border-success bg-success text-on-primary'
          : 'border-border-strong bg-surface text-transparent hover:border-success hover:text-success/60',
        className,
      )}
    >
      {busy ? (
        <Spinner className={cn(size === 'sm' ? 'size-3' : 'size-3.5', checked ? 'text-on-primary' : 'text-fg-muted')} />
      ) : (
        <Check className={size === 'sm' ? 'size-3' : 'size-3.5'} strokeWidth={3} aria-hidden />
      )}
    </button>
  );
}
