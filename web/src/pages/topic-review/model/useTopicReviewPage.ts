import { isLoopFinished, loopStepsOf } from '@domain/study-loop';
import type { StudyStyle } from '@domain/study-style';
import { useModuleOpen, useStudyStyle } from '@entities/profile';
import { totalMinutes, useTopicStudyTime } from '@entities/study-time';
import { isOpen, TASK_STATUS_LABEL, taskLabelOf, useTopicTasks, type Task } from '@entities/task';
import {
  accuracyLabel,
  CONFIDENCE_LABEL,
  MASTERY_LABEL,
  masteryOf,
  memoryOf,
  qualityLabel,
  REVIEW_SOURCE_LABEL,
  useSetAdvancedMaterial,
  useTopic,
  useTopicReviews,
  type MasteryLevel,
  type MemoryState,
  type ReviewEvent,
  type ReviewTone,
} from '@entities/topic';
import { useTopicMistakeHistory } from '@entities/topic-mistake';
import { mistakeEntryModel, useMistakeActions } from '@features/mistake-book';
import { useLogReview } from '@features/review-cycle';
import { useTopicStudyCycle } from '@features/topic-study-cycle';
import {
  formatLongDate,
  formatMinutes,
  formatRelativeDay,
  formatShortDate,
  localDateOf,
  useToday,
} from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';

export interface HistoryRow {
  id: string;
  dateLabel: string;
  sourceLabel: string;
  verdict: string;
  tone: ReviewTone;
  /** "güven 4/5 · 8/10 doğru · Kafes — sınav" */
  detail: string | null;
  /** "aralık 1 → 6 gün · sıradaki 7 Eki" */
  change: string;
}

export interface TopicTaskRow {
  id: string;
  title: string;
  /** "Feynman · 3 Eki" or "Tamamlandı · 28 Eyl · güven 4/5" */
  meta: string;
  isDone: boolean;
  isLate: boolean;
}

const confidenceText = (confidence: number) =>
  `${confidence}/5 · ${CONFIDENCE_LABEL[confidence as 1 | 2 | 3 | 4 | 5] ?? ''}`.trim();

function historyRow(event: ReviewEvent): HistoryRow {
  const verdict = qualityLabel(event.quality);
  const detail = [
    event.confidence ? `güven ${event.confidence}/5` : null,
    accuracyLabel(event),
    event.taskTitle,
  ]
    .filter(Boolean)
    .join(' · ');
  const change = event.wasEarly
    ? `erken tekrar: aralık ${event.intervalAfter} gün olarak korundu`
    : event.quality < 3
      ? `aralık sıfırlandı → ${event.intervalAfter} gün`
      : `aralık ${event.intervalBefore} → ${event.intervalAfter} gün`;
  return {
    id: event.id,
    dateLabel: formatShortDate(event.reviewedOn),
    sourceLabel: REVIEW_SOURCE_LABEL[event.source],
    verdict: verdict.label,
    tone: verdict.tone,
    detail: detail === '' ? null : detail,
    change: event.nextReviewOn ? `${change} · sıradaki ${formatShortDate(event.nextReviewOn)}` : change,
  };
}

