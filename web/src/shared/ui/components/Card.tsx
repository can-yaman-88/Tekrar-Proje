import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Card({ className, ...rest }: ComponentProps<'section'>) {
  return <section className={cn('rounded-xl border border-border bg-surface shadow-soft', className)} {...rest} />;
}

export interface CardHeaderProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Buttons or a badge on the header's right. */
  actions?: ReactNode;
  className?: string;
}

export function CardHeader({ title, description, icon: Icon, actions, className }: CardHeaderProps) {
  return (
    <header className={cn('flex items-start gap-3 px-5 pt-5 pb-3', className)}>
      {Icon ? (
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] text-fg-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function CardBody({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('px-5 pb-5', className)} {...rest} />;
}

/** A label–value row inside a card; rows are separated by hairlines. */
export function CardRow({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-1 border-t border-border px-5 py-3 first:border-t-0 sm:flex-row sm:items-center sm:gap-6',
        className,
      )}
    >
      <dt className="w-44 shrink-0 text-[13px] text-fg-muted">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm text-fg">{children}</dd>
    </div>
  );
}
