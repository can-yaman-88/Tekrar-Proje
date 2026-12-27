import type { CardRating, CardRepairMode, CardReviewResult, RepairedCard } from '@contracts/cards.contract';
import { EXAM_BOOST_DAYS } from '@contracts/cards.contract';
import type { IsoDate } from '@contracts/enums.contract';
import type { ImageMask } from '@contracts/cards.contract';
import { restedTopicIds } from '@domain/card-day';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type CardEdit, cardRepository, type NewCard } from '../data/card.repository';
import type { Card, CardReview, CardSchedule } from '../domain/card';

export const cardKeys = {
  all: ['cards'] as const,
  list: () => [...cardKeys.all, 'list'] as const,
  reviews: (from: IsoDate) => [...cardKeys.all, 'reviews', from] as const,
  reviewsRoot: () => [...cardKeys.all, 'reviews'] as const,
  topicOptions: () => [...cardKeys.all, 'topic-options'] as const,
  boosts: (today: IsoDate, examId: string | null) => [...cardKeys.all, 'boosts', today, examId] as const,
  rested: (today: IsoDate) => [...cardKeys.all, 'rested', today] as const,
  /** Under the mistake book's own key: an entry written or corrected anywhere refreshes it. */
  pendingMistakes: () => ['topic-mistakes', 'card-pending'] as const,
};

/** Signed photo addresses live outside `cards`: a card change need not fetch them again. */
export const cardImageKeys = { url: (path: string) => ['card-images', path] as const };

/** Every card the student has, drafts and suspended ones included. */
export function useCards() {
  return useQuery({ queryKey: cardKeys.list(), queryFn: () => cardRepository.listAll(), staleTime: 30_000 });
}

export function useCardReviews(from: IsoDate) {
  return useQuery({ queryKey: cardKeys.reviews(from), queryFn: () => cardRepository.reviewsSince(from), staleTime: 30_000 });
}

export function useCardTopicOptions() {
  return useQuery({ queryKey: cardKeys.topicOptions(), queryFn: () => cardRepository.topicOptions(), staleTime: 5 * 60_000 });
}

/** Exams within a week and their topics — and the exam a session is about, however far. */
export function useExamBoosts(today: IsoDate, examId: string | null = null) {
  return useQuery({
    queryKey: cardKeys.boosts(today, examId),
    queryFn: () => cardRepository.examBoosts(today, EXAM_BOOST_DAYS, examId),
    staleTime: 10 * 60_000,
  });
}

/**
 * Topics resting from their cards today: their Feynman page or quiz went very
 * well today (≥ 90 % right or confidence ≥ 4). Their due cards wait for
 * tomorrow; a read that fails rests nothing.
 */
export function useRestedTopics(today: IsoDate) {
  return useQuery({
    queryKey: cardKeys.rested(today),
    queryFn: async () => restedTopicIds(await cardRepository.finishedToday(today).catch(() => [])),
    staleTime: 60_000,
  });
}

/** Mistake-book entries waiting for the card writer ("Otomatik kart"). */
export function usePendingMistakeCards(enabled: boolean) {
  return useQuery({
    queryKey: cardKeys.pendingMistakes(),
    queryFn: () => cardRepository.pendingMistakeCards(),
    enabled,
    staleTime: 30_000,
  });
}

export function useCardImageUrl(path: string | null) {
  return useQuery({
    queryKey: cardImageKeys.url(path ?? 'none'),
    queryFn: () => cardRepository.imageUrl(path ?? ''),
    enabled: path !== null,
    staleTime: 50 * 60_000,
  });
}

export interface RecordReviewVariables {
  card: Card;
  rating: CardRating;
  after: CardSchedule;
  reviewedOn: IsoDate;
  durationMs: number | null;
}

/**
 * One answer. The card takes its new schedule on screen at once; the answer
 * joins the history kept in memory, so the day's counts follow without a
 * reload. What else it changed (a topic brought forward) is the caller's.
 */
