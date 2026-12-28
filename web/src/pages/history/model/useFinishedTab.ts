import type { StudyStyle } from '@domain/study-style';
import { useStudyStyle } from '@entities/profile';
import { toTaskCardModel, useFinishedCounts, useFinishedTaskPages, type Task, type TaskCardModel } from '@entities/task';
import { formatLongDate, localDateOf, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useMemo } from 'react';

export interface FinishedSection {
  key: string;
  title: string;
  cards: TaskCardModel[];
}

/** Finished work grouped by the day it was finished (its due day when that is unknown), newest first. */
function groupByDay(tasks: readonly Task[], today: string, studyStyle: StudyStyle): FinishedSection[] {
  const groups = new Map<string, TaskCardModel[]>();
  for (const task of tasks) {
    const day = task.completedAt ? localDateOf(task.completedAt) : task.dueDate;
    groups.set(day, [...(groups.get(day) ?? []), toTaskCardModel(task, today, undefined, [], studyStyle)]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, cards]) => ({ key: day, title: day === today ? 'Bugün' : formatLongDate(day), cards }));
}

export function useFinishedTab() {
  const today = useToday();
  const query = useFinishedTaskPages();
  const counts = useFinishedCounts();
  const studyStyle = useStudyStyle();
  const tasks = useMemo(() => (query.data?.pages ?? []).flat(), [query.data]);
  const sections = useMemo(() => groupByDay(tasks, today, studyStyle), [studyStyle, tasks, today]);

  return {
    isLoading: query.isPending,
    error: query.data === undefined && query.isError ? describeError(query.error) : null,
    retry: () => void query.refetch(),
    sections,
    stats: counts.data ?? null,
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => {
      if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
    },
  };
}
