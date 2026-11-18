import { Button, Dialog, EmptyState, ErrorState, Skeleton } from '@shared/ui';
import { ArrowRight, CheckCheck, Layers, Sparkles, TriangleAlert } from 'lucide-react';
import type { WeekShapeController } from '../model/useWeekShape';

export interface WeekShapeDialogProps {
  open: boolean;
  onClose: () => void;
  shape: WeekShapeController;
}

/**
 * "Haftayı düzenle": what the tidier would move and why, and nothing moves
 * until the student says so. Concept and Feynman to the same day and one
 * card, the quiz on or after the Feynman, an overfull day emptied.
 */
export function WeekShapeDialog({ open, onClose, shape }: WeekShapeDialogProps) {
  const canApply = !shape.isApplied && !shape.preview.isEmpty && !shape.isLoading && !shape.error;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Haftayı düzenle"
      description="Konsept ile Feynman aynı güne ve tek karta, sınav Feynman'dan sonraya, taşan gün boşaltılır. Uygulamadan önce hiçbir şey değişmez."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {shape.isApplied ? 'Kapat' : 'Vazgeç'}
          </Button>
          {canApply ? (
            <Button loading={shape.isApplying} onClick={shape.onApply}>
              Uygula
            </Button>
          ) : null}
        </>
      }
    >
      {shape.error ? (
        <ErrorState
          title={shape.error.title}
          message={shape.error.message}
          action={{ label: 'Tekrar dene', onClick: () => void shape.refresh() }}
        />
      ) : shape.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : shape.isApplied ? (
        <EmptyState icon={CheckCheck} title="Hafta düzenlendi" message="Değişiklikler uygulandı; Hafta panosunda yeni hâlini görebilirsin." />
      ) : shape.preview.isEmpty ? (
        <EmptyState
          icon={Sparkles}
          title="Hafta zaten düzende"
          message="Konsept ve Feynman aynı günde, sınavlar da onlardan sonra. Taşınacak bir şey yok."
        />
      ) : (
        <div className="space-y-5">
          <p className="rounded-xl bg-primary-muted/60 px-4 py-3 text-sm text-fg">{shape.preview.summary}</p>
          {shape.preview.moveRows.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Taşınacak görevler</h3>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {shape.preview.moveRows.map((row) => (
                  <li key={row.id} className="flex items-start gap-3 px-4 py-2.5">
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0">
                      <p className="text-sm text-fg">{row.title}</p>
                      <p className="text-xs text-fg-muted">{row.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {shape.preview.groupRows.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Tek göreve toplanacaklar</h3>
              <p className="text-[13px] text-fg-muted">
                Konsept sayfası ve Feynman anlatımı arka arkaya yapılan tek bir oturum; listede de tek kart olarak duracaklar.
              </p>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {shape.preview.groupRows.map((row) => (
                  <li key={row.id} className="flex items-start gap-3 px-4 py-2.5">
                    <Layers className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0">
                      <p className="text-sm text-fg">{row.title}</p>
                      <p className="text-xs text-fg-muted">{row.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {shape.preview.notes.length > 0 ? (
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Çözülemeyenler</h3>
              {shape.preview.notes.map((note) => (
                <p key={note} className="flex items-start gap-2 text-[13px] text-fg-muted">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                  {note}
                </p>
              ))}
            </section>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
