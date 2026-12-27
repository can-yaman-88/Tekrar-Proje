import type { SyllabusIngestResponse } from '@contracts/syllabus.contract';
import { courseKeys } from '@entities/course';
import { examKeys } from '@entities/exam';
import { syllabusKeys, syllabusUploadRepository } from '@entities/syllabus-upload';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { ingestSyllabus } from '../data/syllabus.api';

/** Storage rejects anything bigger; the app says so before the round trip. */
const MAX_BYTES = 20 * 1024 * 1024;

interface PickedSyllabus {
  file: File;
  objectName: string;
}

const randomObjectName = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `${crypto.randomUUID()}.pdf`
    : `${Date.now()}-${Math.floor(Math.random() * 1_000_000_000)}.pdf`;

/** "12 konu eklendi, 5 teslim ve 2 sınav onayını bekliyor". */
export function uploadSummary(result: Pick<SyllabusIngestResponse, 'topicsAdded' | 'examsAdded' | 'findings'>): string {
  const exams = result.findings?.exams.length ?? 0;
  const deadlines = result.findings?.deadlines.length ?? 0;
  const added = [`${result.topicsAdded} konu`, result.examsAdded > 0 ? `${result.examsAdded} sınav` : null].filter(Boolean).join(', ');
  const waiting = [deadlines > 0 ? `${deadlines} teslim` : null, exams > 0 ? `${exams} sınav` : null].filter(Boolean).join(' ve ');
  return `${added} eklendi${waiting ? `, ${waiting} onayını bekliyor` : ''}`;
}

/**
 * Pick a PDF → upload to private storage → record it → ask the Edge Function
 * to parse it.
 *
 * The file is chosen *before* the mutation starts, deliberately. When picking
 * lived inside the mutation, anything that made React Query run the mutation
 * again reopened the file picker in the student's face, long after they had
 * chosen their file. Picking is a one-off interaction, not retryable work.
 */
export function useSyllabusUpload() {
  const queryClient = useQueryClient();
  const [pickedName, setPickedName] = useState<string | null>(null);
  // Set once the bytes are in storage, so a second attempt re-parses the file
  // that is already there instead of uploading it twice.
  const uploadedId = useRef<string | null>(null);

  const mutation = useMutation<SyllabusIngestResponse, Error, PickedSyllabus>({
    mutationKey: ['syllabus', 'upload'],
    // A syllabus parse costs real credits: never repeat it on their behalf.
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ file, objectName }) => {
      if (uploadedId.current === null) {
        uploadedId.current = await syllabusUploadRepository.upload({
          filename: file.name,
          bytes: await file.arrayBuffer(),
          objectName,
        });
        await queryClient.invalidateQueries({ queryKey: syllabusKeys.all });
      }
      return ingestSyllabus(uploadedId.current, todayLocal());
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: courseKeys.all }),
        queryClient.invalidateQueries({ queryKey: examKeys.all }),
        queryClient.invalidateQueries({ queryKey: syllabusKeys.all }),
      ]);
      const outOfCycle = result.outOfCycleTopics.length;
      showToast(
        `${result.courseName}: ${uploadSummary(result)}.` + (outOfCycle > 0 ? ` ${outOfCycle} konu döngü dışı başladı.` : ''),
        'success',
      );
    },
    onError: (error) => {
      // The stored row keeps its own message; the toast is for the moment.
      showToast(describeError(error).message, 'danger');
      void queryClient.invalidateQueries({ queryKey: syllabusKeys.all });
    },
  });

  const { mutate, reset, isPending } = mutation;
  const onFileChosen = useCallback(
    (file: File | null) => {
      if (isPending || !file) return;
      if (file.type !== 'application/pdf' && !file.name.toLocaleLowerCase('tr').endsWith('.pdf')) {
        showToast('Yalnızca PDF izlence yüklenebilir.', 'danger');
        return;
      }
      if (file.size > MAX_BYTES) {
        showToast('Dosya 20 MB sınırını aşıyor.', 'danger');
        return;
      }
      // A new file is a new run: the previous upload id and warnings are history.
      uploadedId.current = null;
      setPickedName(file.name);
      reset();
      mutate({ file, objectName: randomObjectName() });
    },
    [isPending, mutate, reset],
  );

  return {
    onFileChosen,
    pickedName,
    /** Parses the file already uploaded again, without asking for it again. */
    retry: () => {
      const variables = mutation.variables;
      if (variables && !mutation.isPending) mutation.mutate(variables);
    },
    canRetry: mutation.isError && mutation.variables !== undefined,
    dismissResult: () => mutation.reset(),
    isUploading: mutation.isPending,
    result: mutation.data ?? null,
    /** The upload whose exams and hand-ins were just found; null when there were none. */
    findingsUploadId: mutation.data?.findings ? mutation.data.uploadId : null,
    error: mutation.error ? describeError(mutation.error) : null,
  };
}

export type SyllabusUploadController = ReturnType<typeof useSyllabusUpload>;
