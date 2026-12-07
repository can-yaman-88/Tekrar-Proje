import {
  attachmentRepository,
  type FileChanges,
  type FolderRef,
  type LibraryFile,
  useFileLibrary,
  useFileNote,
  useFileThumbnails,
  useLibraryPlaces,
  useRemoveFiles,
  useSetFileNote,
  useUpdateFiles,
} from '@entities/attachment';
import { useDocumentOfAttachment } from '@entities/assistant';
import { useAnalyzePaper, usePastPapers } from '@entities/past-exam';
import { useLibraryActions } from '@features/file-library';
import { paths } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';

/** The folder a file sits in: what "upload here" and the library's actions start from. */
function folderOf(file: LibraryFile | null): FolderRef {
  if (file?.topicId) return { kind: 'topic', id: file.topicId };
  if (file?.courseId) return { kind: 'course', id: file.courseId };
  return { kind: 'general' };
}

/**
 * A file of the library on its own page: everything the library can do with
 * it, its place and kind edited in one form, the student's note, and where it
 * is used — its task, its past-exam analysis, the assistant document it was
 * saved from.
 */
export function useFileDetailPage(fileId: string) {
  const today = useToday();
  const navigate = useNavigate();
  const library = useFileLibrary();
  const places = useLibraryPlaces(today);
  const file = useMemo(() => library.data?.find((row) => row.id === fileId) ?? null, [library.data, fileId]);
  const actions = useLibraryActions({ folder: folderOf(file), places: places.data });
  const report = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);

  const update = useUpdateFiles({ onError: report });
  const remove = useRemoveFiles({ onError: report });
  const note = useFileNote(file ? file.id : null);
  const setNote = useSetFileNote();
  const thumbnails = useFileThumbnails(file ? [file] : []);

  const papers = usePastPapers();
  const analyze = useAnalyzePaper();
  const paper = papers.data?.find((row) => row.attachmentId === fileId) ?? null;
  const document = useDocumentOfAttachment(fileId, file?.origin === 'assistant_doc');

  // Cache first <= 30 pages as JPEG previews when a PDF is opened so outside AIs can read vector pages (§3.6).
  useEffect(() => {
    if (!file || file.kind !== 'file' || file.mimeType !== 'application/pdf' || !file.storagePath) return;
    void attachmentRepository.ensurePreviews(file.id, file.storagePath);
  }, [file]);

  return {
    today,
    isLoading: library.isPending,
    error: library.isError && !library.data ? describeError(library.error) : null,
    retry: () => void library.refetch(),
    file,
    places: places.data,
    actions,
    thumbnail: file?.storagePath ? (thumbnails.data?.[file.storagePath] ?? null) : null,

    /** Name, address, kind and place, saved together. */
    save: (changes: FileChanges, onSaved?: () => void) => {
      if (!file || Object.keys(changes).length === 0) return;
      update.mutate(
        { ids: [file.id], changes },
        {
          onSuccess: () => {
            showToast('Dosya kaydedildi.', 'success');
            onSaved?.();
          },
        },
      );
    },
    saving: update.isPending,

    note: {
      value: note.data?.note ?? '',
      loading: note.isPending,
      /** False while the database does not keep notes yet (before its migration). */
      ready: note.data?.ready ?? true,
      saving: setNote.isPending,
      save: (text: string) => {
        if (!file) return;
        setNote.mutate({ id: file.id, note: text }, { onSuccess: () => showToast('Not kaydedildi.', 'success'), onError: report });
      },
    },

    remove: async () => {
      if (!file) return;
      const confirmed = await confirmAction({
        title: 'Dosya silinsin mi?',
        message: `"${file.title}" silinecek; görev ve konu ekranlarından da kalkar.${file.kind === 'file' ? ' Dosya sunucudan da silinir.' : ''}`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (!confirmed) return;
      remove.mutate([file.id], { onSuccess: () => showToast(`"${file.title}" silindi.`, 'success') });
      void navigate(paths.files, { replace: true });
    },

    /** Its past-exam analysis: shown for exam files and for any file sent there once. */
    exam: {
      paper,
      loading: papers.isPending,
      running: analyze.isPending && analyze.variables === fileId,
      analyze: () => {
        if (!file) return;
        showToast(`"${file.title}" sorularına ayrılıyor; taranmış bir kağıt bir iki dakika sürebilir.`, 'info');
        analyze.mutate(file.id, {
          onSuccess: (result) =>
            result.status === 'done'
              ? showToast(`${result.questionCount} soru bulundu; Sınav analizinde.${result.note ? ` ${result.note}` : ''}`, 'success')
              : showToast(result.note ?? 'Kağıt sorularına ayrılamadı; Sınav analizinde yeniden deneyebilirsin.', 'danger'),
          onError: report,
        });
      },
    },
    /** The assistant's document this PDF was saved from. */
    /** The assistant's document or quiz the file was kept from: a link back to its page. */
    source: document.data ?? null,
  };
}

export type FileDetailPageModel = ReturnType<typeof useFileDetailPage>;
