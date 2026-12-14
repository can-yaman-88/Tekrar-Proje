import {
  type SetupGuideState,
  type SetupProgress,
  type SetupStepId,
  setupProgress,
  setupShown,
  welcomeShown,
  withSkip,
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
  /** On the menu and on Bugün: not complete, not closed. */
  shown: boolean;
  /** The welcome (/hos-geldin) is still to be seen: a new account's first visit. */
  welcome: boolean;
  isSaving: boolean;
  skip: (id: SetupStepId) => void;
  unskip: (id: SetupStepId) => void;
  close: () => void;
  reopen: () => void;
  /** Through the welcome, or past it; resolves once saved. */
  markWelcomed: () => Promise<void>;
}

/**
 * The first-steps list. Steps tick themselves from the student's rows, so
 * the list is read again whenever a screen with it opens — a syllabus
 * uploaded a minute ago shows as done.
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
  const progress = useMemo(() => (data ? setupProgress(data.facts, data.state) : null), [data]);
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
    skip: (id) => change((current) => withSkip(current, id, true)),
    unskip: (id) => change((current) => withSkip(current, id, false)),
    close: () => change((current) => ({ ...current, closedAt: new Date().toISOString() })),
    reopen: () => change((current) => ({ ...current, closedAt: null })),
    markWelcomed: async () => {
      if (state) await save.mutateAsync({ ...state, welcomedAt: new Date().toISOString() });
    },
  };
}
