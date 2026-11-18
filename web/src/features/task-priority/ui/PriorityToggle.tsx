import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { Flag } from 'lucide-react';
import type { TaskPriorityController } from '../model/useTaskPriority';

export function PriorityToggle({ priority }: { priority: TaskPriorityController }) {
  if (!priority.isAvailable) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={priority.isPriority}
      disabled={priority.isSaving}
      onClick={priority.toggle}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-70',
        priority.isPriority
          ? 'border-danger/40 bg-danger-muted'
          : 'border-border bg-surface hover:border-border-strong hover:bg-surface-hover',
      )}
    >
      <Flag
        className={cn('size-[18px] shrink-0', priority.isPriority ? 'fill-danger text-danger' : 'text-fg-muted')}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className={cn('block text-sm font-medium', priority.isPriority ? 'text-danger' : 'text-fg')}>
          {priority.isPriority ? 'Acil' : 'Acil olarak işaretle'}
        </span>
        <span className="block text-xs text-fg-muted">
          {priority.isPriority ? 'Kaldırmak için tıkla' : 'Gecikenlerin bile üstüne çıkar'}
        </span>
      </span>
      {priority.isSaving ? <Spinner className="text-fg-muted" /> : null}
    </button>
  );
}
