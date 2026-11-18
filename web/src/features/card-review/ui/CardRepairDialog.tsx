import type { CardRepairMode, RepairedCard } from '@contracts/cards.contract';
import { type Card, CardContent, CardTypeBadge, repairedCard, useRepairPreview, useReplaceCard } from '@entities/card';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, Dialog, Spinner } from '@shared/ui';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef } from 'react';

export interface CardRepairRequest {
  card: Card;
  mode: CardRepairMode;
}

export interface CardRepairDialogProps {
  /** The card and what to do with it; null while closed. */
  request: CardRepairRequest | null;
  onClose: () => void;
  /** Saved: the old card's id and its new version(s) — the card itself first, a split's second after it. */
  onSaved?: (cardId: string, cards: Card[]) => void;
}

const TITLE: Record<CardRepairMode, string> = { rewrite: 'AI ile yeniden yaz', split: 'İkiye böl' };

/**
 * "Bu kart kötü" → rewrite or split: the student's model writes the card
 * anew (one of the engineering types) or as two atomic ones; the student sees
 * it before anything changes, and saving keeps the card's id and history
 * with a fresh schedule.
 */
export function CardRepairDialog({ request, onClose, onSaved }: CardRepairDialogProps) {
  return (
    <Dialog
      open={request !== null}
      onClose={onClose}
      title={request ? TITLE[request.mode] : ''}
      description={
        request?.mode === 'split'
          ? 'Kart iki küçük karta bölünür: her biri tek bir şey sorar. Kaydedersen ilki bu kartın yerini alır, ikincisi yanına eklenir.'
          : 'Kart, uygun mühendislik tipinde (İlk Adım, Sınır Koşulu, Birim & Uç Durum, Tuzak, Quiz İkizi) yeniden yazılır. Kaydedersen bu kartın yerini alır ve baştan öğrenilir.'
      }
      size="lg"
    >
      {request ? <RepairBody key={`${request.card.id}-${request.mode}`} request={request} onClose={onClose} onSaved={onSaved} /> : null}
    </Dialog>
  );
}

function RepairBody({ request, onClose, onSaved }: { request: CardRepairRequest; onClose: () => void; onSaved?: CardRepairDialogProps['onSaved'] }) {
  const { card, mode } = request;
  const preview = useRepairPreview();
  const replace = useReplaceCard();
  const started = useRef(false);

  // Written once when the dialog opens (a second strict-mode effect asks nothing).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    preview.mutate({ cardId: card.id, mode });
  }, [preview, card.id, mode]);

  const proposed: RepairedCard[] = preview.data?.cards ?? [];
  const now = new Date();
  const shown = proposed.map((item, index) => repairedCard(card, item, `${card.id}-${index}`, now));

  const save = () => {
    if (proposed.length === 0) return;
    replace.mutate(
      { cardId: card.id, cards: proposed },
      {
        onSuccess: (result) => {
          const at = new Date();
          const first = proposed[0];
          const second = proposed[1];
          const cards = [
            ...(first ? [repairedCard(card, first, result.card_id, at)] : []),
            ...(second && result.added_id ? [repairedCard(card, second, result.added_id, at)] : []),
          ];
          showToast(mode === 'rewrite' ? 'Kart yeniden yazıldı; yeni hali baştan öğrenilecek.' : 'Kart ikiye bölündü.', 'success');
          onSaved?.(card.id, cards);
          onClose();
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <div className="space-y-4">
      <section>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Şimdiki kart</h3>
        <div className="rounded-xl border border-border bg-surface-muted/50 px-4 py-3">
          <CardContent card={card} revealed compact />
        </div>
      </section>

      <section aria-live="polite">
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{mode === 'split' ? 'Yeni kartlar' : 'Yeni hali'}</h3>
        {preview.isPending || (preview.isIdle && !preview.data) ? (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-6 text-sm text-fg-muted">
            <Spinner />
            {mode === 'split' ? 'Kart ikiye bölünüyor…' : 'Kart yeniden yazılıyor…'} Yarım dakika kadar sürebilir.
          </div>
        ) : preview.isError ? (
          <Callout
            tone="danger"
            title="Kart yazılamadı"
            actions={
              <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => preview.mutate({ cardId: card.id, mode })}>
                Tekrar dene
              </Button>
            }
          >
            {describeError(preview.error).message}
          </Callout>
        ) : (
          <ul className="space-y-2">
            {shown.map((item, index) => (
              <li key={item.id} className="rounded-xl border border-primary/30 px-4 py-3">
                <div className="mb-2 flex items-center gap-2 text-xs text-fg-muted">
                  {mode === 'split' ? <span className="font-semibold">{index + 1}.</span> : null}
                  <CardTypeBadge type={item.cardType} />
                </div>
                <CardContent card={item} revealed compact />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onClose}>
          Vazgeç
        </Button>
        <Button
          variant="secondary"
          icon={RefreshCw}
          disabled={preview.isPending || replace.isPending}
          onClick={() => preview.mutate({ cardId: card.id, mode })}
        >
          Tekrar yaz
        </Button>
        <Button disabled={proposed.length === 0 || preview.isPending} loading={replace.isPending} onClick={save} data-autofocus>
          Kaydet
        </Button>
      </div>
    </div>
  );
}
