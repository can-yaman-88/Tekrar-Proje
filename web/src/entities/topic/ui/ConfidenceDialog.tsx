import { cn } from '@shared/lib/cn';
import { Button, Dialog } from '@shared/ui';
import { useEffect, useEffectEvent } from 'react';
import { CONFIDENCE_LABEL } from '../domain/review';

const RATINGS = [1, 2, 3, 4, 5] as const;

export interface ConfidenceDialogProps {
  open: boolean;
  title: string;
  /** One line under the title: which topic, which task. */
  subtitle?: string | null;
  onSelect: (confidence: number) => void;
  onDismiss: () => void;
  /** A way out that is not a rating, e.g. "Puanlamadan bitir". */
  secondary?: { label: string; onClick: () => void } | null;
  busy?: boolean;
}

/**
 * "Nasıl geçti?" — one click (or the keys 1–5), five honest answers. The
 * rating is what the review schedule and the "son güven" line on every topic
 * are built from.
 */
export function ConfidenceDialog({ open, title, subtitle, onSelect, onDismiss, secondary, busy = false }: ConfidenceDialogProps) {
  const select = useEffectEvent((rating: number) => {
    if (!busy) onSelect(rating);
  });
  // 1–5 on the keyboard, wherever focus is inside the open dialog.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const rating = Number(event.key);
      if (Number.isInteger(rating) && rating >= 1 && rating <= 5 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        select(rating);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onDismiss}
      title={title}
      description={subtitle}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onDismiss} disabled={busy}>
            Vazgeç
          </Button>
          {secondary ? (
            <Button variant="secondary" onClick={secondary.onClick} disabled={busy}>
              {secondary.label}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid grid-cols-5 gap-2" role="group" aria-label="Güven puanı">
        {RATINGS.map((rating) => (
          <button
            key={rating}
            type="button"
            disabled={busy}
            data-autofocus={rating === 3 ? true : undefined}
            onClick={() => onSelect(rating)}
            aria-label={`${rating}: ${CONFIDENCE_LABEL[rating]}`}
            className={cn(
              'flex flex-col items-center gap-1 rounded-xl border px-1 py-3 transition-colors disabled:opacity-50',
              rating === 1
                ? 'border-danger/30 bg-danger-muted hover:border-danger'
                : rating >= 4
                  ? 'border-success/30 bg-success-muted hover:border-success'
                  : 'border-border bg-surface-muted hover:border-border-strong',
            )}
          >
            <span
              className={cn(
                'text-2xl font-semibold tabular-nums',
                rating === 1 ? 'text-danger' : rating >= 4 ? 'text-success' : 'text-fg',
              )}
            >
              {rating}
            </span>
            <span className="text-center text-[11px] leading-tight text-fg-muted">{CONFIDENCE_LABEL[rating]}</span>
          </button>
        ))}
      </div>
      <p className="mt-4 text-[13px] text-fg-muted">
        1 dersen konu yarın yeniden karşına gelir; 4–5 aralığı uzatır. Klavyeden 1–5 tuşlarıyla da seçebilirsin.
      </p>
    </Dialog>
  );
}
