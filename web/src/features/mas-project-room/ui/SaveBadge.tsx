import { cn } from '@shared/lib/cn';
import type { SaveState } from '../model/useAutosave';

const LABEL: Record<SaveState, string> = {
  idle: '',
  dirty: 'yazılıyor…',
  saving: 'kaydediliyor…',
  saved: 'kaydedildi',
  failed: 'kaydedilemedi — tekrar denenecek',
};

/** "kaydedildi" beside a field that saves itself. */
export function SaveBadge({ state, className }: { state: SaveState; className?: string }) {
  if (state === 'idle') return null;
  return (
    <span aria-live="polite" className={cn('font-mono text-xs', state === 'failed' ? 'text-danger' : 'text-fg-muted', className)}>
      {LABEL[state]}
    </span>
  );
}
