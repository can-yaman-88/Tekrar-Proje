import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMemo, useState } from 'react';
import type { PlanRevertResult } from '../data/plan-runs.repository';
import { usePlanRuns, useRevertPlanRun } from './plan-runs.queries';
import { buildRunCard } from './planViewModels';

const revertMessage = (result: PlanRevertResult): string => {
  const parts = [`${result.removed} görev kalktı`, `${result.restored} görev geri geldi`];
  const kept = result.kept > 0 ? ` Dokunduğun ${result.kept} görev yerinde kaldı.` : '';
  const together = result.runs > 1 ? ` (${result.runs} plan birlikte)` : '';
  return `Plan geri alındı${together}: ${parts.join(', ')}.${kept}`;
};

/** Every plan that was written — the Monday job's and the assistant's — and the way back. */
export function usePlanHistory() {
  const runs = usePlanRuns();
  const revert = useRevertPlanRun();
  const [revertingId, setRevertingId] = useState<string | null>(null);

  const cards = useMemo(() => {
    const list = runs.data ?? [];
    return list.map((run) => buildRunCard(run, list));
  }, [runs.data]);

  return {
    cards,
    isLoading: runs.isPending,
    error: runs.isError ? describeError(runs.error) : null,
    retry: () => void runs.refetch(),
    revertingId,
    onRevert: (runId: string) => {
      setRevertingId(runId);
      revert.mutate(runId, {
        onSuccess: (result) => showToast(revertMessage(result), 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
        onSettled: () => setRevertingId(null),
      });
    },
  };
}

export type PlanHistoryController = ReturnType<typeof usePlanHistory>;
