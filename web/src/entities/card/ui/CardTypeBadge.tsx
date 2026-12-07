import { CARD_TYPE_LABELS, type CardType } from '@contracts/cards.contract';
import { Badge, type BadgeTone } from '@shared/ui';

const TONE: Record<CardType, BadgeTone> = {
  first_step: 'primary',
  cloze_boundary: 'warning',
  sanity_check: 'success',
  trap_correction: 'danger',
  quiz_variant: 'primary',
  situation_action: 'primary',
};

/** "İlk Adım", "Tuzak"…: what an engineering card asks. Nothing for a plain card. */
export function CardTypeBadge({ type }: { type: CardType | null }) {
  if (!type) return null;
  return <Badge tone={TONE[type]}>{CARD_TYPE_LABELS[type]}</Badge>;
}
