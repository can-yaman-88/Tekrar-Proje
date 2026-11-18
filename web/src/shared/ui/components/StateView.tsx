import { CircleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Button } from './Button';
import { Spinner } from './Spinner';

interface StateAction {
  label: string;
  onClick: () => void;
}

interface StateViewProps {
  icon: LucideIcon;
  tone: 'neutral' | 'danger';
  title: string;
  message?: ReactNode;
  action?: StateAction;
  secondaryAction?: StateAction;
  className?: string;
}

function StateView({ icon: Icon, tone, title, message, action, secondaryAction, className }: StateViewProps) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}
    >
      <span
        className={cn(
          'inline-flex size-11 items-center justify-center rounded-full',
          tone === 'danger' ? 'bg-danger-muted text-danger' : 'bg-surface-muted text-fg-muted',
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="max-w-md space-y-1">
        <h2 className="text-base font-semibold text-fg">{title}</h2>
        {message ? <p className="text-sm text-fg-muted">{message}</p> : null}
      </div>
      {action || secondaryAction ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {action ? <Button onClick={action.onClick}>{action.label}</Button> : null}
          {secondaryAction ? (
            <Button variant="secondary" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type ErrorStateProps = Omit<StateViewProps, 'icon' | 'tone'> & { icon?: LucideIcon };

export function ErrorState({ icon = CircleAlert, ...rest }: ErrorStateProps) {
  return <StateView icon={icon} tone="danger" {...rest} />;
}

export type EmptyStateProps = Omit<StateViewProps, 'tone'>;

export function EmptyState(props: EmptyStateProps) {
  return <StateView tone="neutral" {...props} />;
}

/** The whole window, while there is nothing to show yet (the session is being read). */
export function FullPageLoader({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background text-fg-muted">
      <Spinner className="size-6 text-primary" />
      <p className="text-sm" role="status">
        {label}
      </p>
    </div>
  );
}
