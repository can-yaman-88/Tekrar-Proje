import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { agentSyncRepository } from '../data/agent-sync.repository';

export const agentSyncKeys = {
  all: ['agent-sync'] as const,
  overview: () => ['agent-sync', 'overview'] as const,
};

export function useAgentSyncOverview() {
  return useQuery({
    queryKey: agentSyncKeys.overview(),
    queryFn: () => agentSyncRepository.overview(),
    staleTime: 30_000,
  });
}

export function useIssueAgentSyncToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => agentSyncRepository.issueToken(label),
    onSettled: () => queryClient.invalidateQueries({ queryKey: agentSyncKeys.all }),
  });
}

export function useRevokeAgentSyncToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => agentSyncRepository.revokeToken(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: agentSyncKeys.all }),
  });
}
