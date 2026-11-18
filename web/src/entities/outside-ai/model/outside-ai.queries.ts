import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { outsideAiRepository } from '../data/outside-ai.repository';
import type { OutsideConnection } from '../domain/outside-ai';

export const outsideAiKeys = {
  all: ['outside-ai'] as const,
  connections: () => ['outside-ai', 'connections'] as const,
  grants: () => ['outside-ai', 'grants'] as const,
};

/** The AIs that called Tekrar over MCP, most recently seen first. */
export function useOutsideConnections(enabled = true) {
  return useQuery({
    queryKey: outsideAiKeys.connections(),
    queryFn: () => outsideAiRepository.connections(),
    staleTime: 30_000,
    enabled,
  });
}

/** Approvals that have not called yet ("bağlandı, henüz bir şey sormadı"). */
export function usePendingGrants(connections: readonly OutsideConnection[] | undefined) {
  return useQuery({
    queryKey: [...outsideAiKeys.grants(), connections?.map((connection) => connection.clientId).join(',') ?? ''],
    queryFn: () => outsideAiRepository.pendingGrants(connections ?? []),
    enabled: connections !== undefined,
    staleTime: 60_000,
  });
}

export function useRenameConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string | null }) => outsideAiRepository.rename(id, label),
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideAiKeys.all }),
  });
}

export function useSetConnectionWrite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, canWrite }: { id: string; canWrite: boolean }) => outsideAiRepository.setWrite(id, canWrite),
    onMutate: async ({ id, canWrite }) => {
      await queryClient.cancelQueries({ queryKey: outsideAiKeys.connections() });
      queryClient.setQueryData<OutsideConnection[]>(outsideAiKeys.connections(), (rows) =>
        rows?.map((row) => (row.id === id ? { ...row, canWrite } : row)),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideAiKeys.all }),
  });
}

export function useRemoveConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ clientId, connectionId }: { clientId: string; connectionId: string | null }) =>
      outsideAiRepository.remove(clientId, connectionId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideAiKeys.all }),
  });
}
