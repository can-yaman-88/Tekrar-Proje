import { cn } from '../../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-soft';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  secondary: 'border border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-hover',
  ghost: 'text-fg-muted hover:bg-surface-hover hover:text-fg',
  danger: 'bg-danger text-on-primary hover:bg-danger-hover',
  'danger-soft': 'text-danger hover:bg-danger-muted',
};

/** On a touch screen every size is at least 44 px tall. */
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-2 rounded-lg px-3 text-xs pointer-coarse:h-11',
  md: 'h-10 gap-2 rounded-lg px-4 text-sm pointer-coarse:h-11',
  lg: 'h-12 gap-2 rounded-lg px-6 text-sm',
};

/** The button's look, for a link that should read as one (a router Link to another page). */
export function buttonStyles({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
}: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean } = {}): string {
  return cn(
    'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors select-none',
    VARIANTS[variant],
    SIZES[size],
    fullWidth && 'w-full',
  );
}

