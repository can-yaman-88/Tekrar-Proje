import type { IsoDate } from '@contracts/enums.contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type CourseDraft, courseRepository } from '../data/course.repository';

export const courseKeys = {
  all: ['courses'] as const,
  withStats: (today: IsoDate) => [...courseKeys.all, 'stats', today] as const,
  detail: (courseId: string) => [...courseKeys.all, 'detail', courseId] as const,
  terms: () => [...courseKeys.all, 'terms'] as const,
};

export function useCourse(courseId: string) {
  return useQuery({
    queryKey: courseKeys.detail(courseId),
    queryFn: () => courseRepository.getById(courseId),
  });
}

export function useCourses(today: IsoDate) {
  return useQuery({
    queryKey: courseKeys.withStats(today),
    queryFn: () => courseRepository.listWithStats(today),
    staleTime: 5 * 60_000,
  });
}

/** Week 1 of every course, for "bu hafta dönemin kaçıncı haftası". */
export function useCourseTerms() {
  return useQuery({ queryKey: courseKeys.terms(), queryFn: () => courseRepository.listTerms() });
}

export const courseMutationKeys = {
  create: [...courseKeys.all, 'create'] as const,
  update: [...courseKeys.all, 'update'] as const,
  remove: [...courseKeys.all, 'delete'] as const,
  generalStudy: [...courseKeys.all, 'general-study'] as const,
  archive: [...courseKeys.all, 'archive'] as const,
  termStart: [...courseKeys.all, 'term-start'] as const,
};

export function useCreateCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.create,
    networkMode: 'always',
    mutationFn: ({ draft, termStartDate = null }: { draft: CourseDraft; termStartDate?: string | null }) =>
      courseRepository.create(draft, termStartDate),
    // Pickers, folders and the setup steps all list courses.
    onSettled: () => queryClient.invalidateQueries(),
  });
}

export function useUpdateCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.update,
    networkMode: 'always',
    mutationFn: ({ courseId, draft }: { courseId: string; draft: CourseDraft }) => courseRepository.update(courseId, draft),
    // Its name and colour are on every task, note and card.
    onSettled: () => queryClient.invalidateQueries(),
  });
}

/** "Konusuz planla": from the next plan on, the course gets one general sitting a week. */
export function useSetGeneralStudy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.generalStudy,
    networkMode: 'always',
    mutationFn: ({ courseId, on }: { courseId: string; on: boolean }) => courseRepository.setGeneralStudy(courseId, on),
    onSettled: () => queryClient.invalidateQueries({ queryKey: courseKeys.all }),
  });
}

export function useSetTermStart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.termStart,
    mutationFn: ({ courseIds, termStartDate }: { courseIds: readonly string[]; termStartDate: string }) =>
      courseRepository.setTermStart(courseIds, termStartDate),
    onSettled: () => queryClient.invalidateQueries({ queryKey: courseKeys.all }),
  });
}

export function useSetCourseArchived() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.archive,
    mutationFn: ({ courseId, archived, courseName }: { courseId: string; archived: boolean; courseName?: string }) =>
      courseRepository.setArchived(courseId, archived, courseName),
    onSettled: () => queryClient.invalidateQueries(),
  });
}

export function useDeleteCourse() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: courseMutationKeys.remove,
    mutationFn: (courseId: string) => courseRepository.remove(courseId),
    // Tasks, topics, exams and timetable rows go with it, so refresh everything.
    onSettled: () => queryClient.invalidateQueries(),
  });
}
