import { CARD_RATING_LABELS, type CardRating, DEFAULT_NEW_PER_DAY, LEECH_LAPSES } from '@contracts/cards.contract';
import {
  buildQueue,
  type Card,
  type CardFilter,
  type CardSchedule,
  introducedOn,
  intervalLabel,
  lapsesAfter,
  LEARN_AHEAD_MS,
  previewSchedule,
  queueMinutes,
  type QueueItem,
  useCardReviews,
  useCards,
  useExamBoosts,
  useRecordCardReview,
  useRestedTopics,
  useUndoCardReview,
} from '@entities/card';
import { useProfile } from '@entities/profile';
import { topicKeys } from '@entities/topic';
import { taskKeys } from '@entities/task';
import { useResolveMistake } from '@entities/topic-mistake';
import { addDays, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

/** An answer taking longer than this was a pause, not thinking: it is not timed. */
const MAX_TIMED_MS = 3 * 60_000;
const RATINGS: readonly CardRating[] = [1, 2, 3, 4];

export interface AnsweredCard {
  card: Card;
  rating: CardRating;
  reviewId: string | null;
}

export interface MistakePrompt {
  mistakeId: string;
  front: string;
}

/** A card just failed for the third time (or more): worth rewriting, splitting or dropping. */
export interface LeechPrompt {
  card: Card;
  lapses: number;
}

export interface RatingOption {
  rating: CardRating;
  label: string;
  interval: string;
}

export type SessionPhase = 'loading' | 'error' | 'empty' | 'studying' | 'done';

/**
 * A study session. The queue is drawn once, when everything it needs has
 * arrived, and then only shrinks — and grows by the cards answered "Tekrar"
 * that come back once their step is up. The rating buttons show where each
 * answer would send the card; the tapped one writes exactly that.
 */
export function useReviewSession(filter: CardFilter) {
  const today = useToday();
  const queryClient = useQueryClient();
  const cards = useCards();
  const history = useCardReviews(addDays(today, -30));
  const profile = useProfile();
  const boosts = useExamBoosts(today, filter.examId ?? null);
  const rested = useRestedTopics(today);
  const record = useRecordCardReview();
  const undo = useUndoCardReview();
  const resolve = useResolveMistake();

  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  /** The four schedules the buttons offer, and when they were worked out. */
  const [preview, setPreview] = useState<{ at: number; schedules: Record<CardRating, CardSchedule> } | null>(null);
  const [answered, setAnswered] = useState<AnsweredCard[]>([]);
  const [mistakePrompt, setMistakePrompt] = useState<MistakePrompt | null>(null);
  const [leechPrompt, setLeechPrompt] = useState<LeechPrompt | null>(null);
  const [startedAt] = useState(() => Date.now());
  /** The session's clock: moved on each answer, and when a learning step comes up. */
  const [clock, setClock] = useState(startedAt);
  const [shownAt, setShownAt] = useState(startedAt);

  const ready =
    cards.data !== undefined && history.data !== undefined && profile.data !== undefined && boosts.data !== undefined && rested.data !== undefined;

  // The queue is drawn once, when everything it needs is here.
  if (queue === null && ready) {
    setQueue(
      buildQueue({
        cards: cards.data ?? [],
        now: new Date(startedAt),
        today,
        newPerDay: profile.data?.cardNewPerDay ?? DEFAULT_NEW_PER_DAY,
        introducedToday: introducedOn(history.data ?? [], today),
        boosts: boosts.data ?? [],
        filter,
        rested: rested.data,
      }).items,
    );
  }

  // A card coming back within the session: its step is up, or nothing else is left.
  const current = useMemo(() => {
    if (!queue || queue.length === 0) return null;
    const due = queue.find((item) => item.reason !== 'learning' || new Date(item.card.schedule.due).getTime() <= clock);
    return due ?? queue[0] ?? null;
  }, [queue, clock]);

  // A learning card waiting for its step: look again when it is up.
  useEffect(() => {
    if (!current || current.reason !== 'learning') return;
    const wait = new Date(current.card.schedule.due).getTime() - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.min(wait, 60_000) + 50);
    return () => clearTimeout(timer);
  }, [current]);

  const reveal = useCallback(() => {
    if (!current || revealed) return;
    const at = Date.now();
    setPreview({ at, schedules: previewSchedule(current.card.schedule, new Date(at)) });
    setRevealed(true);
  }, [current, revealed]);

  const answer = useCallback(
    (rating: CardRating) => {
      if (!current || !revealed || !preview || record.isPending) return;
      const { card } = current;
      // Lapses are the server's to count (once a day, not on a new card's first day); the screen follows its rule.
      const failedToday = (history.data ?? []).some((review) => review.cardId === card.id && review.reviewedOn === today && review.rating === 1);
      const after = { ...preview.schedules[rating], lapses: lapsesAfter(card, rating, failedToday) };
      const now = Date.now();
      const spent = now - shownAt;
      const entry: AnsweredCard = { card, rating, reviewId: null };
      setAnswered((list) => [...list, entry]);
      record.mutate(
        { card, rating, after, reviewedOn: today, durationMs: spent > 0 && spent < MAX_TIMED_MS ? spent : null },
        {
          onSuccess: (result) => {
            setAnswered((list) => list.map((item) => (item === entry ? { ...item, reviewId: result.review_id } : item)));
            if (result.topic_pulled) {
              showToast(`${card.topicTitle ?? 'Bu konu'}: kartları sık unutuluyor; konunun tekrarı yarına alındı.`, 'info');
              void queryClient.invalidateQueries({ queryKey: topicKeys.all });
              void queryClient.invalidateQueries({ queryKey: taskKeys.all });
            }
            if (result.mistake_ready && result.mistake_id) setMistakePrompt({ mistakeId: result.mistake_id, front: card.front });
            const lapses = result.lapses ?? after.lapses;
            if (result.lapsed && lapses >= LEECH_LAPSES) {
              setLeechPrompt({ card: { ...card, schedule: { ...after, lapses } }, lapses });
            }
          },
          onError: (error) => {
            setAnswered((list) => list.filter((item) => item !== entry));
            showToast(describeError(error).message, 'danger');
          },
        },
      );
      // The card leaves the queue; a short step brings it back within the session.
      const backSoon = (after.state === 1 || after.state === 3) && new Date(after.due).getTime() - now <= LEARN_AHEAD_MS;
      setQueue((items) => {
        const rest = (items ?? []).filter((item) => item.card.id !== card.id);
        return backSoon ? [...rest, { card: { ...card, schedule: after }, reason: 'learning', exam: current.exam }] : rest;
      });
      setRevealed(false);
      setPreview(null);
      setShownAt(now);
      setClock(now);
    },
    [current, revealed, preview, record, today, queryClient, shownAt, history.data],
  );

  /** A card deleted mid-session: it leaves the queue (and any prompt about it). */
  const dropCard = useCallback((cardId: string) => {
    setQueue((items) => (items ?? []).filter((item) => item.card.id !== cardId));
    setLeechPrompt((prompt) => (prompt?.card.id === cardId ? null : prompt));
    if (current?.card.id === cardId) {
      setRevealed(false);
      setPreview(null);
      setShownAt(Date.now());
    }
  }, [current]);

  /**
   * A card rewritten or split: its new version(s) are asked next, as new
   * cards — the student studies the better question now.
   */
  const replaceCard = useCallback((cardId: string, replacements: readonly Card[]) => {
    setQueue((items) => [
      ...replacements.map((card): QueueItem => ({ card, reason: 'new', exam: null })),
      ...(items ?? []).filter((item) => item.card.id !== cardId && !replacements.some((card) => card.id === item.card.id)),
    ]);
    setLeechPrompt((prompt) => (prompt?.card.id === cardId ? null : prompt));
    setRevealed(false);
    setPreview(null);
    const now = Date.now();
    setShownAt(now);
    setClock(now);
  }, []);

  /** "Geri al": the last answer taken back, its card asked again. */
  const undoLast = useCallback(() => {
    const last = answered.at(-1);
    if (!last || !last.reviewId || undo.isPending) return;
    undo.mutate(last.reviewId, {
      onSuccess: () => {
        setAnswered((list) => list.slice(0, -1));
        setQueue((items) => [{ card: last.card, reason: 'review', exam: null }, ...(items ?? []).filter((item) => item.card.id !== last.card.id)]);
        setRevealed(false);
        setPreview(null);
        setShownAt(Date.now());
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [answered, undo]);

  const resolveMistake = useCallback(() => {
    if (!mistakePrompt) return;
    resolve.mutate(
      { mistakeId: mistakePrompt.mistakeId, at: new Date().toISOString() },
      {
        onSuccess: () => showToast('Hata defterinde kapatıldı. Kart tekrar etmeye devam eder.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
    setMistakePrompt(null);
  }, [mistakePrompt, resolve]);

  const ratingOptions: RatingOption[] = useMemo(
    () =>
      preview
        ? RATINGS.map((rating) => ({
            rating,
            label: CARD_RATING_LABELS[rating],
            interval: intervalLabel(new Date(preview.schedules[rating].due).getTime() - preview.at),
          }))
        : [],
    [preview],
  );

  const remaining = useMemo(() => {
    const items = queue ?? [];
    return {
      new: items.filter((item) => item.reason === 'new').length,
      learning: items.filter((item) => item.reason === 'learning').length,
      review: items.filter((item) => item.reason === 'review' || item.reason === 'exam').length,
    };
  }, [queue]);

  const summary = useMemo(() => {
    const learned = answered.filter((item) => item.card.schedule.state >= 2);
    return {
      answers: answered.length,
      cards: new Set(answered.map((item) => item.card.id)).size,
      learned: learned.length,
      recalled: learned.filter((item) => item.rating >= 2).length,
      minutes: Math.max(1, Math.round((clock - startedAt) / 60_000)),
    };
  }, [answered, clock, startedAt]);

  const error = cards.error ?? history.error ?? profile.error ?? boosts.error ?? rested.error ?? null;
  const phase: SessionPhase = error
    ? 'error'
    : queue === null
      ? 'loading'
      : current
        ? 'studying'
        : answered.length > 0
          ? 'done'
          : 'empty';

  return {
    phase,
    error: error ? describeError(error) : null,
    retry: () => {
      void cards.refetch();
      void history.refetch();
      void profile.refetch();
      void boosts.refetch();
      void rested.refetch();
    },
    current,
    revealed,
    reveal,
    answer,
    ratingOptions,
    canUndo: answered.length > 0 && answered.at(-1)?.reviewId !== null && !undo.isPending,
    undoLast,
    remaining,
    total: (queue?.length ?? 0) + answered.length,
    done: answered.length,
    summary,
    mistakePrompt,
    resolveMistake,
    dismissMistake: () => setMistakePrompt(null),
    // The prompt about the card on screen is its own banner, not a second one.
    leechPrompt: leechPrompt && leechPrompt.card.id !== current?.card.id ? leechPrompt : null,
    dismissLeech: () => setLeechPrompt(null),
    dropCard,
    replaceCard,
    /** "~3 dk" left, by rule (35 s for a method or a twin, 20 s for the rest). */
    minutesLeft: queueMinutes(queue ?? []),
    allCards: cards.data ?? [],
  };
}

export type ReviewSession = ReturnType<typeof useReviewSession>;
