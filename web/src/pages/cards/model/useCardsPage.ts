import { type CardKind, DEFAULT_NEW_PER_DAY } from '@contracts/cards.contract';
import {
  buildQueue,
  byDay,
  type Card,
  cardSearchText,
  introducedOn,
  isLeech,
  queueMinutes,
  recallOf,
  streak,
  tally,
  useCardReviews,
  useCards,
  useDeleteCards,
  useDeleteMistakeCards,
  useExamBoosts,
  useResetCards,
  useRestedTopics,
  useSetCardStatus,
} from '@entities/card';
import type { CardRepairRequest } from '@features/card-review';
import { useProfile, useSetCardNewPerDay, useSetCardsFromMistakes } from '@entities/profile';
import { cardAskPath } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { addDays, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

export type StatusFilter = 'active' | 'suspended' | 'all';
export type KindFilter = 'all' | CardKind;
export type CardSort = 'new' | 'due' | 'lapses';

const PAGE = 40;

export function useCardsPage() {
  const today = useToday();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const cards = useCards();
  const reviews = useCardReviews(addDays(today, -60));
  const profile = useProfile();
  const boosts = useExamBoosts(today);
  const rested = useRestedTopics(today);
  const setNewPerDay = useSetCardNewPerDay();
  const setFromMistakes = useSetCardsFromMistakes();
  const removeMistakeCards = useDeleteMistakeCards();
  const setStatus = useSetCardStatus();
  const remove = useDeleteCards();
  const reset = useResetCards();

  const [query, setQuery] = useState('');
  const [courseId, setCourseId] = useState<string | null>(null);
  const [status, setStatusFilter] = useState<StatusFilter>('active');
  const [kind, setKind] = useState<KindFilter>('all');
  const [sort, setSort] = useState<CardSort>('new');
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<{ card: Card | null; topicId: string | null } | null>(null);
  const [repairing, setRepairing] = useState<CardRepairRequest | null>(null);

  const all = useMemo(() => cards.data ?? [], [cards.data]);
  const topicFilter = params.get('topic');
  const openCardId = params.get('card');

  const queue = useMemo(
    () =>
      cards.data && reviews.data && profile.data && boosts.data
        ? buildQueue({
            cards: all,
            now: new Date(),
            today,
            newPerDay: profile.data.cardNewPerDay ?? DEFAULT_NEW_PER_DAY,
            introducedToday: introducedOn(reviews.data, today),
            boosts: boosts.data,
            rested: rested.data,
          })
        : null,
    [all, cards.data, reviews.data, profile.data, boosts.data, rested.data, today],
  );

  const stats = useMemo(() => {
    const history = reviews.data ?? [];
    const last30 = history.filter((review) => review.reviewedOn >= addDays(today, -29));
    const total = tally(last30);
    return {
      recall: recallOf(total),
      answers30: total.answers,
      todayAnswers: history.filter((review) => review.reviewedOn === today).length,
      streak: streak(history, today),
      days: byDay(history, addDays(today, -13), today),
    };
  }, [reviews.data, today]);

  const drafts = useMemo(() => all.filter((card) => card.status === 'draft'), [all]);
  const leeches = useMemo(() => all.filter((card) => card.status === 'active' && isLeech(card)).sort((a, b) => b.schedule.lapses - a.schedule.lapses), [all]);
  const courses = useMemo(() => {
    const labels = new Map<string, string>();
    for (const card of all) if (card.courseId && card.courseLabel) labels.set(card.courseId, card.courseLabel);
    return [...labels].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'tr'));
  }, [all]);

  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('tr');
    const rows = all.filter(
      (card) =>
        card.status !== 'draft' &&
        (status === 'all' || card.status === status) &&
        (kind === 'all' || card.kind === kind) &&
        (!courseId || card.courseId === courseId) &&
        (!topicFilter || card.topicId === topicFilter) &&
        (!term || cardSearchText(card).includes(term)),
    );
    const due = (card: Card) => (card.schedule.state === 0 ? Number.MAX_SAFE_INTEGER : new Date(card.schedule.due).getTime());
    return rows.sort((a, b) =>
      sort === 'due' ? due(a) - due(b) : sort === 'lapses' ? b.schedule.lapses - a.schedule.lapses : b.createdAt.localeCompare(a.createdAt),
    );
  }, [all, query, status, kind, courseId, topicFilter, sort]);

  const report = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const removeCards = async (ids: readonly string[], what: string) => {
    if (ids.length === 0) return;
    const confirmed = await confirmAction({
      title: ids.length > 1 ? `${ids.length} ${what} silinsin mi?` : `${what[0]?.toLocaleUpperCase('tr')}${what.slice(1)} silinsin mi?`,
      message: 'Tekrar geçmişleri de silinir. Hata defterinden gelen kartlar, hata kaydı durduğu sürece yeniden oluşmaz.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (!confirmed) return;
    remove.mutate(ids, { onSuccess: () => showToast(`${ids.length} kart silindi.`, 'success'), onError: report });
    setSelected(new Set());
  };

  return {
    today,
    loading: cards.isPending,
    error: cards.isError ? describeError(cards.error) : null,
    retry: () => void cards.refetch(),
    all,
    queue,
    minutes: queue ? queueMinutes(queue.items) : 0,
    stats,
    boosts: (boosts.data ?? []).filter((boost) => queue?.items.some((item) => item.exam?.examId === boost.examId)),
    newPerDay: profile.data?.cardNewPerDay ?? DEFAULT_NEW_PER_DAY,
    setNewPerDay: (count: number) => setNewPerDay.mutate(count, { onError: report }),
    mistakes: {
      /** "Otomatik kart": whether new mistake-book entries and quiz wrong answers make cards; unknown until the profile is here. */
      enabled: profile.data?.cardsFromMistakes ?? null,
      saving: setFromMistakes.isPending,
      setEnabled: (on: boolean) =>
        setFromMistakes.mutate(on, {
          onSuccess: () =>
            showToast(
              on
                ? 'Otomatik kart açık: somut hata defteri maddeleri ve mini sınav yanlışları mühendislik kartı olacak.'
                : 'Otomatik kart kapalı: kartlar yalnızca sen istediğinde oluşacak.',
              'success',
            ),
          onError: report,
        }),
      /** Cards the mistake book made so far. */
      count: all.filter((card) => card.source === 'mistake').length,
      removing: removeMistakeCards.isPending,
      removeAll: async () => {
        const count = all.filter((card) => card.source === 'mistake').length;
        if (count === 0) return;
        const confirmed = await confirmAction({
          title: `Hata defterinden gelen ${count} kart silinsin mi?`,
          message: 'Kartlar ve tekrar geçmişleri silinir; hata defterindeki maddeler olduğu gibi kalır.',
          confirmLabel: 'Kartları sil',
          tone: 'danger',
        });
        if (!confirmed) return;
        removeMistakeCards.mutate(undefined, {
          onSuccess: (removed) => showToast(`${removed} kart silindi; hata defterin olduğu gibi duruyor.`, 'success'),
          onError: report,
        });
      },
    },
    drafts,
    showDrafts: params.get('drafts') === '1',
    approveDrafts: (ids: readonly string[]) =>
      setStatus.mutate(
        { ids, status: 'active' },
        { onSuccess: () => showToast(`${ids.length} kart onaylandı; tekrar sırasına girdi.`, 'success'), onError: report },
      ),
    deleteDrafts: (ids: readonly string[]) => void removeCards(ids, 'taslak kart'),
    leeches,
    askAbout: (card: Card) => navigate(cardAskPath(card.id)),
    /** "Bu kart kötü" from the page: the model rewrites or splits it; the dialog shows it first. */
    repairing,
    repairCard: (card: Card, mode: CardRepairRequest['mode']) => setRepairing({ card, mode }),
    closeRepair: () => setRepairing(null),
    filters: { query, setQuery, courseId, setCourseId, status, setStatus: setStatusFilter, kind, setKind, sort, setSort },
    topicFilter,
    clearTopicFilter: () => {
      const next = new URLSearchParams(params);
      next.delete('topic');
      setParams(next, { replace: true });
    },
    courses,
    filtered,
    visible: filtered.slice(0, shown),
    showMore: () => setShown((count) => count + PAGE),
    selected,
    toggle,
    selectAll: (ids: readonly string[]) => setSelected(new Set(ids)),
    clearSelection: () => setSelected(new Set()),
    suspend: (ids: readonly string[], on: boolean) =>
      setStatus.mutate(
        { ids, status: on ? 'suspended' : 'active' },
        { onSuccess: () => showToast(on ? 'Askıya alındı: sorulmaz, silinmez.' : 'Yeniden sorulacak.', 'success'), onError: report },
      ),
    resetCards: async (ids: readonly string[]) => {
      const confirmed = await confirmAction({
        title: 'Baştan öğrenilsin mi?',
        message: 'Kartlar yeni gibi olur ve yeniden öğrenilir. Geçmiş cevaplar istatistikte kalır.',
        confirmLabel: 'Baştan öğren',
      });
      if (confirmed) reset.mutate(ids, { onSuccess: (count) => showToast(`${count} kart baştan öğrenilecek.`, 'success'), onError: report });
    },
    removeCards: (ids: readonly string[]) => void removeCards(ids, 'kart'),
    editing,
    openEditor: (card: Card | null, topicId: string | null = topicFilter) => setEditing({ card, topicId }),
    closeEditor: () => {
      setEditing(null);
      if (openCardId) {
        const next = new URLSearchParams(params);
        next.delete('card');
        setParams(next, { replace: true });
      }
    },
    openCardId,
  };
}

export type CardsPageModel = ReturnType<typeof useCardsPage>;
