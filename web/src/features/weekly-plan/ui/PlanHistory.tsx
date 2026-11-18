import { confirmAction } from '@shared/lib/confirm';
import { Badge, Button, Card, CardHeader, Skeleton } from '@shared/ui';
import { cn } from '@shared/lib/cn';
import { Check, History, Undo2 } from 'lucide-react';
import type { RunCardModel } from '../model/planViewModels';

export interface PlanHistoryProps {
  cards: readonly RunCardModel[];
  isLoading: boolean;
  revertingId: string | null;
  onRevert: (runId: string) => void;
}

/** Every plan written, with the words that steered it — and the way back. */
export function PlanHistory({ cards, isLoading, revertingId, onRevert }: PlanHistoryProps) {
  const confirmRevert = async (card: RunCardModel) => {
    const later =
      card.laterRuns > 0
        ? `\n\nAynı günlere sonradan uyguladığın ${card.laterRuns} plan da onunla birlikte geri alınacak.`
        : '';
    const confirmed = await confirmAction({
      title: 'Plan geri alınsın mı?',
      message: `Bu planın yazdığı ve senin dokunmadığın görevler kalkar; yerine kaldırdığı görevler geri gelir. Dokunduğun görevler olduğu gibi kalır.${later}`,
      confirmLabel: 'Geri al',
      tone: 'danger',
    });
    if (confirmed) onRevert(card.id);
  };

  return (
    <Card>
      <CardHeader icon={History} title="Plan geçmişi" description="Uygulanan her plan; geri almak o günleri planın öncesine döndürür." />
      {isLoading ? (
        <div className="space-y-2 px-5 pb-5">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : cards.length === 0 ? (
        <p className="border-t border-border px-5 py-4 text-sm text-fg-muted">Henüz uygulanmış bir plan yok.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {cards.map((card) => (
            <li key={card.id} className={cn('space-y-1 px-5 py-3.5', card.isReverted && 'opacity-60')}>
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-sm font-medium text-fg">{card.title}</p>
                {card.isReverted ? <Badge>Geri alındı</Badge> : null}
              </div>
              <p className="text-sm text-fg">“{card.request}”</p>
              <p className="text-xs text-fg-muted">{card.countsLabel}</p>
              {card.lines.map((line) => (
                <p key={line} className="flex items-start gap-1.5 text-xs text-fg-muted">
                  <Check className="mt-px size-3.5 shrink-0 text-success" aria-hidden />
                  {line}
                </p>
              ))}
              {card.canRevert ? (
                <div className="pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={Undo2}
                    loading={revertingId === card.id}
                    disabled={revertingId !== null}
                    onClick={() => void confirmRevert(card)}
                  >
                    Geri al
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
