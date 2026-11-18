import type { IsoDate } from '@contracts/enums.contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lmsRepository } from '../data/lms.repository';
import type { LmsEvent, LmsLink } from '../domain/lms';

export const lmsKeys = {
  all: ['lms'] as const,
  link: ['lms', 'link'] as const,
  courses: ['lms', 'courses'] as const,
  events: ['lms', 'events'] as const,
  /** Under events: whatever invalidates the inbox reads these again too. */
  dismissed: ['lms', 'events', 'dismissed'] as const,
};

export function useLmsLink() {
  return useQuery({ queryKey: lmsKeys.link, queryFn: () => lmsRepository.link(), staleTime: 30_000, retry: false });
}

export function useLmsCourses(enabled = true) {
  return useQuery({ queryKey: lmsKeys.courses, queryFn: () => lmsRepository.courses(), enabled, staleTime: 60_000 });
}

export function useLmsEvents(enabled = true) {
  return useQuery({ queryKey: lmsKeys.events, queryFn: () => lmsRepository.events(), enabled, staleTime: 30_000, retry: false });
}

/** "Yoksayılanlar", read only while the student has the fold open. */
export function useLmsDismissed(today: IsoDate, enabled: boolean) {
  return useQuery({
    queryKey: [...lmsKeys.dismissed, today],
    queryFn: () => {
      // From yesterday's start: a midnight deadline belongs to the day before.
      const since = new Date(`${today}T00:00:00`);
      since.setDate(since.getDate() - 1);
      const month = new Date(since);
      month.setDate(month.getDate() - 30);
      return lmsRepository.dismissedEvents(since.toISOString(), month.toISOString());
    },
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

/** Writes that change what the radar knows: everything it shows is read again. */
function useLmsWrite<TVariables, TResult>(mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation<TResult, Error, TVariables>({
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: lmsKeys.all }),
  });
}

export const useProbeLms = () => useMutation({ mutationFn: (siteUrl: string) => lmsRepository.probe(siteUrl) });

export const useLoginLms = () =>
  useLmsWrite(({ siteUrl, username, password }: { siteUrl: string; username: string; password: string }) =>
    lmsRepository.login(siteUrl, username, password),
  );

export const useConnectLms = () => useLmsWrite(({ siteUrl, token }: { siteUrl: string; token: string }) => lmsRepository.connect(siteUrl, token));

export const useConnectLmsCalendar = () => useLmsWrite((url: string) => lmsRepository.connectCalendar(url));

export const useRefreshLmsCourses = () => useLmsWrite(() => lmsRepository.refreshCourses());

export const useDisconnectLms = () => useLmsWrite((forget: boolean) => lmsRepository.disconnect(forget));

export const useSyncLms = () => useLmsWrite((today: IsoDate) => lmsRepository.sync(today));

export function useSetCourseLmsLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ courseId, lmsCourseId }: { courseId: string; lmsCourseId: number | null }) => lmsRepository.setCourseLink(courseId, lmsCourseId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: lmsKeys.courses }),
  });
}

/**
 * "Yoksay" (or, with undo, back to the inbox): gone from the list it leaves
 * at once — the inbox, or "Yoksayılanlar" — back if the server says no.
 */
export function useDismissLms() {
  const queryClient = useQueryClient();
  return useMutation<number, Error, { ids: readonly string[]; undo?: boolean }, { previous: [readonly unknown[], LmsEvent[] | undefined][] }>({
    mutationFn: ({ ids, undo = false }) => lmsRepository.dismiss(ids, undo),
    onMutate: async ({ ids, undo = false }) => {
      const leaving = undo ? lmsKeys.dismissed : lmsKeys.events;
      await queryClient.cancelQueries({ queryKey: lmsKeys.events });
      const previous = queryClient.getQueriesData<LmsEvent[]>({ queryKey: leaving, exact: !undo });
      const gone = new Set(ids);
      queryClient.setQueriesData<LmsEvent[]>({ queryKey: leaving, exact: !undo }, (events) => events?.filter((event) => !gone.has(event.id)));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      for (const [key, events] of context?.previous ?? []) queryClient.setQueryData(key, events);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: lmsKeys.events }),
  });
}

/** "Yoklamaları göster": the inbox follows the switch at once; back if the server says no. */
export function useSetLmsAttendance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (show: boolean) => lmsRepository.setShowAttendance(show),
    onMutate: async (show: boolean) => {
      await queryClient.cancelQueries({ queryKey: lmsKeys.link });
      const previous = queryClient.getQueryData<LmsLink | null>(lmsKeys.link);
      if (previous) queryClient.setQueryData<LmsLink>(lmsKeys.link, { ...previous, showAttendance: show });
      return { previous };
    },
    onError: (_error, _show, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(lmsKeys.link, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: lmsKeys.link }),
  });
}

/** "Seçilenleri uygula": a check-in of its own, so every screen reads its data again. */
export function useApplyLms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ today, ids }: { today: IsoDate; ids: readonly string[] }) => lmsRepository.apply(today, ids),
    onSettled: () => queryClient.invalidateQueries(),
  });
}
