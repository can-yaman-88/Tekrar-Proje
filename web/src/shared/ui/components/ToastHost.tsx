import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '../../lib/cn';
import { useToastStore, type ToastTone } from '../../lib/toast';

const ICONS = { info: Info, success: CircleCheck, danger: CircleAlert } as const;
const ICON_TONES: Record<ToastTone, string> = { info: 'text-primary', success: 'text-success', danger: 'text-danger' };

/**
 * One toast at a time, bottom right; one with an undo stays a little longer.
 * A bar pinned to the bottom of a page (a selection tray) sets
 * --toast-offset so the toast sits above it instead of over its buttons.
 */
export function ToastHost() {
  const toast = useToastStore((s) => s.current);
  const dismiss = useToastStore((s) => s.dismiss);
  const Icon = toast ? ICONS[toast.tone] : null;

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => dismiss(toast.id), toast.action ? 7_000 : 4_500);
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed right-4 bottom-[calc(1rem+var(--toast-offset,0px)+var(--menu-height))] z-50 flex max-w-[calc(100vw-2rem)] transition-[bottom]">
      {toast ? (
        <div
          key={toast.id}
          className="pointer-events-auto flex w-96 max-w-full animate-slide-up items-start gap-3 rounded-xl border border-border bg-surface p-4 shadow-raised"
        >
          {Icon ? <Icon className={cn('mt-0.5 size-[18px] shrink-0', ICON_TONES[toast.tone])} aria-hidden /> : null}
          <p className="min-w-0 flex-1 text-sm text-fg">{toast.message}</p>
          {toast.action ? (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                dismiss(toast.id);
              }}
              className="shrink-0 rounded-md px-2 py-0.5 text-sm font-semibold text-primary hover:bg-primary-muted"
            >
              {toast.action.label}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            aria-label="Kapat"
            className="-m-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
