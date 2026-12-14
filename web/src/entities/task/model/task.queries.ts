import type { IsoDate } from '@contracts/enums.contract';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type NewTask, taskRepository } from '../data/task.repository';
import { taskKeys } from './task.keys';

export function useTask(taskId: string | null) {
  return useQuery({
    queryKey: taskKeys.detail(taskId ?? 'none'),
    queryFn: () => taskRepository.getById(taskId ?? ''),
    enabled: taskId !== null,
  });
}

/** The steps of one task, in the order they were written; one cache for every screen that shows them. */
export function useTaskSteps(taskId: string | null) {
  return useQuery({
    queryKey: taskKeys.subtasks(taskId ?? 'none'),
    queryFn: () => taskRepository.listSubtasks(taskId ?? ''),
    enabled: taskId !== null,
  });
}

/** Everything due between two days, closed work included. */
export function useWeekTasks(from: IsoDate, to: IsoDate) {
  return useQuery({
    queryKey: taskKeys.week(from, to),
    queryFn: () => taskRepository.listBetween(from, to),
  });
}

/** The week board's work: due in the days, or finished in them (@domain/day-work). */
export function useWeekWork(from: IsoDate, to: IsoDate) {
  return useQuery({
    queryKey: [...taskKeys.week(from, to), 'work'],
    queryFn: () => taskRepository.listWorkBetween(from, to),
  });
}

/** The pile of work that is past due and still open. */
export function useBacklog(before: IsoDate) {
  return useQuery({
    queryKey: taskKeys.backlog(before),
    queryFn: () => taskRepository.listBacklog(before),
  });
}

/** The day's board: due today or overdue, today's finished work, and homework still ahead. */
export function useMissionTasks(today: IsoDate) {
  return useQuery({
    queryKey: taskKeys.mission(today),
    queryFn: () => taskRepository.listMission(today),
  });
}

/** Every task of one topic — the topic screen's own list. */
export function useTopicTasks(topicId: string) {
  return useQuery({
    queryKey: taskKeys.forTopic(topicId),
    queryFn: () => taskRepository.listForTopic(topicId),
  });
}


/** Finished work since a day, for the capacity learner. */
export function useCompletedSince(since: IsoDate) {
  return useQuery({
    queryKey: taskKeys.completedSince(since),
    queryFn: () => taskRepository.listCompletedSince(since),
  });
}

const HISTORY_PAGE_SIZE = 40;

/** Finished work, a page at a time, newest first. */
export function useFinishedTaskPages() {
  return useInfiniteQuery({
    queryKey: taskKeys.history(),
    queryFn: ({ pageParam }) => taskRepository.listFinishedPage(pageParam, HISTORY_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.length < HISTORY_PAGE_SIZE ? undefined : allPages.length),
  });
}

/** The real totals, not the length of what happens to be loaded. */
export function useFinishedCounts() {
  return useQuery({ queryKey: taskKeys.historyCounts(), queryFn: () => taskRepository.countFinished() });
}

/** Tasks written by the app under its own ids (a note's to-do lines taken out); every task list reads again. */
export function useCreateTasks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...taskKeys.all, 'create-many'],
    mutationFn: (tasks: readonly NewTask[]) => taskRepository.createMany(tasks),
    onSettled: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });
}
