import { cn } from '@shared/lib/cn';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

const ACCENTS = {
  primary: 'bg-primary-muted text-primary',
  success: 'bg-success-muted text-success',
  warning: 'bg-warning-muted text-warning',
  danger: 'bg-danger-muted text-danger',
  neutral: 'bg-surface-muted text-fg-muted',
} as const;

/** The frame every in-chat card shares: an icon, a title, what it shows, and its buttons. */
export function CardShell({
  icon: Icon,
  accent = 'primary',
  title,
  subtitle,
  badge,
  children,
  footer,
  className,
}: {
  icon: LucideIcon;
  accent?: keyof typeof ACCENTS;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('overflow-hidden rounded-xl border border-border bg-surface shadow-soft', className)}>
      <header className="flex items-start gap-3 px-4 pt-3.5 pb-2.5">
        <span className={cn('mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg', ACCENTS[accent])}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-fg">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-fg-muted">{subtitle}</p> : null}
        </div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </header>
      {children ? <div className="px-4 pb-3.5">{children}</div> : null}
      {footer ? (
        <footer className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-muted/40 px-4 py-2.5">{footer}</footer>
      ) : null}
    </section>
  );
}
