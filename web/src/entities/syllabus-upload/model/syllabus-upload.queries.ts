import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { syllabusUploadRepository } from '../data/syllabus-upload.repository';
import { type ApprovedFindings, isUploadPending, isUploadVisible, type SyllabusUpload } from '../domain/syllabus-upload';

export const syllabusKeys = {
  all: ['syllabus-uploads'] as const,
  recent: () => [...syllabusKeys.all, 'recent'] as const,
  waiting: () => [...syllabusKeys.all, 'waiting'] as const,
};

export function useRecentUploads() {
  return useQuery({
    queryKey: syllabusKeys.recent(),
    queryFn: () => syllabusUploadRepository.listRecent(),
    // Finished-and-seen uploads drop out of the board on their own.
    select: (uploads) => uploads.filter((upload) => isUploadVisible(upload)),
    // While something is parsing, poll so the status board updates on its own.
    refetchInterval: (query) => (query.state.data?.some(isUploadPending) ? 3_000 : false),
  });
}

export function useRemoveUpload() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (upload: Pick<SyllabusUpload, 'id' | 'storagePath'>) => syllabusUploadRepository.remove(upload),
    onSettled: () => queryClient.invalidateQueries({ queryKey: syllabusKeys.all }),
  });
}

/** Exams and hand-ins read off a syllabus that still wait for the student's yes. */
export function useWaitingFindings() {
  return useQuery({ queryKey: syllabusKeys.waiting(), queryFn: () => syllabusUploadRepository.listWaitingFindings(), staleTime: 60_000 });
}

export function useSettleFindings() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always' as const,
    mutationFn: ({ uploadId, approved }: { uploadId: string; approved: ApprovedFindings }) => syllabusUploadRepository.settleFindings(uploadId, approved),
    // New exams and homework show on every screen.
    onSettled: () => queryClient.invalidateQueries(),
  });
}