export function useRecordCardReview() {
  const queryClient = useQueryClient();
  return useMutation<CardReviewResult, Error, RecordReviewVariables, { previous: Card[] | undefined }>({
    mutationKey: [...cardKeys.all, 'record'],
    // Answers reach the server in the order they were given.
    scope: { id: 'card-reviews' },
    networkMode: 'always',
    mutationFn: ({ card, rating, after, reviewedOn, durationMs }) =>
      cardRepository.record({ cardId: card.id, rating, reviewedOn, after, durationMs, expectedReps: card.schedule.reps }),
    onMutate: async ({ card, after }) => {
      await queryClient.cancelQueries({ queryKey: cardKeys.list() });
      const previous = queryClient.getQueryData<Card[]>(cardKeys.list());
      if (previous) {
        queryClient.setQueryData<Card[]>(
          cardKeys.list(),
          previous.map((row) => (row.id === card.id ? { ...row, schedule: after } : row)),
        );
      }
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(cardKeys.list(), context.previous);
      void queryClient.invalidateQueries({ queryKey: cardKeys.all });
    },
    onSuccess: (result, { card, rating, reviewedOn, durationMs }) => {
      // The server counts lapses; the screen takes its count.
      if (result.lapses !== null) {
        const lapses = result.lapses;
        queryClient.setQueryData<Card[]>(cardKeys.list(), (rows) =>
          rows?.map((row) => (row.id === card.id ? { ...row, schedule: { ...row.schedule, lapses } } : row)),
        );
      }
      const review: CardReview = {
        cardId: card.id,
        topicId: card.topicId,
        rating,
        reviewedOn,
        reviewedAt: new Date().toISOString(),
        durationMs,
        stateBefore: card.schedule.state,
      };
      for (const [key, data] of queryClient.getQueriesData<CardReview[]>({ queryKey: cardKeys.reviewsRoot() })) {
        const from = key[2];
        if (data && typeof from === 'string' && from <= reviewedOn) queryClient.setQueryData<CardReview[]>(key, [...data, review]);
      }
    },
  });
}

/** "Geri al": the newest answer of a card taken back. */
export function useUndoCardReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...cardKeys.all, 'undo'],
    scope: { id: 'card-reviews' },
    networkMode: 'always',
    mutationFn: (reviewId: string) => cardRepository.undo(reviewId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

function useCardWrite<TVariables, TResult = void>(name: string, mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...cardKeys.all, name],
    scope: { id: 'card-writes' },
    networkMode: 'always',
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

export const useCreateCards = () => useCardWrite('create', (input: NewCard) => cardRepository.create(input));
export const useUpdateCard = () => useCardWrite('update', ({ id, edit }: { id: string; edit: CardEdit }) => cardRepository.update(id, edit));
export const useSaveCloze = () =>
  useCardWrite(
    'save-cloze',
    ({
      siblings,
      text,
      topicId,
      extra,
      cardType,
    }: {
      siblings: Card[];
      text: string;
      topicId: string | null;
      extra: string | null;
      cardType?: 'cloze_boundary' | null;
    }) => cardRepository.saveCloze(siblings, text, topicId, extra, cardType),
  );
export const useSavePhoto = () =>
  useCardWrite(
    'save-photo',
    ({ ids, title, masks, topicId, extra }: { ids: string[]; title: string; masks: ImageMask[]; topicId: string | null; extra: string | null }) =>
      cardRepository.savePhoto(ids, title, masks, topicId, extra),
  );
export const useSetCardStatus = () =>
  useCardWrite('status', ({ ids, status }: { ids: readonly string[]; status: 'active' | 'suspended' }) => cardRepository.setStatus(ids, status));
export const useDeleteCards = () => useCardWrite('delete', (ids: readonly string[]) => cardRepository.remove(ids));
export const useResetCards = () => useCardWrite('reset', (ids: readonly string[]) => cardRepository.reset(ids));
export const useDeleteMistakeCards = () => useCardWrite<undefined, number>('delete-mistake-cards', () => cardRepository.removeFromMistakes());

/** "Bu kart kötü" → rewrite or split: the model's proposal, nothing saved yet. */
export function useRepairPreview() {
  return useMutation({
    mutationKey: [...cardKeys.all, 'repair-preview'],
    mutationFn: ({ cardId, mode }: { cardId: string; mode: CardRepairMode }) => cardRepository.repair(cardId, mode),
  });
}

/** The proposal saved: the card in place (fresh schedule), a split's second card added. */
export const useReplaceCard = () =>
  useCardWrite('replace', ({ cardId, cards }: { cardId: string; cards: readonly RepairedCard[] }) => cardRepository.replace(cardId, cards));

/** Mistake-book entries written as cards — the ones named, or the waiting ones. */
export function useWriteMistakeCards({ background = false }: { background?: boolean } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...cardKeys.all, 'write-mistakes'],
    meta: { background },
    scope: { id: 'mistake-cards' },
    mutationFn: (mistakeIds?: readonly string[]) => cardRepository.writeMistakeCards(mistakeIds),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: cardKeys.all });
      // The entries' marks changed too (card_eligible).
      void queryClient.invalidateQueries({ queryKey: ['topic-mistakes'] });
    },
  });
}
