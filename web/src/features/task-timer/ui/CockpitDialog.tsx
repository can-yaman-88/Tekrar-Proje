import { isImage, isPdf, type Attachment } from '@entities/attachment';
import { mistakeLabel } from '@entities/topic-mistake';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Badge, Button, Dialog, Skeleton } from '@shared/ui';
import { Clock, FileText, Image, Link2, MessageSquareWarning, Paperclip, Rocket, Sparkles, Target } from 'lucide-react';
import type { CockpitController } from '../model/useCockpit';

export interface CockpitDialogProps {
  open: boolean;
  cockpit: CockpitController;
  /** Going to the full-screen clock after the start. */
  fullscreen: boolean;
  busy: boolean;
  onStart: () => void;
  onClose: () => void;
}

function MaterialChip({ attachment, onOpen }: { attachment: Attachment; onOpen: (attachment: Attachment) => void }) {
  const Icon = attachment.kind === 'link' ? Link2 : isImage(attachment) ? Image : isPdf(attachment) ? FileText : Paperclip;
  const where = attachment.relation === 'task' ? 'bu görev' : attachment.relation === 'group' ? 'grup' : attachment.relation === 'source' ? 'kaynak' : 'konu';
  return (
    <button
      type="button"
      onClick={() => onOpen(attachment)}
      title={`${attachment.title} · ${where} — yeni sekmede açılır`}
      className="inline-flex h-8 max-w-56 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[13px] text-fg hover:border-primary hover:text-primary"
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{attachment.title}</span>
    </button>
  );
}

/**
 * Kokpit — the pre-flight briefing. What the session is, the time it has,
 * where the topic went wrong before and the files at hand, then one button.
 * It never stands in the way: the clock starts the moment the student asks,
 * with or without the focus note.
 */
export function CockpitDialog({ open, cockpit, fullscreen, busy, onStart, onClose }: CockpitDialogProps) {
  const { target } = cockpit;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Kokpit · uçuş öncesi"
      description="Başlamadan önce bir bak. Sayaç, sen başlatınca çalışır."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={Rocket} loading={busy} onClick={onStart} data-autofocus>
            {fullscreen ? 'Odak modunu başlat' : 'Sayacı başlat'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <section className="space-y-2" aria-label="Görev">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="primary">{target.typeLabel}</Badge>
            <span className="text-xs text-fg-muted">
              {target.courseLabel} › {target.topicTitle}
            </span>
          </div>
          <p className="text-base font-semibold text-fg">{target.title}</p>
          {target.groupTitle ? <p className="text-[13px] text-fg-muted">Adım · {target.groupTitle}</p> : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-muted">
            <span className="inline-flex items-center gap-1.5">
              <Target className="size-3.5" aria-hidden />
              Hedef süre: <strong className="font-semibold text-fg tabular-nums">{target.estimate ? formatMinutes(target.estimate) : 'yok'}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-3.5" aria-hidden />
              Şimdiye kadar: <strong className="font-semibold text-fg tabular-nums">{formatMinutes(target.measured)}</strong>
            </span>
          </div>
        </section>

        {cockpit.noteState === 'none' ? null : (
          <section
            className="rounded-xl border border-primary/30 bg-primary-muted/50 px-4 py-3"
            aria-label="Odak notu"
            aria-busy={cockpit.noteState === 'loading'}
          >
            <p className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-primary uppercase">
              <Sparkles className="size-3.5" aria-hidden />
              Odak notu
            </p>
            {cockpit.noteState === 'loading' ? (
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-2/3" />
                <p className="text-xs text-fg-muted">Geçmişine bakılıyor; beklemeden başlayabilirsin, not tam ekranda da görünür.</p>
              </div>
            ) : (
              <p className="text-sm text-fg">{cockpit.note}</p>
            )}
          </section>
        )}

        <section className="space-y-2" aria-label="Geçen sefer takıldığın yerler">
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <MessageSquareWarning className="size-3.5" aria-hidden />
            Geçen sefer takıldığın yerler
          </p>
          {cockpit.isLoadingMistakes ? (
            <Skeleton className="h-10 w-full" />
          ) : cockpit.mistakes.length === 0 ? (
            <p className="text-[13px] text-fg-muted">Bu konuda açık bir hata kaydın yok.</p>
          ) : (
            <ul className="space-y-1.5">
              {cockpit.mistakes.map((mistake) => (
                <li
                  key={mistake.id}
                  className={cn(
                    'rounded-lg border px-3 py-2 text-sm',
                    mistake.isFocus ? 'border-warning/50 bg-warning-muted' : 'border-border bg-surface',
                  )}
                >
                  <p className="text-fg">{mistakeLabel(mistake)}</p>
                  {mistake.correction ? (
                    <details className="mt-1 text-[13px] text-fg-muted">
                      <summary className="cursor-pointer select-none hover:text-fg">Doğrusu</summary>
                      <p className="mt-0.5 text-fg">{mistake.correction}</p>
                    </details>
                  ) : null}
                </li>
              ))}
              {cockpit.hiddenMistakes > 0 ? (
                <li className="text-xs text-fg-muted">+{cockpit.hiddenMistakes} madde daha görev sayfasında.</li>
              ) : null}
            </ul>
          )}
        </section>

        <section className="space-y-2" aria-label="Kaynaklar">
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <Paperclip className="size-3.5" aria-hidden />
            Elindeki kaynaklar
          </p>
          {cockpit.isLoadingMaterials ? (
            <Skeleton className="h-8 w-2/3" />
          ) : cockpit.materials.length === 0 ? (
            <p className="text-[13px] text-fg-muted">Bu görevde ya da konusunda ek yok.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {cockpit.materials.map((attachment) => (
                <MaterialChip key={attachment.id} attachment={attachment} onOpen={cockpit.openMaterial} />
              ))}
              {cockpit.hiddenMaterials > 0 ? (
                <span className="inline-flex h-8 items-center px-1 text-xs text-fg-muted">+{cockpit.hiddenMaterials} daha</span>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}
