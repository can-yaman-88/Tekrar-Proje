import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { classSessionRepository } from '../data/class-session.repository';
import type { ClassSessionPatch, NewClassSession } from '../domain/class-session';

export const classSessionKeys = {
  all: ['class-sessions'] as const,
  list: () => [...classSessionKeys.all, 'list'] as const,
  exceptions: (fromDate: string) => [...classSessionKeys.all, 'exceptions', fromDate] as const,
};

export const classSessionMutationKeys = {
  create: [...classSessionKeys.all, 'create'] as const,
  update: [...classSessionKeys.all, 'update'] as const,
  remove: [...classSessionKeys.all, 'remove'] as const,
  exception: [...classSessionKeys.all, 'exception'] as const,
};

export function useClassSchedule() {
  return useQuery({
    queryKey: classSessionKeys.list(),
    queryFn: () => classSessionRepository.list(),
    // The timetable only changes when the student edits it.
    staleTime: 60 * 60_000,
  });
}

export function useClassSessionExceptions(fromDate: string) {
  return useQuery({
    queryKey: classSessionKeys.exceptions(fromDate),
    queryFn: () => classSessionRepository.listExceptions(fromDate),
    staleTime: 5 * 60_000,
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

export function useUpdateClassSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: classSessionMutationKeys.update,
    mutationFn: ({ id, patch }: { id: string; patch: ClassSessionPatch }) =>
      classSessionRepository.update(id, patch),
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

export function useUpsertClassSessionException() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: classSessionMutationKeys.exception,
    mutationFn: (input: { sessionId: string; exceptionDate: string; cancelled: boolean; note?: string | null }) =>
      classSessionRepository.upsertException(input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classSessionKeys.all }),
  });
}

export function useRemoveClassSessionException() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: classSessionMutationKeys.exception,
    mutationFn: (exceptionId: string) => classSessionRepository.removeException(exceptionId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classSessionKeys.all }),
  });
}
