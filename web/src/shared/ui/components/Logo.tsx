import { cn } from '../../lib/cn';

/** The product mark: a "T" with the arc of a returning review. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={cn('size-8 shrink-0', className)}>
      <rect width="64" height="64" rx="16" className="fill-primary" />
      <path d="M20 21h24v6h-9v19h-6V27h-9z" className="fill-on-primary" />
      <path
        d="M44 40a8 8 0 0 1-8 8"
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
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      {collapsed ? <span className="sr-only">Tekrar</span> : <span className="text-[17px] font-semibold tracking-tight text-fg">Tekrar</span>}
    </span>
  );
}
