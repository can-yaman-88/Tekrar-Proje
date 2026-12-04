import { confirmAction } from '@shared/lib/confirm';
import { cn } from '@shared/lib/cn';
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Skeleton } from '@shared/ui';
import { ChevronDown, ChevronUp, FileText, Trash2, Undo2 } from 'lucide-react';
import { useCheckinHistoryTab, type CheckinCardModel, type UndoBatchCardModel } from '../model/useCheckinHistoryTab';

function DeleteDialog({
  card,
  isDeleting,
  onCancel,
  onDelete,
}: {
  card: CheckinCardModel | null;
  isDeleting: boolean;
  onCancel: () => void;
  onDelete: (revertFirst: boolean) => void;
}) {
  return (
    <Dialog
      open={card !== null}
      onClose={onCancel}
      title="Kaydı sil"
      size="sm"
      footer={
        card ? (
          <>
            <Button variant="ghost" onClick={onCancel} disabled={isDeleting}>
              Vazgeç
            </Button>
            {card.canRevert ? (
              <>
                <Button variant="danger-soft" loading={isDeleting} onClick={() => onDelete(false)}>
                  Sadece kaydı sil
                </Button>
                <Button variant="danger" data-autofocus loading={isDeleting} onClick={() => onDelete(true)}>
                  Geri al ve sil
                </Button>
              </>
            ) : (
              <Button variant="danger" data-autofocus loading={isDeleting} onClick={() => onDelete(false)}>
                Sil
              </Button>
            )}
          </>
        ) : null
      }
    >
      {card ? (
        <p className="text-sm text-fg-muted">
          {card.canRevert ? (
            <>
              {card.dateLabel} değerlendirmesi hâlâ planda duruyor. Önce geri alınsın mı, yoksa plan olduğu gibi kalıp
              yalnızca kayıt mı silinsin? <strong className="font-semibold text-fg">Yalnızca kaydı silersen bu değerlendirmeyi bir daha geri alamazsın.</strong>
            </>
          ) : (
            `${card.dateLabel} değerlendirmesinin kaydı silinecek. Bu değerlendirme zaten geri alınmıştı, planda bir şey değişmeyecek.`
          )}
        </p>
      ) : null}
    </Dialog>
  );
}

export function CheckinHistoryTab() {
  const vm = useCheckinHistoryTab();

  if (vm.error) {
    return <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  if (vm.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (vm.cards.length === 0 && vm.batches.length === 0) {
    return (
      <Card>
        <EmptyState icon={FileText} title="Henüz değerlendirme yok" message="İlk günlük değerlendirmeni yazdığında burada görünecek." />
      </Card>
    );
  }

  const confirmRevertBatch = async (batch: UndoBatchCardModel) => {
    const confirmed = await confirmAction({
      title: 'Konu / ders değişikliği geri alınsın mı?',
      message: `"${batch.label}" işlemi geri alınacak; taşınan veya silinen konular, görevler ve ders arşivi eski haline dönecek.`,
      confirmLabel: 'Geri al',
      tone: 'danger',
    });
    if (confirmed) vm.onRevertBatch(batch.id);
  };

  const confirmRevert = async (card: CheckinCardModel) => {
    const confirmed = await confirmAction({
      title: 'Değerlendirme geri alınsın mı?',
      message:
        'Görev durumları, çözülen ve doğru sayıları ile tekrar takvimi eski haline döner; sildiği görevler anlık görüntülerinden geri gelir, taşıdıkları eski günlerine döner. Ürettiği ve senin dokunmadığın görevler silinir; görevlere kopyalanan dosyalar kalır.',
      confirmLabel: 'Geri al',
      tone: 'danger',
    });
    if (confirmed) vm.onRevert(card.id);
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted">
        Her değerlendirmenin plana ne yaptığı burada. Yanlış anlaşıldıysa geri alabilirsin; kaydın kendisini de silebilirsin —
        planı geri alarak ya da olduğu gibi bırakarak.
      </p>
      <ul className="space-y-3">
        {vm.cards.map((card) => {
          const expanded = vm.expandedId === card.id;
          return (
            <li key={card.id}>
              <Card className={cn(card.isReverted && 'opacity-70')}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => vm.onToggleExpand(card.id)}
                  className="flex w-full items-start gap-3 px-5 py-4 text-left"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-fg">{card.dateLabel}</p>
                      <span className="text-xs text-fg-subtle">yazıldı {card.createdLabel}</span>
                      {card.isReverted ? <Badge>geri alındı</Badge> : null}
                    </div>
                    <p className="text-sm text-fg">{card.summary}</p>
                    <p className="text-xs text-fg-muted">{card.changesLabel}</p>
                  </div>
                  {expanded ? (
                    <ChevronUp className="mt-1 size-4 shrink-0 text-fg-muted" aria-hidden />
                  ) : (
                    <ChevronDown className="mt-1 size-4 shrink-0 text-fg-muted" aria-hidden />
                  )}
                </button>

                {expanded ? (
                  <div className="space-y-4 border-t border-border px-5 py-4">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-fg-muted">Yazdığın metin</p>
                      <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm whitespace-pre-line text-fg">{card.rawText}</p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-fg-muted">Değişen görevler</p>
                      {vm.changesLoading ? (
                        <Skeleton className="h-5 w-2/3" />
                      ) : vm.changes.length === 0 ? (
                        <p className="text-sm text-fg-muted">Görev durumu değişmedi.</p>
                      ) : (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {vm.changes.map((change) => (
                            <li key={change.id} className="px-3 py-2">
                              <p className="text-sm text-fg">{change.title}</p>
                              <p className={cn('text-xs', change.isRemoval ? 'text-danger' : 'text-fg-muted')}>
                                {change.transition}
                                {change.detail ? ` · ${change.detail}` : ''}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {card.canRevert ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Undo2}
                          loading={vm.revertingId === card.id}
                          onClick={() => void confirmRevert(card)}
                        >
                          Geri al
                        </Button>
                      ) : null}
                      <Button size="sm" variant="danger-soft" icon={Trash2} onClick={() => vm.onAskDelete(card)}>
                        Kaydı sil
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Card>
            </li>
          );
        })}
      </ul>
      <DeleteDialog card={vm.deleting} isDeleting={vm.isDeleting} onCancel={vm.onCancelDelete} onDelete={vm.onDelete} />

      {vm.batches.length > 0 ? (
        <section className="space-y-3 pt-4">
          <h3 className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">Konu ve ders değişiklikleri</h3>
          <ul className="space-y-2.5">
            {vm.batches.map((batch) => (
              <li key={batch.id}>
                <Card className={cn('flex flex-wrap items-center justify-between gap-3 px-5 py-3.5', batch.isReverted && 'opacity-70')}>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{batch.kindLabel}</Badge>
                      <span className="text-xs text-fg-subtle">{batch.createdLabel}</span>
                      {batch.isReverted ? <Badge>geri alındı</Badge> : null}
                    </div>
                    <p className="text-sm font-medium text-fg">{batch.label}</p>
                  </div>
                  {batch.canRevert ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Undo2}
                      loading={vm.revertingBatchId === batch.id}
                      onClick={() => void confirmRevertBatch(batch)}
                    >
                      Geri al
                    </Button>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
