import type { IsoDate } from '@contracts/enums.contract';
import type { DebriefTrigger } from '@contracts/session-coach.contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sessionCoachRepository } from '../data/session-coach.repository';
import type { SessionDebrief } from '../domain/session-debrief';

export const sessionCoachKeys = {
  all: ['session-coach'] as const,
  briefing: (taskId: string) => ['session-coach', 'briefing', taskId] as const,
  question: (key: string) => ['session-coach', 'question', key] as const,
  day: (on: IsoDate) => ['session-coach', 'day', on] as const,
};

/** A briefing stays good for one sitting: asked again only after this. */
const BRIEFING_FRESH_MS = 30 * 60_000;

/**
 * Kokpit's focus note for a task. Asked only when `enabled` (the briefing is
 * open); anywhere else — the full-screen clock — it is read from the cache.
 * Never retried: the briefing card stands on its own without it.
 */
export function useSessionBriefing(taskId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: sessionCoachKeys.briefing(taskId ?? 'none'),
    queryFn: () => sessionCoachRepository.briefing(taskId ?? ''),
    enabled: enabled && taskId !== null,
    staleTime: BRIEFING_FRESH_MS,
    gcTime: 2 * BRIEFING_FRESH_MS,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export interface DebriefQuestionInput {
  /** One question per stop. */
  key: string;
  taskId: string;
  trigger: DebriefTrigger;
  estimateMinutes: number | null;
  actualMinutes: number;
}

/** Yarış Mühendisi's question; the app's template stands in until (and unless) it comes. */
export function useDebriefQuestion(input: DebriefQuestionInput | null) {
  return useQuery({
    queryKey: sessionCoachKeys.question(input?.key ?? 'none'),
    queryFn: () =>
      sessionCoachRepository.question({
        taskId: input?.taskId ?? '',
        trigger: input?.trigger ?? 'unfinished',
        estimateMinutes: input?.estimateMinutes ?? null,
        actualMinutes: input?.actualMinutes ?? 0,
      }),
    enabled: input !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** The notes of one study day, for the evening check-in. */
export function useDayDebriefs(on: IsoDate) {
  return useQuery({
    queryKey: sessionCoachKeys.day(on),
    queryFn: () => sessionCoachRepository.listForDay(on),
  });
}

/** Takes a note off the day's list at once; puts it back if the server says no. */
export function useRemoveDebrief() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, SessionDebrief, { on: IsoDate; before: SessionDebrief[] | undefined }>({
    mutationKey: [...sessionCoachKeys.all, 'remove'],
    mutationFn: (note) => sessionCoachRepository.remove(note.id),
    onMutate: async (note) => {
      const key = sessionCoachKeys.day(note.localDate);
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<SessionDebrief[]>(key);
      queryClient.setQueryData<SessionDebrief[]>(key, (list) => list?.filter((item) => item.id !== note.id));
      return { on: note.localDate, before };
    },
    onError: (_error, _note, context) => {
      if (context) queryClient.setQueryData(sessionCoachKeys.day(context.on), context.before);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...sessionCoachKeys.all, 'day'] }),
  });
}
