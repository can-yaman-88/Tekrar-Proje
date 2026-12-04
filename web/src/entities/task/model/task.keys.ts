import type { IsoDate } from '@contracts/enums.contract';

export const taskKeys = {
  all: ['tasks'] as const,
  mission: (today: IsoDate) => [...taskKeys.all, 'mission', today] as const,
  detail: (taskId: string) => [...taskKeys.all, 'detail', taskId] as const,
  subtasks: (taskId: string) => [...taskKeys.all, 'subtasks', taskId] as const,
  forTopic: (topicId: string) => [...taskKeys.all, 'topic', topicId] as const,
  backlog: (before: IsoDate) => [...taskKeys.all, 'backlog', before] as const,
  week: (from: IsoDate, to: IsoDate) => [...taskKeys.all, 'week', from, to] as const,
  completedSince: (since: IsoDate) => [...taskKeys.all, 'completed-since', since] as const,
  history: () => [...taskKeys.all, 'history-pages'] as const,
  historyCounts: () => [...taskKeys.all, 'history-counts'] as const,
};

/** Keys of task writes, so the error reports say which one failed. */
export const taskMutationKeys = {
  toggle: [...taskKeys.all, 'toggle'] as const,
  update: [...taskKeys.all, 'update'] as const,
  setStatus: [...taskKeys.all, 'set-status'] as const,
  remove: [...taskKeys.all, 'delete'] as const,
  setPriority: [...taskKeys.all, 'set-priority'] as const,
  setPinned: [...taskKeys.all, 'set-pinned'] as const,
  completeMixedSet: [...taskKeys.all, 'complete-mixed-set'] as const,
};

