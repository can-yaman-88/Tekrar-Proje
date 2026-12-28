import type { CardDraftsCard } from '@contracts/assistant.contract';
import { CARD_KIND_LABELS } from '@contracts/cards.contract';
import { formatProposalAge } from '@domain/card-rebase';
import { moduleClosedText } from '@domain/modules';
import { useModuleOpen } from '@entities/profile';
import { cardsPath } from '@shared/config';
import { Badge, Button } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { Check, Layers, X } from 'lucide-react';
import { Link } from 'react-router';
import { cardOpKey, useChatActions } from '../../model/chatActions';
import { CardShell } from '../CardShell';

const STATUS = {
  draft: { label: 'Onay bekliyor', tone: 'primary' },
  approved: { label: 'Onaylandı', tone: 'success' },
  discarded: { label: 'Vazgeçildi', tone: 'neutral' },
} as const;

/** Cards the assistant wrote as drafts: a look at the first ones, approve them all here or one by one on Kartlar. */
export function CardDraftsCardView({ messageId, card, createdAt }: { messageId: string; card: CardDraftsCard; createdAt?: string }) {
  const actions = useChatActions();
  // With Kartlar turned off since, the drafts can only be put away.
  const cardsOpen = useModuleOpen('cards');
  const pending = (op: 'apply' | 'dismiss') => actions.pendingCardOp === cardOpKey(messageId, card.id, op);
  const anyPending = actions.pendingCardOp?.startsWith(`${messageId}:${card.id}:`) ?? false;
  const more = card.cardIds.length - card.cards.length;

  return (
    <CardShell
      icon={Layers}
      accent={card.status === 'approved' ? 'success' : card.status === 'discarded' ? 'neutral' : 'primary'}
      title={`${card.title} · ${card.cardIds.length} kart`}
      subtitle={
        card.status === 'discarded'
          ? 'Taslaklar silindi.'
          : !cardsOpen
            ? moduleClosedText('cards')
            : card.status === 'draft'
              ? 'Taslak: onaylayınca tekrar sırasına girer. Tek tek bakmak, düzeltmek için Kartlar sayfası.'
              : 'Tekrar sırasında; Kartlar sayfasından düzenleyebilirsin.'
      }
      badge={<Badge tone={STATUS[card.status].tone}>{STATUS[card.status].label}</Badge>}
      footer={
        card.status === 'draft' ? (
          <>
            {cardsOpen ? (
              <>
                <Button size="sm" icon={Check} loading={pending('apply')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'apply')}>
                  Hepsini onayla
                </Button>
                <Link to={cardsPath({ drafts: true })} className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                  Kartlar'da tek tek gör
                </Link>
              </>
            ) : null}
            <Button size="sm" variant="ghost" icon={X} loading={pending('dismiss')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'dismiss')} className="ml-auto">
              Vazgeç
            </Button>
            <span className="w-full text-xs text-fg-muted sm:w-auto">{formatProposalAge(createdAt)}</span>
          </>
        ) : card.status === 'approved' && cardsOpen ? (
          <Link to={cardsPath()} className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Kartlar'a git
          </Link>
        ) : undefined
      }
    >
      <ul className={card.status === 'discarded' ? 'space-y-2 opacity-50' : 'space-y-2'}>
        {card.cards.map((row) => (
          <li key={row.id} className="rounded-lg border border-border bg-surface-muted/40 px-3 py-2">
            <div className="text-sm text-fg">
              <Markdown compact>{row.front}</Markdown>
            </div>
            {row.back ? (
              <div className="mt-1 border-t border-border pt-1 text-xs text-fg-muted">
                <Markdown compact>{row.back}</Markdown>
              </div>
            ) : null}
            <p className="mt-1 text-xs text-fg-muted">
              {CARD_KIND_LABELS[row.kind]}
              {row.topicTitle ? ` · ${row.topicTitle}` : ''}
            </p>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="mt-2 text-xs text-fg-muted">ve {more} kart daha</p> : null}
    </CardShell>
  );
}
