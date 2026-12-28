import { bySyllabusOrder } from '@domain/syllabus-order';
import { byTopic, recallOf, type RecallTally, useCardReviews, useCards } from '@entities/card';
import { useModuleOpen } from '@entities/profile';
import {
  accuracyLabel,
  isWeak,
  latestReviewByTopic,
  MASTERY_LABEL,
  masteryOf,
  useRecentReviews,
  useReviewRadar,
  type RadarTopic,
  type ReviewDigest,
  type TopicRowModel,
} from '@entities/topic';
import { addDays, diffInDays, formatRelativeDay, formatShortDate, localDateOf, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useCallback, useMemo } from 'react';

export interface RadarSection {
  key: 'due' | 'soon' | 'weak' | 'untouched';
  title: string;
  hint: string;
  data: TopicRowModel[];
}

/** "12 kart · hatırlama %84": the topic's flashcards, when it has any. */
interface CardDigest {
  cards: number;
  tally: RecallTally | undefined;
}

function cardsLabel(digest: CardDigest | undefined): string | null {
  if (!digest || digest.cards === 0) return null;
  const recall = digest.tally ? recallOf(digest.tally) : null;
  return `${digest.cards} kart${recall === null ? '' : ` · hatırlama %${Math.round(recall * 100)}`}`;
}

const toRowModel = (topic: RadarTopic, today: string, last: ReviewDigest | undefined, cards?: CardDigest): TopicRowModel => {
  const mastery = masteryOf(topic);
  const review =
    topic.nextReviewOn === null
      ? null
      : topic.nextReviewOn < today
        ? `Tekrar ${diffInDays(topic.nextReviewOn, today)} gün gecikti`
        : topic.nextReviewOn === today
          ? 'Tekrar zamanı bugün'
          : `Sıradaki tekrar ${formatShortDate(topic.nextReviewOn)} · ${diffInDays(today, topic.nextReviewOn)} gün`;
  const lastDay = last?.reviewedOn ?? (topic.lastReviewedAt ? localDateOf(topic.lastReviewedAt) : null);
  const lastReview =
    lastDay === null
      ? null
      : [
          `Son çalışma ${formatRelativeDay(lastDay, today)}`,
          last?.confidence ? `güven ${last.confidence}/5` : null,
          last ? accuracyLabel(last) : null,
        ]
          .filter(Boolean)
          .join(' · ');

  return {
    id: topic.id,
    title: `${topic.courseLabel} · ${topic.title}`,
    weekLabel: topic.weekNumber === null ? null : `${topic.weekNumber}. hafta`,
    mastery,
    masteryLabel: MASTERY_LABEL[mastery],
    reviewLabel: review,
    reviewIsDue: topic.nextReviewOn !== null && topic.nextReviewOn <= today,
    lastReviewLabel: lastReview,
    statsLabel: [topic.solvedProblems > 0 ? `${topic.solvedProblems} problem` : null, cardsLabel(cards)].filter(Boolean).join(' · ') || null,
    hasAdvancedMaterial: topic.hasAdvancedMaterial,
  };
};

