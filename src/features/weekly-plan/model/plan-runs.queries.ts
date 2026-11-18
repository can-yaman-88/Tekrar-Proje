import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { planRunsRepository } from '../data/plan-runs.repository';

export const planRunKeys = {
  all: ['weekly-plan-runs'] as const,
  list: () => [...planRunKeys.all, 'list'] as const,
  standing: () => [...planRunKeys.all, 'standing'] as const,
};

export function usePlanRuns() {
  return useQuery({ queryKey: planRunKeys.list(), queryFn: () => planRunsRepository.listRecent() });
}

export function useStandingDirectives() {
  return useQuery({ queryKey: planRunKeys.standing(), queryFn: () => planRunsRepository.listStanding() });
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

export function useDeleteStandingDirective() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always' as const,
    mutationFn: (id: string) => planRunsRepository.deleteStanding(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: planRunKeys.standing() }),
  });
}
