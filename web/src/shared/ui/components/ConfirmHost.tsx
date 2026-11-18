import { useConfirmStore } from '../../lib/confirm';
import { Button } from './Button';
import { Dialog } from './Dialog';

/** Renders the question `confirmAction` asked; mount once, near the root. */
export function ConfirmHost() {
  const current = useConfirmStore((s) => s.current);
  const settle = useConfirmStore((s) => s.settle);

  return (
    <Dialog
      open={current !== null}
      onClose={() => current && settle(current.id, false)}
      title={current?.title ?? ''}
      size="sm"
      footer={
        current ? (
          <>
            <Button variant="secondary" onClick={() => settle(current.id, false)}>
              {current.cancelLabel ?? 'Vazgeç'}
            </Button>
            <Button
              variant={current.tone === 'danger' ? 'danger' : 'primary'}
              data-autofocus
              onClick={() => settle(current.id, true)}
            >
              {current.confirmLabel}
            </Button>
          </>
        ) : null
      }
    >
      <p className="text-sm whitespace-pre-line text-fg-muted">{current?.message}</p>
    </Dialog>
  );
}