function taskRow(task: Task, today: string, studyStyle: StudyStyle): TopicTaskRow {
  if (isOpen(task)) {
    return {
      id: task.id,
      title: task.title,
      meta: `${taskLabelOf(task, studyStyle)} · ${formatShortDate(task.dueDate)} (${formatRelativeDay(task.dueDate, today)})`,
      isDone: false,
      isLate: task.dueDate < today,
    };
  }
  const finishedOn = task.completedAt ? localDateOf(task.completedAt) : task.dueDate;
  return {
    id: task.id,
    title: task.title,
    meta: [
      TASK_STATUS_LABEL[task.status],
      formatShortDate(finishedOn),
      task.confidenceLevel ? `güven ${task.confidenceLevel}/5` : null,
      task.correctCount !== null && task.completedCount > 0 ? `${task.correctCount}/${task.completedCount} doğru` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    isDone: task.status === 'completed',
    isLate: false,
  };
}

export function useTopicReviewPage(topicId: string) {
  const today = useToday();
  const topicQuery = useTopic(topicId);
  const reviewsQuery = useTopicReviews(topicId);
  const tasksQuery = useTopicTasks(topicId);
  const mistakesQuery = useTopicMistakeHistory(topicId);
  const studyQuery = useTopicStudyTime(topicId);
  const logReview = useLogReview();
  const studyCycle = useTopicStudyCycle();
  const advancedMaterial = useSetAdvancedMaterial();
  const mistakeActions = useMistakeActions();
  const [isRating, setRating] = useState(false);
  const [isAdding, setAdding] = useState(false);

  /** Off in Ayarlar: the page tells how the topic was studied, not when it is due. */
  const reviewsOpen = useModuleOpen('spaced_review');
  const studyStyle = useStudyStyle();
  const bookOpen = useModuleOpen('notebook');
  const cardsOpen = useModuleOpen('cards');

  const topic = topicQuery.data ?? null;
  const events = useMemo(() => reviewsQuery.data ?? [], [reviewsQuery.data]);
  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);

  const status = useMemo(() => {
    if (!topic) return null;
    const memory = memoryOf(topic, today);
    const latest = events[0];
    const lastDay = latest?.reviewedOn ?? (topic.lastReviewedAt ? localDateOf(topic.lastReviewedAt) : null);
    const lastConfidence = events.find((event) => event.confidence !== null)?.confidence ?? null;
    const lastAccuracy =
      events.map(accuracyLabel).find((label) => label !== null) ??
      (() => {
        const scored = tasks.find((task) => task.correctCount !== null && task.completedCount > 0);
        return scored ? `${scored.correctCount}/${scored.completedCount} doğru` : null;
      })();
    const mastery: MasteryLevel = masteryOf(topic);

    return {
      memory: memory.state as MemoryState,
      memoryLabel: memory.label,
      elapsed: memory.elapsed,
      elapsedPercent: Math.round(memory.elapsed * 100),
      mastery,
      masteryLabel: MASTERY_LABEL[mastery],
      nextLabel: topic.nextReviewOn
        ? `${formatLongDate(topic.nextReviewOn)} · ${formatRelativeDay(topic.nextReviewOn, today)}`
        : 'Henüz takvimde değil',
      isDue: topic.nextReviewOn !== null && topic.nextReviewOn <= today,
      lastLabel: lastDay ? `${formatLongDate(lastDay)} · ${formatRelativeDay(lastDay, today)}` : 'Henüz çalışılmadı',
      confidenceLabel: lastConfidence ? confidenceText(lastConfidence) : 'Puan verilmedi',
      accuracyLabel: lastAccuracy ?? 'Ölçülmedi',
      stats: [
        { label: 'Aralık', value: topic.nextReviewOn === null ? '—' : `${topic.intervalDays} gün` },
        { label: 'Başarılı tekrar', value: String(topic.repetitions) },
        { label: 'Kolaylık', value: topic.easeFactor.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
      ],
    };
  }, [events, tasks, today, topic]);

  const openReviewTask = tasks.find((task) => isOpen(task) && task.source === 'spaced_repetition' && task.dueDate <= today);
  const loopFinished = useMemo(
    () =>
      isLoopFinished(
        tasks.filter((task) => task.status === 'completed').flatMap((task) => loopStepsOf(task)),
        studyStyle,
        topic?.loopStyle ?? null,
      ),
    [studyStyle, tasks, topic?.loopStyle],
  );

  const { refetch: refetchTopic } = topicQuery;
  const { refetch: refetchReviews } = reviewsQuery;
  const { refetch: refetchTasks } = tasksQuery;
  const { refetch: refetchMistakes } = mistakesQuery;
  const { refetch: refetchStudy } = studyQuery;

  const retry = useCallback(() => {
    void refetchTopic();
    void refetchReviews();
    void refetchTasks();
    void refetchMistakes();
    void refetchStudy();
  }, [refetchMistakes, refetchReviews, refetchStudy, refetchTasks, refetchTopic]);


  const studyLabel = useMemo(() => {
    const entries = studyQuery.data ?? [];
    if (entries.length === 0) return studyQuery.isPending ? '…' : 'Ölçülmedi';
    const fromTimer = entries.filter((entry) => entry.source === 'timer').length;
    const latest = entries.reduce((max, entry) => (entry.startedAt > max ? entry.startedAt : max), '');
    return [
      formatMinutes(totalMinutes(entries)),
      fromTimer > 0 ? `${entries.length} oturum, ${fromTimer} tanesi Focus Timer’dan` : `${entries.length} oturum`,
      `son ${formatShortDate(localDateOf(latest))}`,
    ].join(' · ');
  }, [studyQuery.data, studyQuery.isPending]);

  const { mutate: logMutate } = logReview;
  const mistakes = mistakesQuery.data ?? [];

  return {
    isLoading: topicQuery.isPending && topic === null,
    error: topic === null && topicQuery.isError ? describeError(topicQuery.error) : null,
    retry,
    header: topic
      ? {
          title: topic.title,
          courseId: topic.courseId,
          courseName: topic.courseName,
          weekLabel: topic.weekNumber === null ? null : `${topic.weekNumber}. hafta`,
        }
      : null,
    status,
    cardsOpen,
    studyLabel,
    history: events.map(historyRow),
    openTasks: tasks.filter(isOpen).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((t) => taskRow(t, today, studyStyle)),
    doneTasks: tasks
      .filter((task) => task.status === 'completed' || task.status === 'failed')
      .slice(0, 8)
      .map((t) => taskRow(t, today, studyStyle)),
    mistakes: {
      /** False with Defter turned off. */
      open: bookOpen,
      entries: [...mistakes].sort((a, b) => Number(a.resolvedAt !== null) - Number(b.resolvedAt !== null)).map((mistake) => mistakeEntryModel(mistake)),
      openCount: mistakes.filter((mistake) => mistake.resolvedAt === null).length,
      actions: mistakeActions,
      isAdding,
      onStartAdding: () => setAdding(true),
      onStopAdding: () => setAdding(false),
    },
    review: {
      open: reviewsOpen,
      studyStyle,
      loopFinished,
      openTaskTitle: openReviewTask?.title ?? null,
      isSaving: logReview.isPending,
      onStart: () => setRating(true),
      dialog: {
        open: isRating,
        title: 'Tekrar nasıl geçti?',
        subtitle: topic ? topic.title : null,
        busy: logReview.isPending,
        onSelect: (confidence: number) => {
          setRating(false);
          logMutate({ topicId, confidence });
        },
        onDismiss: () => setRating(false),
      },
    },
    cycle: {
      inStudyCycle: topic?.inStudyCycle ?? true,
      isSaving: studyCycle.isSaving,
      onChange: (inStudyCycle: boolean) => studyCycle.set({ topicIds: [topicId], inStudyCycle }),
    },
    advanced: {
      hasAdvancedMaterial: topic?.hasAdvancedMaterial ?? false,
      isSaving: advancedMaterial.isPending,
      onChange: (hasAdvancedMaterial: boolean) =>
        advancedMaterial.mutate(
          { topicId, hasAdvancedMaterial },
          {
            onSuccess: () =>
              showToast(
                studyStyle === 'feynman'
                  ? `İleri seviye sınav adımı ${hasAdvancedMaterial ? 'bu konu için açıldı' : 'kapatıldı'}.`
                  : `Zor soru görevi ${hasAdvancedMaterial ? 'bu konu için açıldı' : 'kapatıldı'}.`,
                'success',
              ),
            onError: (error) => showToast(describeError(error).message, 'danger'),
          },
        ),
    },
  };
}

export type TopicReviewController = ReturnType<typeof useTopicReviewPage>;


