import type { IsoDate } from '@contracts/enums.contract';
import { useStudyStyle } from '@entities/profile';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { progressRepository } from '../data/progress.repository';
import { reviewRepository } from '../data/review.repository';
import { topicRepository } from '../data/topic.repository';

export const topicKeys = {
  all: ['topics'] as const,
  forCourse: (courseId: string) => [...topicKeys.all, 'course', courseId] as const,
  radar: () => [...topicKeys.all, 'radar'] as const,
  detail: (topicId: string) => [...topicKeys.all, 'detail', topicId] as const,
  briefing: (topicId: string) => [...topicKeys.all, 'briefing', topicId] as const,
};

/** The review history lives apart from topics so a review can refresh both at once. */
export const reviewKeys = {
  all: ['topic-reviews'] as const,
  forTopic: (topicId: string) => [...reviewKeys.all, 'topic', topicId] as const,
  since: (since: IsoDate) => [...reviewKeys.all, 'since', since] as const,
};

/** Per-course trajectory data; the maths lives in `@domain/progress`. */
export function useCourseProgress(today: IsoDate) {
  const studyStyle = useStudyStyle();
  return useQuery({
    queryKey: [...topicKeys.all, 'progress', today, studyStyle],
    queryFn: () => progressRepository.loadCourses(today, studyStyle),
  });
}

/** Every topic in the study loop, soonest review first. */
export function useReviewRadar() {
  return useQuery({ queryKey: topicKeys.radar(), queryFn: () => topicRepository.listReviewRadar() });
}

/** A course's topics; `enabled` false while no course is picked yet. */
export function useCourseTopics(courseId: string, enabled = true) {
  return useQuery({
    queryKey: topicKeys.forCourse(courseId),
    queryFn: () => topicRepository.listForCourse(courseId),
    enabled,
  });
}

/** One topic; pass null while the id is not known yet. */
export function useTopic(topicId: string | null) {
  return useQuery({
    queryKey: topicKeys.detail(topicId ?? 'none'),
    queryFn: () => topicRepository.getDetail(topicId ?? ''),
    enabled: topicId !== null,
  });
}

export function useTopicReviews(topicId: string) {
  return useQuery({ queryKey: reviewKeys.forTopic(topicId), queryFn: () => reviewRepository.listForTopic(topicId) });
}

/** Every review since a day, newest first — for "son çalışma" next to each topic in a list. */
export function useRecentReviews(since: IsoDate) {
  return useQuery({ queryKey: reviewKeys.since(since), queryFn: () => reviewRepository.listSince(since) });
}

export const topicMutationKeys = {
  add: [...topicKeys.all, 'add'] as const,
  update: [...topicKeys.all, 'update'] as const,
  remove: [...topicKeys.all, 'remove'] as const,
  setAdvancedMaterial: [...topicKeys.all, 'advanced-material'] as const,
  setInStudyCycle: [...topicKeys.all, 'study-cycle'] as const,
  saveBriefingAnswers: [...topicKeys.all, 'briefing-answers'] as const,
};

/** Pre-concept briefing + 3 pre-questions for one topic; null when none exists. */
export function useTopicBriefing(topicId: string | null) {
  return useQuery({
    queryKey: topicKeys.briefing(topicId ?? 'none'),
    queryFn: () => topicRepository.getBriefing(topicId ?? ''),
    enabled: topicId !== null && topicId.length > 0,
  });
}

/** Saves the student's optional answers to the 3 pre-questions on a Feynman task. */
export function useSaveBriefingAnswers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: topicMutationKeys.saveBriefingAnswers,
    mutationFn: ({ topicId, answers }: { topicId: string; answers: readonly string[] }) =>
      topicRepository.saveBriefingAnswers(topicId, answers),
    onSettled: (_data, _err, variables) =>
      queryClient.invalidateQueries({ queryKey: topicKeys.briefing(variables.topicId) }),
  });
}

/** "Elimde zor sorular var": the topic's own page, its course's list and the radar all show it. */
export function useSetAdvancedMaterial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: topicMutationKeys.setAdvancedMaterial,
    mutationFn: ({ topicId, hasAdvancedMaterial }: { topicId: string; hasAdvancedMaterial: boolean }) =>
      topicRepository.setAdvancedMaterial(topicId, hasAdvancedMaterial),
    onSettled: () => queryClient.invalidateQueries({ queryKey: topicKeys.all }),
  });
}

