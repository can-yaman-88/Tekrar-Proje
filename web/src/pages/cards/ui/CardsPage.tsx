import { CardEditorDialog } from '@features/card-editor';
import { CardRepairDialog } from '@features/card-review';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath, cardReviewPath } from '@shared/config';
import { Button, buttonStyles, ErrorState, Page } from '@shared/ui';
import { Play, Plus, Sparkles } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { useCardsPage } from '../model/useCardsPage';
import { CardBrowser } from './CardBrowser';
import { DraftsPanel, LeechPanel } from './CardPanels';
import { CardsOverview } from './CardsOverview';

/**
 * Kartlar: flashcards on the FSRS schedule. They come from the mistake book
 * (when its switch is on, written by a model as traps and boundary cards),
 * from quiz questions answered wrong (their open-ended twins), from the
 * assistant (as drafts) and by hand. Studying them takes nothing from the
 * day's capacity.
 */
export function CardsPage() {
  const vm = useCardsPage();
  const { openCardId, editing, openEditor } = vm;

  // A card named in the address (an assistant citation) opens once the cards are here.
  useEffect(() => {
    if (!openCardId || editing) return;
    const card = vm.all.find((row) => row.id === openCardId);
    if (card) openEditor(card);
  }, [openCardId, editing, openEditor, vm.all]);

  return (
    <Page
      title="Kartlar"
      description="Hata defterinden, mini sınav yanlışlarından, asistandan ve elle gelen kartlar — FSRS ile, unutmadan hemen önce sorulur."
      width="wide"
      actions={
        <>
          <Link
            to={assistantAskPath('Bir konudan kart çıkar: tanımlar, formüller ve takıldığım yerler. Hangi konu olduğunu sor.', undefined, { needs: 'files' })}
            className={buttonStyles({ variant: 'ghost' })}
          >
            <Sparkles className="size-4" aria-hidden />
            Asistana çıkarttır
          </Link>
          <OutsideAiButton text="Bir konudan kart çıkar: tanımlar, formüller ve takıldığım yerler. Hangi konu olduğunu sor." needs="files" variant="ghost" />
          <Button variant="secondary" icon={Plus} onClick={() => openEditor(null)}>
            Kart ekle
          </Button>
          <Link to={cardReviewPath()} className={buttonStyles({ variant: 'secondary' })}>
            <Play className="size-4" aria-hidden />
            Çalış
          </Link>
        </>
      }
    >
      {vm.error ? (
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : (
        <div className="space-y-3">
          <CardsOverview vm={vm} />
          <DraftsPanel vm={vm} />
          <LeechPanel vm={vm} />
          <CardBrowser vm={vm} />
        </div>
      )}
      <CardEditorDialog open={editing !== null} onClose={vm.closeEditor} card={editing?.card ?? null} defaultTopicId={editing?.topicId ?? null} />
      <CardRepairDialog request={vm.repairing} onClose={vm.closeRepair} />
    </Page>
  );
}
