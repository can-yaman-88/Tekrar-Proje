import { cn } from '../../lib/cn';

/** The account's initial in a circle: enough to recognise whose session this is. */
export function Avatar({ email, className }: { email: string | null; className?: string }) {
  const initial = (email?.trim()[0] ?? '?').toLocaleUpperCase('tr-TR');
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-muted text-[13px] font-semibold text-primary',
        className,
      )}
    >
      {initial}
    </span>
  );
}
