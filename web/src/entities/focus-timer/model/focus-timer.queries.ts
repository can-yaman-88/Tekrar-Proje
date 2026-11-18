import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { focusTimerRepository, type FocusTimerDevice } from '../data/focus-timer.repository';

export const focusTimerKeys = {
  all: ['focus-timer'] as const,
  devices: () => [...focusTimerKeys.all, 'devices'] as const,
};

interface DevicesOptions {
  enabled?: boolean;
  /** Ask again every few seconds while this holds — a pairing code is out and no device has used it yet. */
  pollWhile?: (devices: FocusTimerDevice[] | undefined) => boolean;
}

/** Every device the timer is paired on, and when each last reported. */
export function useFocusTimerDevices({ enabled = true, pollWhile }: DevicesOptions = {}) {
  return useQuery({
    queryKey: focusTimerKeys.devices(),
    queryFn: () => focusTimerRepository.devices(),
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: pollWhile ? (query) => (pollWhile(query.state.data) ? 4_000 : false) : false,
  });
}

export function useRevokeFocusTimerDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...focusTimerKeys.all, 'revoke'],
    mutationFn: (linkId: string) => focusTimerRepository.revoke(linkId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: focusTimerKeys.all }),
  });
}
