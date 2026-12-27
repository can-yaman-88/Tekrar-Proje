import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

const SIZES = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' } as const;

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Buttons along the bottom edge. */
  footer?: ReactNode;
  size?: keyof typeof SIZES;
  /** Body without padding, for content that runs edge to edge (a PDF). */
  flush?: boolean;
  /** A panel along the right edge, full height — a guide beside the work rather than over it. */
  placement?: 'center' | 'right';
}

/**
 * A modal on the browser's own <dialog>: focus stays inside, Escape and the
 * backdrop close it, and the page behind cannot be clicked. The content is
 * mounted only while open, so it always starts fresh. Mark the control that
 * should take focus first with `data-autofocus`.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  flush = false,
  placement = 'center',
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // The browser focuses the first control (the close button); a dialog
      // that knows better marks its control with data-autofocus.
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // Escape: the parent decides, so its state and the element agree.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        'overflow-hidden border border-border bg-surface p-0 text-fg shadow-raised backdrop:bg-overlay open:flex open:flex-col',
        placement === 'right'
          ? 'mt-0 mr-0 mb-0 ml-auto h-dvh max-h-dvh w-[min(30rem,100vw)] max-w-none rounded-l-2xl open:animate-slide-in-right'
          : cn('m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] rounded-2xl open:animate-slide-up', SIZES[size]),
      )}
    >
      {open ? (
        <>
          <header className="flex shrink-0 items-start gap-3 border-b border-border px-4 py-4">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-lg font-semibold text-fg">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-0.5 text-xs text-fg-muted">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="-mr-2 inline-flex size-8 shrink-0 pointer-coarse:size-11 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <X className="size-4" aria-hidden />
            </button>
          </header>
          <div className={cn('min-h-0 flex-1 overflow-y-auto', !flush && 'px-4 py-4')}>{children}</div>
          {footer ? (
            <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-muted/50 px-4 py-3">
              {footer}
            </footer>
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