/** What is fading: due reviews first, then what is coming, then the weak spots, then untouched. */
export function useReviewRadarPage() {
  const today = useToday();
  const query = useReviewRadar();
  const recent = useRecentReviews(useMemo(() => addDays(today, -180), [today]));
  const cardRows = useCards();
  const cardReviews = useCardReviews(useMemo(() => addDays(today, -60), [today]));
  const cardDigest = useMemo(() => {
    const tallies = byTopic(cardReviews.data ?? []);
    const map = new Map<string, CardDigest>();
    for (const card of cardRows.data ?? []) {
      if (!card.topicId || card.status !== 'active') continue;
      const entry = map.get(card.topicId) ?? { cards: 0, tally: tallies.get(card.topicId) };
      entry.cards++;
      map.set(card.topicId, entry);
    }
    return map;
  }, [cardRows.data, cardReviews.data]);

  // With Aralıklı tekrar turned off no date is shown: the page is about what is weak, not what is due.
  const reviewsOpen = useModuleOpen('spaced_review');
  const topics = useMemo(
    () => (query.data ?? []).map((topic) => (reviewsOpen ? topic : { ...topic, nextReviewOn: null })),
    [query.data, reviewsOpen],
  );
  // A review day is set only by finishing the topic: shown or not, it was studied.
  const scheduled = useMemo(() => new Set((query.data ?? []).flatMap((topic) => (topic.nextReviewOn === null ? [] : [topic.id]))), [query.data]);

  const sections = useMemo<RadarSection[]>(() => {
    const latest = latestReviewByTopic(recent.data ?? []);
    const byCourseAndSyllabus = (a: RadarTopic, b: RadarTopic) =>
      a.courseLabel.localeCompare(b.courseLabel, 'tr') || bySyllabusOrder(a, b);

    const due = topics
      .filter((t) => t.nextReviewOn !== null && t.nextReviewOn <= today)
      .sort((a, b) => (a.nextReviewOn ?? '').localeCompare(b.nextReviewOn ?? '') || byCourseAndSyllabus(a, b));
    const soon = topics
      .filter((t) => t.nextReviewOn !== null && t.nextReviewOn > today && diffInDays(today, t.nextReviewOn) <= 7)
      .sort((a, b) => (a.nextReviewOn ?? '').localeCompare(b.nextReviewOn ?? '') || byCourseAndSyllabus(a, b));
    const dueIds = new Set([...due, ...soon].map((t) => t.id));
    const weak = topics
      .filter((t) => isWeak(t) && !dueIds.has(t.id))
      .sort((a, b) => a.easeFactor - b.easeFactor || byCourseAndSyllabus(a, b));
    const untouched = topics
      .filter((t) => !scheduled.has(t.id) && t.lastReviewedAt === null && !isWeak(t))
      .sort(byCourseAndSyllabus);

    return [
      {
        key: 'due' as const,
        title: 'Tekrar zamanı gelenler',
        hint: 'Aralıklı tekrar takvimine göre şimdi bakılması gerekenler.',
        data: due.map((topic) => toRowModel(topic, today, latest.get(topic.id), cardDigest.get(topic.id))),
      },
      {
        key: 'soon' as const,
        title: 'Bu hafta sırada',
        hint: 'Önümüzdeki yedi günde tekrar zamanı gelecek konular.',
        data: soon.map((topic) => toRowModel(topic, today, latest.get(topic.id), cardDigest.get(topic.id))),
      },
      {
        key: 'weak' as const,
        title: 'Zayıflayanlar',
        hint: 'Takıldığın ya da tekrar aralığı kısalan konular; plan bunlara öncelik verir.',
        data: weak.map((topic) => toRowModel(topic, today, latest.get(topic.id), cardDigest.get(topic.id))),
      },
      {
        key: 'untouched' as const,
        title: 'Hiç çalışılmamışlar',
        hint: 'Döngüye henüz girmemiş konular (izlence sırasıyla).',
        data: untouched.map((topic) => toRowModel(topic, today, latest.get(topic.id), cardDigest.get(topic.id))),
      },
    ];
  }, [recent.data, topics, scheduled, today, cardDigest]);

  const { refetch: refetchRadar } = query;
  const { refetch: refetchRecent } = recent;
  const retry = useCallback(() => {
    void refetchRadar();
    void refetchRecent();
  }, [refetchRadar, refetchRecent]);


  return {
    isLoading: query.isPending && query.data === undefined,
    error: query.data === undefined && query.isError ? describeError(query.error) : null,
    retry,
    isEmpty: topics.length === 0,
    sections: reviewsOpen ? sections : sections.filter((section) => section.key === 'weak' || section.key === 'untouched'),
    reviewsOpen,
    dueCount: sections.find((s) => s.key === 'due')?.data.length ?? 0,
  };
}
