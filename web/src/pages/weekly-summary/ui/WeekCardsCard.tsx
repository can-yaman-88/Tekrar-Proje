import type { IsoDate } from '@contracts/enums.contract';
import { percent, recallOf, tally, useCardReviews } from '@entities/card';
import { paths } from '@shared/config';
import { Card, CardHeader } from '@shared/ui';
import { Layers } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';

/** The week's flashcards: answers, recall on learned cards, new ones learned, days studied. */
export function WeekCardsCard({ weekStart, weekEnd }: { weekStart: IsoDate; weekEnd: IsoDate }) {
  const reviews = useCardReviews(weekStart);
  const week = useMemo(() => (reviews.data ?? []).filter((review) => review.reviewedOn <= weekEnd), [reviews.data, weekEnd]);
  if (!reviews.data || week.length === 0) return null;
  const total = tally(week);
  const recall = recallOf(total);
  const days = new Set(week.map((review) => review.reviewedOn)).size;
  return (
    <Card>
      <CardHeader
        icon={Layers}
        title="Kartlar"
        description="Kart çalışması günlük kapasitenden sayılmaz; burada ayrıca görünür."
        actions={
          <Link to={paths.cards} className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Kartlar'a git
          </Link>
        }
      />
      <dl className="grid grid-cols-2 gap-3 border-t border-border px-4 py-4 sm:grid-cols-4">
        {[
          { label: 'cevap', value: String(total.answers) },
          { label: 'hatırlama', value: recall === null ? '—' : percent(Math.round(recall * 100), 100) },
          { label: 'yeni öğrenilen', value: String(total.introduced) },
          { label: 'gün çalışıldı', value: `${days}/7` },
        ].map((stat) => (
          <div key={stat.label} className="text-center">
            <dd className="text-xl font-semibold text-fg tabular-nums">{stat.value}</dd>
            <dt className="text-xs text-fg-muted">{stat.label}</dt>
          </div>
        ))}
      </dl>
    </Card>
  );
}
