import { Skeleton } from '@shared/ui';

export function TaskCardSkeleton() {
  return (
    <div className="flex gap-3 rounded-xl border border-border bg-surface p-3.5 pl-4 shadow-soft" aria-hidden>
      <Skeleton className="size-6 rounded-full" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-4 w-3/4" />
        <div className="flex gap-1.5">
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-5 w-12" />
        </div>
      </div>
    </div>
  );
}
