import { cn } from '../../lib/cn';

const TONES = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' } as const;

export interface ProgressBarProps {
  /** 0…1; anything outside is clamped. */
  value: number;
  tone?: keyof typeof TONES;
  /** What the bar measures, for screen readers. */
  label: string;
  className?: string;
}

export function ProgressBar({ value, tone = 'primary', label, className }: ProgressBarProps) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-muted', className)}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-300', TONES[tone])} style={{ width: `${percent}%` }} />
    </div>
  );
}
