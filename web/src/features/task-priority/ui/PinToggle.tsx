import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { Pin } from 'lucide-react';
import type { TaskPinController } from '../model/useTaskPin';

export function PinToggle({ pin }: { pin: TaskPinController }) {
  if (!pin.isAvailable) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={pin.isPinned}
      disabled={pin.isSaving}
      onClick={pin.toggle}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-70',
        pin.isPinned
          ? 'border-primary/40 bg-primary-muted'
          : 'border-border bg-surface hover:border-border-strong hover:bg-surface-hover',
      )}
    >
      <Pin
        className={cn('size-[18px] shrink-0', pin.isPinned ? 'fill-primary text-primary' : 'text-fg-muted')}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className={cn('block text-sm font-medium', pin.isPinned ? 'text-primary' : 'text-fg')}>
          {pin.isPinned ? 'Sabitlenmiş' : 'Gününe sabitle'}
        </span>
        <span className="block text-xs text-fg-muted">
          {pin.isPinned ? 'Bırakmak için tıkla' : 'Otomatik planlayıcılar bu görevi taşımaz veya silmez'}
        </span>
      </span>
      {pin.isSaving ? <Spinner className="text-fg-muted" /> : null}
    </button>
  );
}
