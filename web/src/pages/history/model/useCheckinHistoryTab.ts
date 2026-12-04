import {
  isRevertable,
  useCheckinChanges,
  useCheckinHistory,
  useDeleteCheckin,
  useRevertCheckin,
  useRevertUndoBatch,
  useUndoBatches,
  type CheckinRecord,
} from '@entities/daily-log';
import { TASK_STATUS_LABEL, type TaskStatus } from '@entities/task';
import { formatLongDate } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMemo, useState } from 'react';

export interface CheckinCardModel {
  id: string;
  dateLabel: string;
  createdLabel: string;
  summary: string;
  rawText: string;
  changesLabel: string;
  canRevert: boolean;
  isReverted: boolean;
}

export interface UndoBatchCardModel {
  id: string;
  kindLabel: string;
  label: string;
  createdLabel: string;
  canRevert: boolean;
  isReverted: boolean;
}

const BATCH_KIND_LABEL: Record<string, string> = {
  manage_topics: 'Konular',
  manage_courses: 'Dersler',
  topic_merge: 'Konu birleştirme',
};

const changesLabel = (record: CheckinRecord): string => {
  const parts: string[] = [];
  if (record.taskChanges > 0) parts.push(`${record.taskChanges} görev`);
  if (record.topicChanges > 0) parts.push(`${record.topicChanges} konu tekrarı`);
  if (record.createdTasks > 0) parts.push(`${record.createdTasks} yeni görev`);
  if (record.removedTasks > 0) parts.push(`${record.removedTasks} kaldırılan görev`);
  return parts.length === 0 ? 'Plana dokunmadı' : parts.join(' · ');
};

const statusLabel = (status: string): string => TASK_STATUS_LABEL[status as TaskStatus] ?? status;

/** What each past report did, and the way back if it got something wrong. */
export function useCheckinHistoryTab() {
  const history = useCheckinHistory();
  const batchesQuery = useUndoBatches();
  const revert = useRevertCheckin();
  const revertBatch = useRevertUndoBatch();
  const remove = useDeleteCheckin();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CheckinCardModel | null>(null);
  const changes = useCheckinChanges(expandedId);

  const cards = useMemo<CheckinCardModel[]>(
    () =>
      (history.data ?? []).map((record) => ({
        id: record.id,
        dateLabel: formatLongDate(record.logDate),
        createdLabel: new Date(record.createdAt).toLocaleString('tr-TR', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
        summary: record.summary ?? '—',
        rawText: record.rawText,
        changesLabel: changesLabel(record),
        canRevert: isRevertable(record),
        isReverted: record.revertedAt !== null,
      })),
    [history.data],
  );

  const batches = useMemo<UndoBatchCardModel[]>(
    () =>
      (batchesQuery.data ?? []).map((batch) => ({
        id: batch.id,
        kindLabel: BATCH_KIND_LABEL[batch.kind] ?? batch.kind,
        label: batch.label,
        createdLabel: new Date(batch.createdAt).toLocaleString('tr-TR', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
        canRevert: batch.revertedAt === null,
        isReverted: batch.revertedAt !== null,
      })),
    [batchesQuery.data],
  );

  return {
    isLoading: history.isPending,
    error: history.data === undefined && history.isError ? describeError(history.error) : null,
    retry: () => {
      void history.refetch();
      void batchesQuery.refetch();
    },
    cards,
    batches,
    onRevertBatch: (id: string) =>
      revertBatch.mutate(id, {
        onSuccess: () => showToast('Konu / ders değişikliği geri alındı.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    revertingBatchId: revertBatch.isPending ? (revertBatch.variables ?? null) : null,
    expandedId,
    onToggleExpand: (id: string) => setExpandedId((current) => (current === id ? null : id)),
    changes: (changes.data ?? []).map((change) => ({
      id: change.id,
      title: change.taskTitle,
      transition: `${statusLabel(change.previousStatus)} → ${change.newStatus === null ? 'kaldırıldı' : statusLabel(change.newStatus)}`,
      isRemoval: change.newStatus === null,
      detail: [change.problemsSolved === null ? null : `${change.problemsSolved} soru`, change.note].filter(Boolean).join(' · '),
    })),
    changesLoading: changes.isPending && expandedId !== null,
    onRevert: (id: string) =>
      revert.mutate(id, {
        onSuccess: () => showToast('Değerlendirme geri alındı; plan eski haline döndü.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    revertingId: revert.isPending ? (revert.variables ?? null) : null,
    deleting,
    onAskDelete: setDeleting,
    onCancelDelete: () => setDeleting(null),
    /**
     * Deleting the record is not the same as undoing it: with `revertFirst`
     * the plan goes back first; without it the plan keeps what the check-in
     * did and only the record goes — for good.
     */
    onDelete: (revertFirst: boolean) => {
      if (!deleting) return;
      remove.mutate(
        { dailyLogId: deleting.id, revert: revertFirst },
        {
          onSuccess: () =>
            showToast(revertFirst ? 'Değerlendirme geri alındı ve silindi.' : 'Değerlendirme kaydı silindi.', 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
          onSettled: () => setDeleting(null),
        },
      );
    },
    isDeleting: remove.isPending,
  };
}

export type CheckinHistoryTabController = ReturnType<typeof useCheckinHistoryTab>;
