import { useId, type ComponentProps } from 'react';
import { cn } from '../../lib/cn';

export interface TextAreaProps extends Omit<ComponentProps<'textarea'>, 'id'> {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
}

export function TextArea({ label, hideLabel = false, hint, error, className, rows = 3, ...rest }: TextAreaProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <label htmlFor={id} className={cn('text-xs font-medium text-fg', hideLabel && 'sr-only')}>
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
        className={cn(
          'w-full resize-y rounded-lg border bg-surface px-3 py-2 text-sm text-fg shadow-soft transition-colors',
          'placeholder:text-fg-muted focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none',
          error ? 'border-danger' : 'border-border hover:border-border-strong',
        )}
        {...rest}
      />
      {error ? (
        <p id={errorId} className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
