import { useModuleOpen, useStudyStyle } from '@entities/profile';
import {
  isDeadlineWork,
  isMixedSet,
  isOverdue,
  TASK_STATUS_LABEL,
  taskLabelOf,
  useTask,
  type TaskStatus,
} from '@entities/task';
import { useTopic } from '@entities/topic';
import { useTopicMistakes } from '@entities/topic-mistake';
import { mistakeEntryModel, useMistakeActions } from '@features/mistake-book';
import { useMixedSet } from '@features/mixed-set';
import { useToggleTaskStatus } from '@features/task-toggle-status';
import { diffInDays, formatLongDate, formatRelativeDay, formatShortDate, localDateOf, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useCallback } from 'react';

const STATUS_TONE: Record<TaskStatus, 'neutral' | 'primary' | 'success' | 'warning' | 'danger'> = {
  pending: 'neutral',
  in_progress: 'primary',
  completed: 'success',
  failed: 'danger',
  rescheduled: 'warning',
  skipped: 'neutral',
};

/** Everything the task page shows above and around its sections. */
export function useTaskDetailPage(taskId: string) {
  const today = useToday();
  const taskQuery = useTask(taskId);
  const task = taskQuery.data ?? null;
  // Where the topic stands on the review schedule, one line under the title.
  const topicQuery = useTopic(task?.topic.id ?? null);
  const topic = task && topicQuery.data?.id === task.topic.id ? topicQuery.data : null;
  // What went wrong on this topic before — read it before starting, not after.
  const mistakesQuery = useTopicMistakes(task?.topic.id ?? null);
  const mistakeActions = useMistakeActions();
  const toggleStatus = useToggleTaskStatus();
  const mixedSet = useMixedSet();
  const reviewsOpen = useModuleOpen('spaced_review');
  const bookOpen = useModuleOpen('notebook');
  const studyStyle = useStudyStyle();

  const { toggle } = toggleStatus;
  const { openFor: openMixedSet } = mixedSet;
  /** The page's own tick: a mixed set is scored, a review is rated, the rest flip. */
  const onComplete = useCallback(() => {
    if (!task) return;
    if (isMixedSet(task)) openMixedSet(task);
    else toggle(task);
  }, [openMixedSet, task, toggle]);

  const header = task
    ? {
        course: task.course.code ?? task.course.name,
        topic: task.topic.title,
        // Same label the card and the filter chip use.
        typeLabel: taskLabelOf(task, studyStyle),
        status: { label: TASK_STATUS_LABEL[task.status], tone: STATUS_TONE[task.status] },
        dueLabel: isOverdue(task, today)
          ? `${diffInDays(task.dueDate, today)} gün gecikti`
          : `${formatShortDate(task.dueDate)} teslim · ${formatRelativeDay(task.dueDate, today)}`,
        isOverdue: isOverdue(task, today),
        completedLabel: task.completedAt ? `${formatLongDate(localDateOf(task.completedAt))} bitti` : null,
        accuracyLabel:
          task.correctCount !== null && task.completedCount > 0
            ? `${task.correctCount}/${task.completedCount} doğru (%${Math.round((task.correctCount / task.completedCount) * 100)})`
            : null,
        isUrgent: task.isPriority && (task.status === 'pending' || task.status === 'in_progress'),
        isPinned: task.pinned,
      }
    : null;

  return {
    isLoading: taskQuery.isPending,
    error: task === null && taskQuery.isError ? describeError(taskQuery.error) : null,
    retry: () => void taskQuery.refetch(),
    task,
    header,
    review: task && reviewsOpen
      ? {
          label:
            topic === null
              ? 'Konunun tekrar durumu yükleniyor'
              : topic.nextReviewOn === null
                ? 'Konu henüz tekrar takviminde değil'
                : topic.nextReviewOn <= today
                  ? 'Konunun tekrar zamanı geldi'
                  : `Konunun sıradaki tekrarı ${formatShortDate(topic.nextReviewOn)} (${formatRelativeDay(topic.nextReviewOn, today)})`,
          isDue: topic !== null && topic.nextReviewOn !== null && topic.nextReviewOn <= today,
        }
      : null,
    showsAllocation: task !== null && isDeadlineWork(task, today),
    isMixedSet: task !== null && isMixedSet(task),
    completion: task
      ? {
          isDone: task.status === 'completed',
          label: isMixedSet(task)
            ? task.status === 'completed'
              ? 'Puanları düzelt'
              : 'Seti bitirdim'
            : task.status === 'completed'
              ? 'Tamamlandı · geri al'
              : 'Tamamla',
          isBusy: toggleStatus.pendingTaskId === task.id,
          onClick: onComplete,
        }
      : null,
    // Each opens: the whole sentence, "Düzenle", and its files (the problem, the solution).
    mistakes: {
      entries: (bookOpen ? (mistakesQuery.data ?? []) : []).map((mistake) => mistakeEntryModel(mistake)),
      actions: mistakeActions,
    },
    toggleStatus,
    mixedSet,
  };
}
