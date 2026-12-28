import {
  MISTAKE_TAG_LABELS,
  type MistakeProposalItem,
  type MistakeProposalsCard,
} from '@contracts/assistant.contract';
import { formatProposalAge } from '@domain/card-rebase';
import { moduleClosedText } from '@domain/modules';
import { useModuleOpen } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { Badge, type BadgeTone, Button } from '@shared/ui';
import { AlertTriangle, BookMarked, Check, X } from 'lucide-react';
import { useState } from 'react';
import { cardOpKey, useChatActions } from '../../model/chatActions';
import { CardShell } from '../CardShell';

const STATUS_BADGE: Record<MistakeProposalsCard['status'], { label: string; tone: BadgeTone }> = {
  proposed: { label: 'Öneri', tone: 'primary' },
  applied: { label: 'Uygulandı', tone: 'success' },
  dismissed: { label: 'Vazgeçildi', tone: 'neutral' },
};

function kindLabel(item: MistakeProposalItem): { text: string; tone: BadgeTone } {
  switch (item.kind) {
    case 'add':
      return { text: 'Yeni hata', tone: 'primary' };
    case 'evidence':
      return item.wasResolved
        ? { text: 'Geri aç · kanıt', tone: 'danger' }
        : { text: 'Tekrar kanıtı', tone: 'warning' };
    case 'resolve':
      return { text: 'Çözüldü', tone: 'success' };
    case 'correction':
      return { text: 'Doğrusu', tone: 'primary' };
  }
}

/** Mistake-book proposal card with per-item checkboxes (SARTNAME §3.4). */
export function MistakeProposalsCardView({
  messageId,
  card,
  createdAt,
}: {
  messageId: string;
  card: MistakeProposalsCard;
  createdAt?: string;
}) {
  const actions = useChatActions();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(card.items.map((item) => item.id)));
  const isProposed = card.status === 'proposed';
  // With Defter turned off since, the proposal can only be put away.
  const bookOpen = useModuleOpen('notebook');
  const appliedSet = new Set(card.appliedIds);
  // After a partial failure the written ones stay ticked and locked; only the rest go again.
  const selectedIds = card.items.map((item) => item.id).filter((id) => selected.has(id) && !appliedSet.has(id));
  const pending = (op: 'apply' | 'dismiss') => actions.pendingCardOp === cardOpKey(messageId, card.id, op);
  const anyPending = actions.pendingCardOp?.startsWith(`${messageId}:${card.id}:`) ?? false;

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <CardShell
      icon={BookMarked}
      accent={card.status === 'applied' ? 'success' : card.error ? 'danger' : 'primary'}
      title={card.title}
      subtitle={
        isProposed
          ? bookOpen
            ? 'Hata defterine işlenecek maddeleri seç; seçtiklerin uygulanır.'
            : moduleClosedText('notebook')
          : card.status === 'applied'
            ? `${card.appliedIds.length}/${card.items.length} madde hata defterine işlendi.`
            : undefined
      }
      badge={<Badge tone={STATUS_BADGE[card.status].tone}>{STATUS_BADGE[card.status].label}</Badge>}
      footer={
        isProposed ? (
          <>
            {bookOpen ? (
              <Button
                size="sm"
                icon={Check}
                loading={pending('apply')}
                disabled={selectedIds.length === 0 || anyPending || actions.busy}
                onClick={() => actions.cardAction(messageId, card.id, 'apply', selectedIds)}
              >
                Seçilenleri uygula ({selectedIds.length})
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              icon={X}
              loading={pending('dismiss')}
              disabled={anyPending}
              onClick={() => actions.cardAction(messageId, card.id, 'dismiss')}
            >
              Vazgeç
            </Button>
            <span className="ml-auto text-xs text-fg-muted">{formatProposalAge(createdAt)}</span>
          </>
        ) : card.error ? (
          <span className="text-xs text-danger">{card.error}</span>
        ) : undefined
      }
    >
      <ul className="space-y-2">
        {card.items.map((item) => {
          const badge = kindLabel(item);
          const alreadyApplied = appliedSet.has(item.id);
          const isChecked = isProposed && !alreadyApplied ? selected.has(item.id) : alreadyApplied;
          const dimmed = !isProposed && !isChecked;
          const displayLabel = item.mistakeBody ?? item.body;
          return (
            <li
              key={item.id}
              className={cn(
                'flex items-start gap-3 rounded-lg border border-border/70 bg-surface-muted/40 px-3 py-2 text-sm',
                dimmed && 'opacity-55',
              )}
            >
              <input
                type="checkbox"
                checked={isChecked}
                disabled={!isProposed || !bookOpen || alreadyApplied || anyPending}
                aria-label={`Öneriyi seç: ${displayLabel}`}
                onChange={() => toggle(item.id)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={badge.tone}>{badge.text}</Badge>
                  {item.topicTitle ? (
                    <span className="text-xs text-fg-muted">{item.topicTitle}</span>
                  ) : null}
                  {item.mistakeHandle ? (
                    <span className="font-mono text-xs text-fg-muted">[{item.mistakeHandle}]</span>
                  ) : null}
                  {item.tags.length > 0
                    ? item.tags.map((tag) => (
                        <Badge key={tag} tone="neutral" title={`${tag}: ${MISTAKE_TAG_LABELS[tag]}`}>
                          {tag} · {MISTAKE_TAG_LABELS[tag]}
                        </Badge>
                      ))
                    : null}
                </div>

                {item.kind === 'add' ? (
                  <>
                    <p className="text-fg">{item.body}</p>
                    {item.correction ? (
                      <p className="text-xs text-success">Doğrusu: {item.correction}</p>
                    ) : null}
                    {item.similar.length > 0 ? (
                      <p className="flex items-center gap-1 text-xs text-warning">
                        <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                        Benzer mevcut kayıt: {item.similar.map((h) => `[${h}]`).join(', ')}
                      </p>
                    ) : null}
                  </>
                ) : item.kind === 'evidence' ? (
                  <>
                    {item.mistakeBody ? <p className="text-fg">{item.mistakeBody}</p> : null}
                    <p className="text-xs text-fg-muted">
                      Kanıt{item.happenedOn ? ` (${item.happenedOn})` : ''}: {item.body}
                    </p>
                  </>
                ) : item.kind === 'resolve' ? (
                  <p className="text-fg line-through">{displayLabel}</p>
                ) : (
                  <>
                    <p className="text-fg">{displayLabel}</p>
                    {item.correction ? <p className="text-xs text-success">Doğrusu: {item.correction}</p> : null}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </CardShell>
  );
}
