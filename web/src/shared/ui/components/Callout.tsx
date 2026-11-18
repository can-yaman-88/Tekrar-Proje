import { CircleAlert, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

const TONES = {
  info: { box: 'border-primary/25 bg-primary-muted/60', icon: 'text-primary', Icon: Info },
  warning: { box: 'border-warning/30 bg-warning-muted', icon: 'text-warning', Icon: TriangleAlert },
  danger: { box: 'border-danger/30 bg-danger-muted', icon: 'text-danger', Icon: CircleAlert },
} as const satisfies Record<string, { box: string; icon: string; Icon: LucideIcon }>;

export interface CalloutProps {
  tone?: keyof typeof TONES;
  title?: string;
  children?: ReactNode;
  /** Buttons on the right (or below, when narrow). */
  actions?: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
}

/** A strip of text that matters more than the page around it. */
export function Callout({ tone = 'info', title, children, actions, className, role }: CalloutProps) {
  const { box, icon, Icon } = TONES[tone];
  return (
    <div role={role} className={cn('flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-start', box, className)}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon className={cn('mt-0.5 size-[18px] shrink-0', icon)} aria-hidden />
        <div className="min-w-0 flex-1 space-y-0.5 text-sm text-fg">
          {title ? <p className="font-semibold">{title}</p> : null}
          {children}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2 sm:ml-2">{actions}</div> : null}
    </div>
  );
}
