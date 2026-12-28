import { type CardDraftsCard, type MistakeProposalsCard, MistakeProposalsCardSchema } from '@contracts/assistant.contract';
import { type Profile, profileKeys } from '@entities/profile';
import type { AppModuleId } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { type ChatActions, ChatActionsContext } from '../../model/chatActions';
import { CardDraftsCardView } from './CardDraftsCardView';
import { MistakeProposalsCardView } from './MistakeProposalsCardView';

const actions = { busy: false, pendingCardOp: null } as unknown as ChatActions;

function draw(card: ReactNode, hiddenModules: readonly AppModuleId[]): string {
  const client = new QueryClient();
  client.setQueryData(profileKeys.me(), { hiddenModules } as unknown as Profile);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChatActionsContext value={actions}>{card}</ChatActionsContext>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const drafts: CardDraftsCard = {
  type: 'card_drafts',
  id: 'k1',
  status: 'draft',
  title: 'Taslak kartlar',
  cardIds: ['11111111-1111-4111-8111-111111111111'],
  cards: [],
};
const proposals: MistakeProposalsCard = MistakeProposalsCardSchema.parse({ type: 'mistake_proposals', id: 'h1', title: 'Defter önerisi', items: [] });

describe('bölüm kapanınca eski öneriler', () => {
  it('uygulanamaz, yalnız vazgeçilir; nereden açılacağı yazar', () => {
    const cards = draw(<CardDraftsCardView messageId="m1" card={drafts} />, ['cards']);
    expect(cards).not.toContain('Hepsini onayla');
    expect(cards).toContain('Vazgeç');
    expect(cards).toContain('“Kartlar” bölümü kapalı');

    const mistakes = draw(<MistakeProposalsCardView messageId="m1" card={proposals} />, ['notebook']);
    expect(mistakes).not.toContain('Seçilenleri uygula');
    expect(mistakes).toContain('Vazgeç');
    expect(mistakes).toContain('“Defter” bölümü kapalı');
  });

  it('açıkken eskisi gibi uygulanır', () => {
    expect(draw(<CardDraftsCardView messageId="m1" card={drafts} />, [])).toContain('Hepsini onayla');
    expect(draw(<MistakeProposalsCardView messageId="m1" card={proposals} />, [])).toContain('Seçilenleri uygula (0)');
  });
});
