import { cn } from '../../lib/cn';

/** A grey block where content is about to be; same size as what it stands for. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-skeleton', className)} />;
}
