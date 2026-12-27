import type { IsoDate } from '@contracts/enums.contract';
import type { WeeklyPlanMode } from '@contracts/weekly-plan.contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { planRunsRepository } from '../data/plan-runs.repository';

export const planRunKeys = {
  all: ['weekly-plan-runs'] as const,
  list: () => [...planRunKeys.all, 'list'] as const,
  preview: (weekStart: IsoDate, mode: WeeklyPlanMode, today: IsoDate) => [...planRunKeys.all, 'preview', weekStart, mode, today] as const,
};

/**
 * The week planned as a preview. Asked once per opening of the dialog and
 * thrown away with it: a preview is only good for the week it was made on.
 */
export function useWeekPlanPreview(weekStart: IsoDate, mode: WeeklyPlanMode, today: IsoDate) {
  return useQuery({
    queryKey: planRunKeys.preview(weekStart, mode, today),
    queryFn: () => planRunsRepository.preview({ weekStart, mode, today }),
    networkMode: 'always' as const,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useApplyWeekPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always' as const,
    mutationFn: (runId: string) => planRunsRepository.apply(runId),
    onSuccess: () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey[1] !== 'preview' }),
  });
}

export function usePlanRuns() {
  return useQuery({ queryKey: planRunKeys.list(), queryFn: () => planRunsRepository.listRecent() });
}

export function useRevertPlanRun() {
  const queryClient = useQueryClient();
  return useMutation({
    // Server-side and all-or-nothing: offline it must fail, never queue.
    networkMode: 'always' as const,
    mutationFn: (runId: string) => planRunsRepository.revert(runId),
    // Tasks come and go across the week: refresh everything.
    onSettled: () => queryClient.invalidateQueries(),
  });
}
