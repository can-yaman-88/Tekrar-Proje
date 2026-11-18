import { DEFAULT_NEW_PER_DAY } from '@contracts/cards.contract';
import { buildQueue, introducedOn, queueMinutes, useCardReviews, useCards, useExamBoosts, useRestedTopics } from '@entities/card';
import { useProfile } from '@entities/profile';
import { cardReviewPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { addDays, useToday } from '@shared/lib/date';
import { buttonStyles } from '@shared/ui';
import { CheckCheck, Layers, Moon, Play } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';

/**
 * "Kart Tekrarı · 5 kart · ~3 dk": the day's flashcards as a row of the
 * plan — beside the tasks, not in them (no capacity is taken). The time is a
 * rule (35 s for a method or a twin card, 20 s for the rest). Tapped, the
 * day's session starts; done, the row says so. A topic whose Feynman page or
 * quiz went very well today keeps its cards for tomorrow, and the row says
 * that too.
 */
export function TodayCards() {
  const today = useToday();
  const cards = useCards();
  const reviews = useCardReviews(addDays(today, -30));
  const profile = useProfile();
  const boosts = useExamBoosts(today);
  const rested = useRestedTopics(today);

  const queue = useMemo(
    () =>
      cards.data && reviews.data && profile.data && boosts.data && rested.data
        ? buildQueue({
            cards: cards.data,
            now: new Date(),
            today,
            newPerDay: profile.data.cardNewPerDay ?? DEFAULT_NEW_PER_DAY,
            introducedToday: introducedOn(reviews.data, today),
            boosts: boosts.data,
            rested: rested.data,
          })
        : null,
    [cards.data, reviews.data, profile.data, boosts.data, rested.data, today],
  );

  if (!queue || !cards.data) return null;
  const active = cards.data.some((card) => card.status === 'active');
  const drafts = cards.data.filter((card) => card.status === 'draft').length;
  const doneToday = new Set((reviews.data ?? []).filter((review) => review.reviewedOn === today).map((review) => review.cardId)).size;
  const count = queue.items.length;
  // Nothing due and nothing done: no row — unless drafts wait for a yes.
  if ((!active || (count === 0 && doneToday === 0 && queue.rested.cards === 0)) && drafts === 0) return null;

  const minutes = queueMinutes(queue.items);
  const restedTitles = queue.rested.topicIds
    .map((id) => cards.data?.find((card) => card.topicId === id)?.topicTitle)
    .filter((title): title is string => Boolean(title));
  const finished = count === 0 && doneToday > 0;

  return (
    <section
      aria-label="Kart tekrarı"
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 shadow-soft',
        finished ? 'border-success/30 bg-success-muted/40' : count > 0 ? 'border-primary/30 bg-surface' : 'border-border bg-surface',
      )}
    >
      <span
        className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', finished ? 'bg-success-muted text-success' : 'bg-primary-muted text-primary')}
        aria-hidden
      >
        {finished ? <CheckCheck className="size-5" /> : <Layers className="size-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('text-[15px] font-semibold', finished ? 'text-success' : 'text-fg')}>
          {count > 0 ? (
            <>
              Kart Tekrarı · {count} kart · ~{minutes} dk
            </>
          ) : finished ? (
            `Kart Tekrarı tamam · bugün ${doneToday} kart`
          ) : (
            'Kart Tekrarı · bugünlük kart yok'
          )}
        </p>
        <p className="text-xs text-fg-muted">
          {count > 0
            ? [
                `${queue.counts.review + queue.counts.exam} tekrar`,
                `${queue.counts.new} yeni`,
                queue.counts.learning ? `${queue.counts.learning} öğreniliyor` : null,
                'kapasiteden düşülmez',
              ]
                .filter(Boolean)
                .join(' · ')
            : finished
              ? 'Sıradaki kartlar takvimleri gelince burada.'
              : 'Kartların takvimi gelince burada görünür.'}
        </p>
        {queue.rested.cards > 0 ? (
          <p className="mt-1 flex items-start gap-1.5 text-xs text-fg-muted">
            <Moon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {restedTitles.length > 0 ? restedTitles.join(', ') : 'Bir konu'} bugün yüksek başarıyla çalışıldı: {queue.rested.cards} kartı
              yarına kaldı.
            </span>
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {drafts > 0 ? (
          <Link to={`${paths.cards}?drafts=1`} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
            {drafts} taslak onay bekliyor
          </Link>
        ) : null}
        {count > 0 ? (
          <Link to={cardReviewPath({ from: 'today' })} className={buttonStyles({ size: 'sm' })}>
            <Play className="size-4" aria-hidden />
            Başla
          </Link>
        ) : (
          <Link to={paths.cards} className={buttonStyles({ size: 'sm', variant: 'secondary' })}>
            Kartlar
          </Link>
        )}
      </div>
    </section>
  );
}
