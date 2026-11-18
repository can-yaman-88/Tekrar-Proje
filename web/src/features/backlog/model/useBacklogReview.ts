import { BACKLOG_AFTER_DAYS } from '@domain/backlog';
import { taskKeys, taskRepository, useBacklog, useWeekTasks } from '@entities/task';
import { addDays, diffInDays, formatMinutes, formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { groupByDate, planSpread, SPREAD_DAYS } from './spreadBacklog';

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
 * into a reproach. So it is gathered in one place with exactly two honest
 * answers — put it back on the calendar, or admit it is not happening.
 */
export function useBacklogReview(capacityByWeekday: Readonly<Record<number, number>>) {
  const today = useToday();
  const queryClient = useQueryClient();
  const cutoff = useMemo(() => addDays(today, -BACKLOG_AFTER_DAYS), [today]);
  const backlog = useBacklog(cutoff);
  const windowEnd = useMemo(() => addDays(today, SPREAD_DAYS - 1), [today]);
  const scheduled = useWeekTasks(today, windowEnd);

  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const tasks = useMemo(() => backlog.data ?? [], [backlog.data]);
  // Everything is selected until the student says otherwise: the common case
  // is "deal with all of it".
  const selection = selected ?? new Set(tasks.map((task) => task.id));

  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: taskKeys.all }), [queryClient]);

  const spread = useMutation({
    mutationKey: [...taskKeys.all, 'backlog-spread'],
    mutationFn: async (ids: readonly string[]) => {
      const plan = planSpread({
        today,
        chosen: tasks.filter((task) => ids.includes(task.id)),
        scheduled: scheduled.data ?? [],
        capacityByWeekday,
      });
      for (const [date, taskIds] of groupByDate(plan)) await taskRepository.moveMany(taskIds, date);
      return { moved: plan.placements.length, unplacedMinutes: plan.unplacedMinutes };
    },
    onSuccess: (result) => {
      setSelected(null);
      if (result.moved === 0) {
        showToast(
          `Önümüzdeki ${SPREAD_DAYS} günde hiçbiri için yer yok (${formatMinutes(result.unplacedMinutes)} iş). Kapatmayı ya da kapasiteni artırmayı düşün.`,
          'danger',
        );
      } else {
        showToast(
          result.unplacedMinutes > 0
            ? `${result.moved} görev dağıtıldı; ${formatMinutes(result.unplacedMinutes)} iş hiçbir güne sığmadı ve yerinde kaldı.`
            : `${result.moved} görev önümüzdeki günlere dağıtıldı.`,
          result.unplacedMinutes > 0 ? 'info' : 'success',
        );
      }
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: invalidate,
  });

  const close = useMutation({
    mutationKey: [...taskKeys.all, 'backlog-close'],
    mutationFn: (ids: readonly string[]) => taskRepository.skipMany(ids),
    onSuccess: (count) => {
      setSelected(null);
      showToast(`${count} görev kapatıldı.`, 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: invalidate,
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
    isLoading: backlog.isPending,
    error: backlog.isError ? describeError(backlog.error) : null,
    retry: () => void backlog.refetch(),
    rows,
    count: rows.length,
    selectedCount: selectedIds.length,
    totalMinutes: rows.filter((row) => row.isSelected).reduce((total, row) => total + row.minutes, 0),
    isBusy: spread.isPending || close.isPending,
    isSpreading: spread.isPending,
    isClosing: close.isPending,
    canSpread: scheduled.data !== undefined,
    onToggle: (taskId: string) => {
      const next = new Set(selection);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      setSelected(next);
    },
    onSelectAll: () => setSelected(new Set(tasks.map((task) => task.id))),
    onSelectNone: () => setSelected(new Set()),
    onSpread: () => spread.mutate(selectedIds),
    onClose: () => close.mutate(selectedIds),
    spreadDays: SPREAD_DAYS,
    cutoffDays: BACKLOG_AFTER_DAYS,
  };
}

export type BacklogController = ReturnType<typeof useBacklogReview>;
