import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../../lib/cn';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  icon: LucideIcon;
  /** Read by screen readers and shown as the hover hint: an icon alone says nothing. */
  label: string;
  size?: 'sm' | 'md';
  active?: boolean;
}

export function IconButton({
  icon: Icon,
  label,
  size = 'md',
  active = false,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors',
        'hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50',
        size === 'sm' ? 'size-8' : 'size-10',
        'pointer-coarse:size-11',
        active && 'bg-surface-hover text-fg',
        className,
      )}
      {...rest}
    >
      <Icon className={size === 'sm' ? 'size-4' : 'size-[18px]'} aria-hidden />
    </button>
  );
}
