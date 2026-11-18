import type { RepairedCard } from '@contracts/cards.contract';
import type { Card } from './card';
import { newSchedule } from './fsrs';

/**
 * A card as replace_card left it: the repaired words on the old card's place
 * (topic, source, links), a fresh schedule, a cloze of its own. `id` is the
 * old card's for the first, the added one's for a split's second.
 */
export function repairedCard(base: Card, repaired: RepairedCard, id: string, now: Date): Card {
  return {
    ...base,
    id,
    kind: repaired.kind,
    cardType: repaired.cardType,
    front: repaired.front,
    back: repaired.back,
    extra: repaired.extra,
    clozeIndex: repaired.kind === 'cloze' ? 1 : null,
    groupId: null,
    imagePath: null,
    imageMasks: null,
    maskIndex: null,
    status: base.status === 'draft' ? 'draft' : 'active',
    schedule: newSchedule(now),
  };
}
