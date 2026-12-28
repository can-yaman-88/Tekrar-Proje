import { APP_NAME } from '@domain/app-name';
import { cn } from '../../lib/cn';

/** The product mark: an "R" whose leg is the arc of a returning review; public/favicon.svg is the same drawing. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={cn('size-8 shrink-0', className)}>
      <rect width="64" height="64" rx="16" className="fill-primary" />
      <path
        fillRule="evenodd"
        d="M20.7 21.75h15.7a7.8 7.8 0 0 1 0 15.6h-9.7v9.4h-6zM26.7 27.15v4.8h9.7a2.4 2.4 0 0 0 0-4.8z"
        className="fill-on-primary"
      />
      <path
        d="M35.72 40.37a10.2 10.2 0 0 1 7.58 6.83"
        className="stroke-on-primary"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
        opacity=".55"
      />
    </svg>
  );
}

export function Logo({ className, collapsed = false }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <LogoMark />
      {collapsed ? <span className="sr-only">{APP_NAME}</span> : <span className="text-lg font-semibold tracking-tight text-fg">{APP_NAME}</span>}
    </span>
  );
}
