import type { IsoDate } from '@contracts/enums.contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { examRepository } from '../data/exam.repository';

export const examKeys = {
  all: ['exams'] as const,
  upcoming: (today: IsoDate) => [...examKeys.all, 'upcoming', today] as const,
  between: (from: IsoDate, to: IsoDate) => [...examKeys.all, 'between', from, to] as const,
  forCourse: (courseId: string) => [...examKeys.all, 'course', courseId] as const,
  topics: (examId: string) => [...examKeys.all, 'topics', examId] as const,
};

/** Which topics an exam covers, by id. */
export function useExamTopicIds(examId: string) {
  return useQuery({
    queryKey: examKeys.topics(examId),
    queryFn: () => examRepository.listTopicIds(examId),
  });
}

/**
 * Sets the whole list at once. Everything that reads an exam's topics — the
 * exam screen, the course page's count — is refreshed; the feature layer
 * refreshes whatever else does.
 */
export function useSetExamTopics() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...examKeys.all, 'set-topics'],
    networkMode: 'always',
    mutationFn: ({ examId, topicIds }: { examId: string; topicIds: readonly string[] }) =>
      examRepository.setTopics(examId, topicIds),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: examKeys.all }),
  });
}

export function useCourseExams(courseId: string) {
  return useQuery({
    queryKey: examKeys.forCourse(courseId),
    queryFn: () => examRepository.listForCourse(courseId),
  });
}

/** Exams inside a date range: a month's exam weeks, a week's exam days. */
export function useExamsBetween(from: IsoDate, to: IsoDate) {
  return useQuery({
    queryKey: examKeys.between(from, to),
    queryFn: () => examRepository.listBetween(from, to),
    staleTime: 10 * 60_000,
  });
}

export function useUpcomingExams(today: IsoDate) {
  return useQuery({
    queryKey: examKeys.upcoming(today),
    queryFn: () => examRepository.listUpcoming(today),
    staleTime: 10 * 60_000, // exam dates rarely change
  });
}

