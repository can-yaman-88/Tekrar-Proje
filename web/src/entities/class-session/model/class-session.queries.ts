import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { classSessionRepository } from '../data/class-session.repository';
import type { NewClassSession } from '../domain/class-session';

export const classSessionKeys = {
  all: ['class-sessions'] as const,
  list: () => [...classSessionKeys.all, 'list'] as const,
};

export const classSessionMutationKeys = {
  create: [...classSessionKeys.all, 'create'] as const,
  remove: [...classSessionKeys.all, 'remove'] as const,
};

export function useClassSchedule() {
  return useQuery({
    queryKey: classSessionKeys.list(),
    queryFn: () => classSessionRepository.list(),
    // The timetable only changes when the student edits it.
    staleTime: 60 * 60_000,
  });
}

export function useCreateClassSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: classSessionMutationKeys.create,
    mutationFn: (session: NewClassSession) => classSessionRepository.create(session),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classSessionKeys.all }),
  });
}

export function useRemoveClassSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: classSessionMutationKeys.remove,
    mutationFn: (sessionId: string) => classSessionRepository.remove(sessionId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classSessionKeys.all }),
  });
}
