import { formatMinutes } from '@shared/lib/date';
import { Button, CheckButton, Dialog, EmptyState, ErrorState, Skeleton } from '@shared/ui';
import { cn } from '@shared/lib/cn';
import { CalendarClock, CheckCheck, XCircle } from 'lucide-react';
import type { BacklogController } from '../model/useBacklogReview';

export interface BacklogDialogProps {
  open: boolean;
  onClose: () => void;
  backlog: BacklogController;
}

/** Old open work in one place, and two honest answers for it. */
export function BacklogDialog({ open, onClose, backlog }: BacklogDialogProps) {
  const hasRows = backlog.count > 0;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Biriken işler"
      description={`${backlog.cutoffDays} günden eski açık görevler. Bunlar bugünün planı değil, geçmişin borcu: ya önümüzdeki günlere dağıt ya da kapat.`}
      size="lg"
      footer={
        hasRows ? (
          <>
            <p className="mr-auto text-xs text-fg-muted">
              {backlog.selectedCount} seçili · {formatMinutes(backlog.totalMinutes)}
            </p>
            <Button
              variant="secondary"
              icon={XCircle}
              loading={backlog.isClosing}
              disabled={backlog.selectedCount === 0 || backlog.isBusy}
              onClick={backlog.onClose}
            >
              Kapat
            </Button>
            <Button
              icon={CalendarClock}
              loading={backlog.isSpreading}
              disabled={backlog.selectedCount === 0 || backlog.isBusy || !backlog.canSpread}
              onClick={backlog.onSpread}
            >
              Önümüzdeki {backlog.spreadDays} güne dağıt
            </Button>
          </>
        ) : null
      }
    >
      {backlog.error ? (
        <ErrorState
          title={backlog.error.title}
          message={backlog.error.message}
          action={{ label: 'Tekrar dene', onClick: backlog.retry }}
        />
      ) : backlog.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : !hasRows ? (
        <EmptyState
          icon={CheckCheck}
          title="Biriken iş yok"
          message={`${backlog.cutoffDays} günden eski açık görevin yok. Liste temiz.`}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-3 text-xs">
            <button type="button" onClick={backlog.onSelectAll} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
              Hepsini seç
            </button>
            <button type="button" onClick={backlog.onSelectNone} className="font-medium text-fg-muted hover:text-fg">
              Seçimi kaldır
            </button>
            <p className="ml-auto text-fg-muted">
              Dağıtırken en eski iş en erken boş güne gider; hiçbir güne sığmayan yerinde kalır.
            </p>
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {backlog.rows.map((row) => (
              <li key={row.id}>
                <label
                  className={cn(
                    'flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-surface-hover',
                    !row.isSelected && 'opacity-70',
                  )}
                >
                  <CheckButton
                    checked={row.isSelected}
                    onToggle={() => backlog.onToggle(row.id)}
                    size="sm"
                    label={`${row.title} seçimi`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-fg-muted">{row.subtitle}</span>
                    <span className="block text-sm text-fg">{row.title}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block text-warning">{row.ageLabel}</span>
                    {row.minutes > 0 ? <span className="block text-fg-muted">{formatMinutes(row.minutes)}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
