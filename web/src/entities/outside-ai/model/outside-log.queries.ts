import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { outsideLogRepository, type OutsideLogSettings } from '../data/outside-log.repository';
import { type OutsideLogRow, pendingApprovals } from '../domain/outside-log';
import { outsideAiKeys } from './outside-ai.queries';
import { type OutsideLiveEvent, useOutsideLiveEvents } from './useOutsideLive';

interface LogData {
  rows: OutsideLogRow[];
  ready: boolean;
}

/** Every log line the student still keeps (newest first). */
export function useOutsideLog(enabled = true) {
  return useQuery({
    queryKey: outsideAiKeys.log(),
    queryFn: () => outsideLogRepository.rows(),
    staleTime: 15_000,
    enabled,
  });
}

/** Cards in outside AIs' conversations still waiting for the student. */
export function usePendingApprovals(enabled = true) {
  return useQuery({
    queryKey: outsideAiKeys.pending(),
    queryFn: () => outsideLogRepository.cardMessages(),
    select: (messages) => pendingApprovals(messages),
    staleTime: 30_000,
    enabled,
  });
}

export function useOutsideLogSettings(enabled = true) {
  return useQuery({
    queryKey: outsideAiKeys.logSettings(),
    queryFn: () => outsideLogRepository.settings(),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useUpdateOutsideLogSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fields: Partial<Pick<OutsideLogSettings, 'keepDays' | 'dismissExpired'>>) =>
      outsideLogRepository.updateSettings(fields),
    onMutate: async (fields) => {
      await queryClient.cancelQueries({ queryKey: outsideAiKeys.logSettings() });
      queryClient.setQueryData<OutsideLogSettings>(outsideAiKeys.logSettings(), (current) =>
        current ? { ...current, ...fields } : current,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideAiKeys.logSettings() }),
  });
}

/** Changes the cached rows at once, so a tick or a pin shows before the server answers. */
function usePatchRows() {
  const queryClient = useQueryClient();
  return useCallback(
    async (patch: (rows: OutsideLogRow[]) => OutsideLogRow[]) => {
      await queryClient.cancelQueries({ queryKey: outsideAiKeys.log() });
      const previous = queryClient.getQueryData<LogData>(outsideAiKeys.log());
      queryClient.setQueryData<LogData>(outsideAiKeys.log(), (data) => (data ? { ...data, rows: patch(data.rows) } : data));
      return { previous };
    },
    [queryClient],
  );
}

function useLogMutation<V>(run: (variables: V) => Promise<void>, patch: (rows: OutsideLogRow[], variables: V) => OutsideLogRow[]) {
  const queryClient = useQueryClient();
  const patchRows = usePatchRows();
  return useMutation({
    mutationFn: run,
    onMutate: (variables: V) => patchRows((rows) => patch(rows, variables)),
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(outsideAiKeys.log(), context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: outsideAiKeys.log() }),
  });
}

export function useSetLogRead() {
  return useLogMutation(
    ({ rowIds, read }: { rowIds: number[]; read: boolean }) => outsideLogRepository.setRead(rowIds, read),
    (rows, { rowIds, read }) => {
      const ids = new Set(rowIds);
      const at = read ? new Date().toISOString() : null;
      return rows.map((row) => (ids.has(row.id) ? { ...row, readAt: at } : row));
    },
  );
}

export function useMarkAllLogRead() {
  return useLogMutation(
    (_: undefined) => outsideLogRepository.markAllRead(),
    (rows) => {
      const at = new Date().toISOString();
      return rows.map((row) => (row.readAt ? row : { ...row, readAt: at }));
    },
  );
}

export function useSetLogPinned() {
  return useLogMutation(
    ({ rowIds, pinned }: { rowIds: number[]; pinned: boolean }) => outsideLogRepository.setPinned(rowIds, pinned),
    (rows, { rowIds, pinned }) => {
      const ids = new Set(rowIds);
      const at = pinned ? new Date().toISOString() : null;
      return rows.map((row) => (ids.has(row.id) ? { ...row, pinnedAt: at } : row));
    },
  );
}

export function useRemoveLogRows() {
  return useLogMutation(
    ({ rowIds }: { rowIds: number[] }) => outsideLogRepository.remove(rowIds),
    (rows, { rowIds }) => {
      const ids = new Set(rowIds);
      return rows.filter((row) => !ids.has(row.id));
    },
  );
}

export function useClearUnpinnedLog() {
  return useLogMutation(
    (_: undefined) => outsideLogRepository.clearUnpinned(),
    (rows) => rows.filter((row) => row.pinnedAt !== null),
  );
}

/**
 * Keeps the log and the pending approvals current while the page is open: a
 * new line from an outside AI refreshes them (Realtime, own rows only).
 */
export function useOutsideLogLive(userId: string | null): void {
  const queryClient = useQueryClient();
  const onEvent = useCallback(
    (event: OutsideLiveEvent) => {
      void queryClient.invalidateQueries({ queryKey: outsideAiKeys.log() });
      if (event.status !== 'running') {
        void queryClient.invalidateQueries({ queryKey: outsideAiKeys.pending() });
        void queryClient.invalidateQueries({ queryKey: outsideAiKeys.questions() });
      }
    },
    [queryClient],
  );
  useOutsideLiveEvents(userId, onEvent, 'outside-ai-log');
}
