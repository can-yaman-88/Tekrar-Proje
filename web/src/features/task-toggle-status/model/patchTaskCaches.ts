import { taskKeys, type Task } from '@entities/task';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

export type TaskCacheSnapshot = [QueryKey, unknown][];

const isTask = (value: unknown): value is Task =>
  typeof value === 'object' && value !== null && 'id' in value && 'status' in value && 'topic' in value;

/**
 * Applies a change to one task wherever it is cached — the day's board, the
 * week, the backlog, a group's steps, its own page — so a tick shows on every
 * screen at once. Returns what to put back if the server says no.
 */
export function patchTaskCaches(
  queryClient: QueryClient,
  taskId: string,
  patch: (task: Task) => Task,
): TaskCacheSnapshot {
  const snapshot = queryClient.getQueriesData<unknown>({ queryKey: taskKeys.all });
  for (const [key, value] of snapshot) {
    if (Array.isArray(value)) {
      if (value.some((item) => isTask(item) && item.id === taskId)) {
        queryClient.setQueryData(
          key,
          value.map((item: unknown) => (isTask(item) && item.id === taskId ? patch(item) : item)),
        );
      }
    } else if (isTask(value) && value.id === taskId) {
      queryClient.setQueryData(key, patch(value));
    }
  }
  return snapshot;
}

export function restoreTaskCaches(queryClient: QueryClient, snapshot: TaskCacheSnapshot | undefined): void {
  for (const [key, value] of snapshot ?? []) queryClient.setQueryData(key, value);
}
