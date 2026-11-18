import { taskKeys, taskRepository, useBacklog } from '@entities/task';
import { BACKLOG_AFTER_DAYS } from '@domain/backlog';
import { addDays, diffInDays, formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

export interface BacklogRow {
  id: string;
  title: string;
  subtitle: string;
  ageLabel: string;
  minutes: number;
  isSelected: boolean;
}

/**
 * Settling the debt.
 *
 * Old open work is the thing that makes a planner unpleasant to open: it is
 * never today's plan, it never goes away on its own, and it turns the list
 * into a reproach. So it is gathered in one place where it can be admitted
 * for what it is and closed. Putting work back on the calendar is the weekly
 * planner's job, not this screen's.
 */
export function useBacklogReview() {
  const today = useToday();
  const queryClient = useQueryClient();
  const cutoff = useMemo(() => addDays(today, -BACKLOG_AFTER_DAYS), [today]);
  const backlog = useBacklog(cutoff);

  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const tasks = useMemo(() => backlog.data ?? [], [backlog.data]);
  // Everything is selected until the student says otherwise: the common case
  // is "deal with all of it".
  const selection = selected ?? new Set(tasks.map((task) => task.id));

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
    [queryClient],
  );

  const close = useMutation({
    networkMode: 'always' as const,
    mutationFn: (ids: readonly string[]) => taskRepository.skipMany(ids),
    onSuccess: async (count) => {
      setSelected(null);
      await invalidate();
      showToast(`${count} görev kapatıldı.`, 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const rows: BacklogRow[] = tasks.map((task) => ({
    id: task.id,
    title: task.title,
    subtitle: `${task.course.code ?? task.course.name} · ${task.topic.title}`,
    ageLabel: `${Math.max(1, diffInDays(task.dueDate, today))} gün önce · ${formatShortDate(task.dueDate)}`,
    minutes: task.estimatedMinutes ?? 0,
    isSelected: selection.has(task.id),
  }));

  const selectedIds = rows.filter((row) => row.isSelected).map((row) => row.id);

  return {
    isLoading: backlog.isPending && backlog.data === undefined,
    error: backlog.isError ? describeError(backlog.error) : null,
    retry: () => void backlog.refetch(),
    rows,
    count: rows.length,
    selectedCount: selectedIds.length,
    totalMinutes: rows.filter((row) => row.isSelected).reduce((total, row) => total + row.minutes, 0),
    isBusy: close.isPending,
    onToggle: (taskId: string) =>
      setSelected(() => {
        const next = new Set(selection);
        if (next.has(taskId)) next.delete(taskId);
        else next.add(taskId);
        return next;
      }),
    onSelectAll: () => setSelected(new Set(tasks.map((task) => task.id))),
    onSelectNone: () => setSelected(new Set()),
    onClose: () => close.mutate(selectedIds),
    cutoffDays: BACKLOG_AFTER_DAYS,
  };
}

export type BacklogController = ReturnType<typeof useBacklogReview>;
