import { cn } from '@shared/lib/cn';
import { Check, CloudOff, LoaderCircle, PencilLine } from 'lucide-react';
import type { SaveState } from '../model/useNoteAutosave';

const LOOK: Record<SaveState, { label: string; icon: typeof Check; tone: string }> = {
  saved: { label: 'Kaydedildi', icon: Check, tone: 'text-fg-subtle' },
  waiting: { label: 'Değişiklik var', icon: PencilLine, tone: 'text-fg-subtle' },
  saving: { label: 'Kaydediliyor…', icon: LoaderCircle, tone: 'text-fg-muted' },
  error: { label: 'Kaydedilemedi', icon: CloudOff, tone: 'text-danger' },
};

/** Where the text is: on the server, waiting for the pause, on its way, or held back (and why). */
export function SaveStatus({ state, problem, className }: { state: SaveState; problem?: string | null; className?: string }) {
  const look = LOOK[state];
  const Icon = look.icon;
  return (
    <span role="status" aria-live="polite" title={state === 'error' ? (problem ?? undefined) : undefined} className={cn('inline-flex items-center gap-1 text-xs', look.tone, className)}>
      <Icon className={cn('size-3.5', state === 'saving' && 'animate-spin')} aria-hidden />
      {state === 'error' && problem ? problem : look.label}
    </span>
  );
}
