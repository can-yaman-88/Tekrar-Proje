import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cn } from '../../lib/cn';

export interface PeekProps {
  open: boolean;
  onClose: () => void;
  /** Read by screen readers; the bar shows `label` (or nothing). */
  title: string;
  /** A short line in the bar: what is being looked at ("Konu özeti"). */
  label?: ReactNode;
  /** Buttons at the start of the bar — "Sayfa olarak aç". */
  leading?: ReactNode;
  /** Buttons before the close button. */
  trailing?: ReactNode;
  children: ReactNode;
}

/**
 * A page opened over the page, as Notion's center peek: large and centered,
 * the screen behind dimmed and still there. Escape, the backdrop or ✕ close
 * it; the bar holds the way to the full page. On the browser's own <dialog>,
 * like Dialog, so focus stays inside and dialogs opened from it sit on top.
 */
export function Peek({ open, onClose, title, label, leading, trailing, children }: PeekProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        'm-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-6xl overflow-hidden rounded-2xl border border-border bg-background p-0 text-fg shadow-raised backdrop:bg-overlay open:flex open:flex-col open:animate-peek-in sm:h-[calc(100dvh-4rem)]',
      )}
    >
      {open ? (
        <>
          <header className="flex shrink-0 items-center gap-1.5 border-b border-border bg-surface px-3 py-2">
            <h2 id={titleId} className="sr-only">
              {title}
            </h2>
            {leading}
            {label ? <div className="min-w-0 flex-1 truncate px-1 text-[13px] text-fg-muted">{label}</div> : <div className="flex-1" />}
            {trailing}
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              title="Kapat (Esc)"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-hover hover:text-fg"
            >
              <X className="size-4" aria-hidden />
            </button>
          </header>
          {/* Focus starts on the page itself, as in Notion: no ring on the first button of the bar. */}
          <div data-autofocus tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto outline-none">
            {children}
          </div>
        </>
      ) : null}
    </dialog>
  );
}
