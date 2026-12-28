import { blankCount, type Note } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { Button, Card, CardHeader } from '@shared/ui';
import { Eye, EyeOff, GraduationCap, Layers } from 'lucide-react';
import { useClozeCardsFromNote } from '../model/useClozeCards';

export interface SelfTestCardProps {
  note: Note;
  body: string;
  /** Every blank of the reading view open at once. */
  allShown: boolean;
  onToggleAll: () => void;
}

/**
 * "Kendini sına": the note's {{blanks}} hidden in the reading view, opened
 * one by one or all at once, and turned into cloze cards in one go. Selected
 * text goes to Kartlar or the mistake book from the bar above it.
 */
export function SelfTestCard({ note, body, allShown, onToggleAll }: SelfTestCardProps) {
  const blanks = blankCount(body);
  const cards = useClozeCardsFromNote(note, body);
  const cardsOpen = useModuleOpen('cards');
  const bookOpen = useModuleOpen('notebook');
  const fromSelection = [cardsOpen ? '“Karta çevir”' : null, bookOpen ? '“Hata defterine gönder”' : null].filter(Boolean).join(' ve ');
  return (
    <Card>
      <CardHeader
        icon={GraduationCap}
        title="Kendini sına"
        description={
          blanks > 0
            ? `${blanks} boşluk okuma görünümünde gizli: tıklayınca açılır.`
            : `Bir yeri {{…}} içine al: okurken gizlenir, tıklayınca açılır.${fromSelection ? ` Metin seçince ${fromSelection} çıkar.` : ''}`
        }
      />
      {blanks > 0 ? (
        <div className="grid gap-2 px-4 pb-4">
          <Button variant="secondary" icon={allShown ? EyeOff : Eye} onClick={onToggleAll} className="justify-start">
            {allShown ? 'Boşlukları gizle' : 'Boşlukların hepsini göster'}
          </Button>
          {cardsOpen ? (
            <Button variant="secondary" icon={Layers} onClick={cards.run} loading={cards.busy} disabled={cards.pending === 0} className="justify-start">
              {cards.pending > 0 ? `Boşluklardan kart yap (${cards.pending})` : 'Boşlukların kartları hazır'}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
