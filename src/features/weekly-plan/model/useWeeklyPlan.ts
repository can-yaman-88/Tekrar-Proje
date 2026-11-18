import type { IsoDate } from '@contracts/enums.contract';
import type { WeeklyPlanMode } from '@contracts/weekly-plan.contract';
import { taskKeys } from '@entities/task';
import { addDays, todayLocal, useToday, weekStartOf } from '@shared/lib/date';
import { describeError, toAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { applyWeeklyPlan, previewWeeklyPlan } from '../data/weekly-plan.api';
import { planRunKeys } from './plan-runs.queries';

export type PlanTarget = 'this' | 'next';
export type PlanScope = 'week' | 'day';

/**
 * The plan screen's state: which week, the whole of it or one day, what the
 * student asked for — and the preview that answers it, until it is applied.
 *
 * Changing any of the inputs throws the preview away: a preview is the answer
 * to one exact question, and "Uygula" must never write the answer to another.
 */
export function useWeeklyPlan(initialTarget: PlanTarget = 'this') {
  const queryClient = useQueryClient();
  const today = useToday();
  const [target, setTargetState] = useState<PlanTarget>(initialTarget);
  const [scope, setScopeState] = useState<PlanScope>('week');
  const [day, setDayState] = useState<IsoDate | null>(null);
  const [request, setRequestState] = useState('');
  const [mode, setModeState] = useState<WeeklyPlanMode>('replace');

  const weekStart = useMemo(
    () => addDays(weekStartOf(today), target === 'next' ? 7 : 0),
    [today, target],
  );
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);

  const preview = useMutation({
    mutationKey: ['weekly-plan', 'preview'],
    // The server does the work; a paused mutation would look like a button
    // that did nothing while the plan was quietly being made.
    networkMode: 'always',
    mutationFn: () =>
      previewWeeklyPlan({
        weekStart,
        today: todayLocal(),
        request: request.trim() || null,
        day: scope === 'day' ? day : null,
        mode,
      }),
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const apply = useMutation({
    mutationKey: ['weekly-plan', 'apply'],
    networkMode: 'always',
    mutationFn: (runId: string) => applyWeeklyPlan(runId),
    onSuccess: async (result) => {
      preview.reset();
      setRequestState('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: planRunKeys.all }),
      ]);
      showToast(
        result.replaced > 0
          ? `Plan uygulandı: ${result.created} görev yazıldı, ${result.replaced} eski görev kaldırıldı.`
          : `Plan uygulandı: ${result.created} görev yazıldı.`,
        'success',
      );
    },
    onError: (error) => {
      // A stale preview cannot be applied; the way out is a fresh one.
      if (toAppError(error).kind === 'conflict') preview.reset();
      showToast(describeError(error).message, 'danger');
    },
  });

  const { reset } = preview;
  const setTarget = useCallback(
    (value: PlanTarget) => {
      reset();
      setTargetState(value);
      setDayState(null);
    },
    [reset],
  );
  const setScope = useCallback(
    (value: PlanScope) => {
      reset();
      setScopeState(value);
    },
    [reset],
  );
  const setMode = useCallback(
    (value: WeeklyPlanMode) => {
      reset();
      setModeState(value);
    },
    [reset],
  );
  const setDay = useCallback(
    (value: IsoDate) => {
      reset();
      setDayState(value);
    },
    [reset],
  );
  const setRequest = useCallback(
    (value: string) => {
      reset();
      setRequestState(value);
    },
    [reset],
  );
  /** A suggestion tapped: added to what is already written, never replacing it. */
  const appendRequest = useCallback(
    (phrase: string) => {
      reset();
      setRequestState((current) => {
        const trimmed = current.trim().replace(/[,.;]+$/, '');
        return trimmed ? `${trimmed}, ${phrase}` : phrase;
      });
    },
    [reset],
  );

  const result = preview.data ?? null;
  const canPreview = scope === 'week' || (day !== null && day >= today);

  return {
    today,
    target,
    setTarget,
    scope,
    setScope,
    mode,
    setMode,
    day,
    setDay,
    days,
    weekStart,
    request,
    setRequest,
    appendRequest,
    canPreview,
    preview: () => preview.mutate(),
    isPreviewing: preview.isPending,
    result,
    discard: () => preview.reset(),
    apply: () => {
      if (result?.runId) apply.mutate(result.runId);
    },
    isApplying: apply.isPending,
  };
}

export type WeeklyPlanController = ReturnType<typeof useWeeklyPlan>;
