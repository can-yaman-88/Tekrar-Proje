import { useId, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface CheckFieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** A tick with its words beside it; the whole line can be pressed. */
export function CheckField({ checked, onChange, label, description, disabled = false, className }: CheckFieldProps) {
  const hintId = useId();
  return (
    <label className={cn('flex min-h-11 items-start gap-3 py-2', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer', className)}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? hintId : undefined}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-primary"
      />
      <span className="min-w-0">
        <span className="block text-[15px] text-fg">{label}</span>
        {description ? (
          <span id={hintId} className="block text-[13px] text-fg-muted">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}
