import { academicBudget } from '@domain/capacity';
import { WINDOW_DAYS, planDeadlineWork, type DayBudget } from '@domain/workload';
import { isOpen, taskKeys, taskRepository, useWeekTasks, workMinutes, type Task } from '@entities/task';
import { useSessionsSince } from '@entities/task-session';
import { addDays, formatLongDate, isoWeekday, todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

export type DayMode = 'auto' | 'manual' | 'off';

export interface AllocationRow {
  date: string;
  label: string;
  minutes: number;
  mode: DayMode;
  /** Minutes already taken by other work that day. */
  committedMinutes: number;
  /** The day's whole budget, for "o gün 40/150 dk dolu". */
  capacityMinutes: number;
}

/** Work with no estimate and no question count still has to cost something. */
const DEFAULT_HOMEWORK_MINUTES = 45;
const DEFAULT_MINUTES_PER_QUESTION = 6;
/** The same ceiling the database puts on a pinned day. */
const MAX_DAY_MINUTES = 600;
const NO_RESERVATIONS: Readonly<Record<string, number>> = {};

/**
 * Per-day control over one piece of homework.
 *
 * The automatic split is a suggestion: the table shows what the app would do,
 * and every row can be overridden or switched off. Pinned days are stored on
 * the task, so the same numbers drive the card, the weekly plan and this
 * table — there is no second source of truth.
 */
export function useTaskAllocation(
  task: Task,
  capacityByWeekday: Readonly<Record<number, number>>,
  /** MAS deep work per day: it comes off the day's study budget. */
  reservedByDate: Readonly<Record<string, number>> = NO_RESERVATIONS,
) {
  const today = todayLocal();
  const queryClient = useQueryClient();
  const horizonEnd = useMemo(() => addDays(today, WINDOW_DAYS), [today]);
  const weekTasks = useWeekTasks(today, horizonEnd);
  const sessions = useSessionsSince(useMemo(() => addDays(today, -30), [today]));

  // Edits stay local until saved, so trying numbers never rewrites the plan.
  const [draft, setDraft] = useState<Record<string, number> | null>(null);
  const pinned = useMemo(
    () => draft ?? (task.dayAllocations as Record<string, number> | null) ?? {},
    [draft, task.dayAllocations],
  );

  const save = useMutation({
    mutationKey: [...taskKeys.all, 'allocation'],
    mutationFn: (allocations: Record<string, number> | null) =>
      taskRepository.update(task.id, {
        title: task.title,
        type: task.type,
        source: task.source,
        instructions: task.instructions,
        dueDate: task.dueDate,
        startsOn: task.startsOn,
        targetCount: task.targetCount,
        completedCount: task.completedCount,
        estimatedMinutes: task.estimatedMinutes,
        confidenceLevel: task.confidenceLevel,
        dayAllocations: allocations,
      }),
    onSuccess: async (_updated, allocations) => {
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: taskKeys.all });
      showToast(allocations === null ? 'Dağılım yeniden otomatik.' : 'Dağılım kaydedildi.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const measuredMinutes = useMemo(() => {
    let total = 0;
    for (const session of sessions.data ?? []) {
      if (session.taskId === task.id && session.minutes !== null) total += session.minutes;
    }
    return total;
  }, [sessions.data, task.id]);

  const remainingMinutes = useMemo(() => {
    const estimated =
      task.estimatedMinutes ??
      (task.targetCount === null ? DEFAULT_HOMEWORK_MINUTES : task.targetCount * DEFAULT_MINUTES_PER_QUESTION);
    if (task.targetCount !== null && task.targetCount > 0) {
      const left = Math.max(0, task.targetCount - task.completedCount);
      return Math.round((estimated * left) / task.targetCount);
    }
    return Math.max(0, estimated - measuredMinutes);
  }, [measuredMinutes, task.completedCount, task.estimatedMinutes, task.targetCount]);

  const rows = useMemo<AllocationRow[]>(() => {
    const windowStart = task.startsOn ?? addDays(task.dueDate, -WINDOW_DAYS);
    const from = windowStart > today ? windowStart : today;

    const dates: string[] = [];
    for (let date = from; date <= task.dueDate; date = addDays(date, 1)) dates.push(date);

    const days: DayBudget[] = dates.map((date) => ({
      date,
      capacityMinutes: academicBudget(capacityByWeekday[isoWeekday(date)] ?? 0, reservedByDate[date] ?? 0),
      committedMinutes: workMinutes(
        (weekTasks.data ?? []).filter(
          (other) => other.id !== task.id && other.parentTaskId !== task.id && other.dueDate === date && isOpen(other),
        ),
      ),
    }));

    const plan = planDeadlineWork({
      today,
      days,
      tasks: [
        {
          id: task.id,
          dueDate: task.dueDate,
          startsOn: task.startsOn,
          remainingMinutes,
          remainingCount: task.targetCount === null ? null : Math.max(0, task.targetCount - task.completedCount),
          minutesPerUnit:
            task.targetCount === null || task.targetCount === 0
              ? null
              : (task.estimatedMinutes ?? task.targetCount * DEFAULT_MINUTES_PER_QUESTION) / task.targetCount,
          fixedByDate: pinned,
        },
      ],
    });

    return days.map((day) => {
      const share = plan.shares.find((entry) => entry.date === day.date);
      const manual = pinned[day.date];
      return {
        date: day.date,
        label: formatLongDate(day.date),
        minutes: share?.minutes ?? 0,
        mode: manual === undefined ? 'auto' : manual === 0 ? 'off' : 'manual',
        committedMinutes: day.committedMinutes,
        capacityMinutes: day.capacityMinutes,
      };
    });
  }, [capacityByWeekday, pinned, remainingMinutes, reservedByDate, task, today, weekTasks.data]);

  const setDay = useCallback(
    (date: string, minutes: number | null) => {
      setDraft((current) => {
        const { [date]: _previous, ...others } = current ?? (task.dayAllocations as Record<string, number> | null) ?? {};
        return minutes === null
          ? others
          : { ...others, [date]: Math.max(0, Math.min(MAX_DAY_MINUTES, Math.round(minutes))) };
      });
    },
    [task.dayAllocations],
  );

  const allocatedMinutes = rows.reduce((total, row) => total + row.minutes, 0);

  return {
    rows,
    remainingMinutes,
    allocatedMinutes,
    shortfallMinutes: Math.max(0, remainingMinutes - allocatedMinutes),
    isLoading: weekTasks.isPending,
    hasChanges: draft !== null,
    hasPinnedDays: Object.keys(pinned).length > 0,
    isSaving: save.isPending,
    onSetDay: setDay,
    onClearDay: (date: string) => setDay(date, null),
    onCloseDay: (date: string) => setDay(date, 0),
    onDiscard: () => setDraft(null),
    onResetAll: () => save.mutate(null),
    onSave: () => save.mutate(Object.keys(pinned).length > 0 ? pinned : null),
  };
}

export type TaskAllocationController = ReturnType<typeof useTaskAllocation>;
