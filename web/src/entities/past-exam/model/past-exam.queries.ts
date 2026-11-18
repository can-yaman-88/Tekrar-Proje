import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type PaperChanges, pastExamRepository, type QuestionChanges } from '../data/past-exam.repository';
import { isAnalyzing, type PastPaper } from '../domain/past-exam';

export const pastExamKeys = {
  all: ['past-exams'] as const,
  papers: () => [...pastExamKeys.all, 'papers'] as const,
  questions: () => [...pastExamKeys.all, 'questions'] as const,
  courseTopics: (courseId: string) => [...pastExamKeys.all, 'course-topics', courseId] as const,
};

/** Past papers; asked again every few seconds while one is being split. */
export function usePastPapers() {
  return useQuery({
    queryKey: pastExamKeys.papers(),
    queryFn: () => pastExamRepository.listPapers(),
    refetchInterval: (query) => ((query.state.data as PastPaper[] | undefined)?.some(isAnalyzing) ? 4_000 : false),
  });
}

export function usePastQuestions() {
  return useQuery({ queryKey: pastExamKeys.questions(), queryFn: () => pastExamRepository.listQuestions() });
}

export function usePastExamCourseTopics(courseId: string | null) {
  return useQuery({
    queryKey: pastExamKeys.courseTopics(courseId ?? 'none'),
    queryFn: () => pastExamRepository.courseTopics(courseId ?? ''),
    enabled: courseId !== null,
    staleTime: 5 * 60_000,
  });
}

function usePastExamWrite<TVariables, TResult = void>(name: string, mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...pastExamKeys.all, name],
    networkMode: 'always',
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: pastExamKeys.all }),
  });
}

/** Split a paper into its questions (again). The page shows it running at once. */
export function useAnalyzePaper() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...pastExamKeys.all, 'analyze'],
    networkMode: 'always',
    mutationFn: (attachmentId: string) => pastExamRepository.analyze(attachmentId),
    onMutate: (attachmentId) => {
      queryClient.setQueryData<PastPaper[]>(pastExamKeys.papers(), (papers) =>
        papers?.map((paper) =>
          paper.attachmentId === attachmentId
            ? {
                ...paper,
                analysis: {
                  label: paper.analysis?.label ?? null,
                  examKind: paper.analysis?.examKind ?? null,
                  examYear: paper.analysis?.examYear ?? null,
                  status: 'running',
                  error: null,
                  method: paper.analysis?.method ?? null,
                  pages: paper.analysis?.pages ?? null,
                  questionCount: paper.analysis?.questionCount ?? 0,
                  startedAt: new Date().toISOString(),
                  analyzedAt: paper.analysis?.analyzedAt ?? null,
                },
              }
            : paper,
        ),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: pastExamKeys.all }),
  });
}

export const useUpdatePaper = () =>
  usePastExamWrite('update-paper', ({ attachmentId, changes }: { attachmentId: string; changes: PaperChanges }) =>
    pastExamRepository.updatePaper(attachmentId, changes),
  );
export const useRemoveAnalysis = () => usePastExamWrite('remove-analysis', (attachmentId: string) => pastExamRepository.removeAnalysis(attachmentId));
export const useUpdateQuestion = () =>
  usePastExamWrite('update-question', ({ id, changes }: { id: string; changes: QuestionChanges }) => pastExamRepository.updateQuestion(id, changes));
export const useAddQuestion = () =>
  usePastExamWrite(
    'add-question',
    (input: Parameters<typeof pastExamRepository.addQuestion>[0]) => pastExamRepository.addQuestion(input),
  );
export const useRemoveQuestion = () => usePastExamWrite('remove-question', (id: string) => pastExamRepository.removeQuestion(id));
