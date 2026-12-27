import {
  type SetupGuideState,
  type SetupProgress,
  setupProgress,
  setupShown,
  welcomeShown,
} from '@domain/setup-guide';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { type SetupGuideRead, setupGuideRepository } from '../data/setup-guide.repository';

export const setupGuideKeys = {
  all: ['setup-guide'] as const,
};

export interface SetupGuideModel {
  isLoading: boolean;
  progress: SetupProgress | null;
  state: SetupGuideState | null;
  /** Bugün offers to go on: no first plan yet, and not closed. */
  shown: boolean;
  /** The first run (/hos-geldin) is still to be seen: a new account's first visit. */
  welcome: boolean;
  isSaving: boolean;
  /** "Bir daha gösterme". */
  close: () => void;
  /** Through the first run, or past it; resolves once saved. */
  markWelcomed: () => Promise<void>;
}

/**
 * The first run. Its steps tick themselves from the student's rows, so it is
 * read again whenever a screen with it opens.
 */
export function useSetupGuide(): SetupGuideModel {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: setupGuideKeys.all,
    queryFn: () => setupGuideRepository.get(),
    staleTime: 15_000,
  });
  const save = useMutation({
    mutationKey: [...setupGuideKeys.all, 'save'],
    mutationFn: (state: SetupGuideState) => setupGuideRepository.save(state),
    onMutate: async (state) => {
      await queryClient.cancelQueries({ queryKey: setupGuideKeys.all });
      const previous = queryClient.getQueryData<SetupGuideRead>(setupGuideKeys.all);
      if (previous) queryClient.setQueryData<SetupGuideRead>(setupGuideKeys.all, { ...previous, state });
      return { previous };
    },
    onError: (error, _state, context) => {
      if (context?.previous) queryClient.setQueryData(setupGuideKeys.all, context.previous);
      showToast(describeError(error).message, 'danger');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: setupGuideKeys.all }),
  });

  const data = query.data ?? null;
  const progress = useMemo(() => (data ? setupProgress(data.facts) : null), [data]);
  const state = data?.state ?? null;
  const change = (next: (current: SetupGuideState) => SetupGuideState) => {
    if (state) save.mutate(next(state));
  };
  return {
    isLoading: query.isPending,
    progress,
    state,
    shown: progress !== null && state !== null && setupShown(progress, state),
    welcome: state !== null && welcomeShown(state),
    isSaving: save.isPending,
    close: () => change((current) => ({ ...current, closedAt: new Date().toISOString() })),
    markWelcomed: async () => {
      if (state) await save.mutateAsync({ ...state, welcomedAt: new Date().toISOString() });
    },
  };
}
