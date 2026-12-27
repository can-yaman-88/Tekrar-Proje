import { byTopic, CardLine, cardQuestion, percent, recallOf, useCardReviews, useCards } from '@entities/card';
import { useProfile } from '@entities/profile';
import { CardEditorDialog } from '@features/card-editor';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath, cardReviewPath, cardsPath } from '@shared/config';
import { addDays, useToday } from '@shared/lib/date';
import { Button, buttonStyles, Card, CardHeader } from '@shared/ui';
import { Layers, Play, Plus, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';

/** The topic's flashcards: how many, how well recalled, a session of just these, and new ones. */
export function TopicCardsCard({ topicId }: { topicId: string }) {
  const today = useToday();
  const cards = useCards();
  const profile = useProfile();
  const reviews = useCardReviews(addDays(today, -60));
  const [adding, setAdding] = useState(false);
  const [now] = useState(() => Date.now());

  const own = useMemo(() => (cards.data ?? []).filter((card) => card.topicId === topicId && card.status !== 'draft'), [cards.data, topicId]);
  const tally = useMemo(() => byTopic(reviews.data ?? []).get(topicId), [reviews.data, topicId]);
  const recall = tally ? recallOf(tally) : null;
  const due = own.filter((card) => card.status === 'active' && card.schedule.state > 0 && new Date(card.schedule.due).getTime() <= now).length;
  const fresh = own.filter((card) => card.status === 'active' && card.schedule.state === 0).length;

  return (
    <Card>
      <CardHeader
        icon={Layers}
        title="Kartlar"
        description={
          own.length === 0
            ? profile.data?.cardsFromMistakes
              ? 'Bu konunun kartı yok. Otomatik kart açık: hata defterinde doğrusunu yazdığın maddeler ve mini sınav yanlışların kendiliğinden karta dönüşür.'
              : 'Bu konunun kartı yok. Elle ekleyebilir ya da asistana çıkarttırabilirsin.'
            : `${own.length} kart${recall !== null ? ` · hatırlama ${percent(Math.round(recall * 100), 100)}` : ''}${due ? ` · ${due} tanesinin sırası geldi` : ''}${fresh ? ` · ${fresh} yeni` : ''}`
        }
      />
      {own.length > 0 ? (
        <ul className="space-y-1 px-4 pb-3">
          {own.slice(0, 4).map((card) => (
            <li key={card.id}>
              <Link to={cardsPath({ card: card.id })} className="line-clamp-1 text-xs text-fg-muted hover:text-primary">
                <CardLine>{cardQuestion(card)}</CardLine>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2 px-4 pb-4">
        {own.length > 0 ? (
          <Link to={cardReviewPath({ topic: topicId })} className={buttonStyles({ size: 'sm', variant: 'secondary' })}>
            <Play className="size-4" aria-hidden />
            Bu konunun kartları
          </Link>
        ) : null}
        <Button size="sm" variant="secondary" icon={Plus} onClick={() => setAdding(true)}>
          Kart ekle
        </Button>
        <Link
          to={assistantAskPath('K1 konusundan 12 kart çıkar: tanımlar, formüller ve takıldığım yerler.', { kind: 'topic', id: topicId }, { needs: 'files' })}
          className={buttonStyles({ size: 'sm', variant: 'ghost' })}
        >
          <Sparkles className="size-4" aria-hidden />
          Asistana çıkarttır
        </Link>
        <OutsideAiButton text="K1 konusundan 12 kart çıkar: tanımlar, formüller ve takıldığım yerler." refs={{ kind: 'topic', id: topicId }} needs="files" size="sm" variant="ghost" />
      </div>
      <CardEditorDialog open={adding} onClose={() => setAdding(false)} defaultTopicId={topicId} />
    </Card>
  );
}
