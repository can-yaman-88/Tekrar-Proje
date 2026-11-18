import type { AttachmentMime } from '@contracts/enums.contract';
import { acceptedMime, attachmentKeys, attachmentRepository, fileTitle, MAX_ATTACHMENT_BYTES, type Rejection, rejectionMessage } from '@entities/attachment';
import { pastExamKeys, useAnalyzePaper } from '@entities/past-exam';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

/** One picked paper before it goes up. */
export interface PaperDraft {
  key: string;
  file: File;
  title: string;
  mime: AttachmentMime;
  /** A printed PDF: its own text is read, no scan is paid for (a photo is always read by a model). */
  printed: boolean;
}

export function draftPapers(files: readonly File[]): { drafts: PaperDraft[]; rejected: Rejection[] } {
  const drafts: PaperDraft[] = [];
  const rejected: Rejection[] = [];
  for (const file of files) {
    const mime = acceptedMime(file.type, file.name);
    if (!mime) rejected.push({ name: file.name, reason: 'unsupported' });
    else if (file.size > MAX_ATTACHMENT_BYTES) rejected.push({ name: file.name, reason: 'too_big' });
    else if (file.size === 0) rejected.push({ name: file.name, reason: 'unreadable' });
    else drafts.push({ key: crypto.randomUUID(), file, title: fileTitle(file.name, mime), mime, printed: mime === 'application/pdf' });
  }
  return { drafts, rejected };
}

/**
 * Past papers into the library — kind "Sınav", on their course — and each
 * sent at once to be split into its questions. The page follows the
 * analysis on the paper's own row.
 */
export function usePastExamUpload(initialFiles: readonly File[] = []) {
  const queryClient = useQueryClient();
  const analyze = useAnalyzePaper();
  const [initial] = useState(() => draftPapers(initialFiles));
  const [drafts, setDrafts] = useState<PaperDraft[]>(initial.drafts.slice(0, 10));
  const [uploading, setUploading] = useState(false);

  // Files dropped on the page that cannot go up are said once.
  useEffect(() => {
    const message = rejectionMessage(initial.rejected);
    if (message) showToast(message, 'danger');
  }, [initial]);

  const pick = useCallback((files: readonly File[]) => {
    const { drafts: picked, rejected } = draftPapers(files);
    const message = rejectionMessage(rejected);
    if (message) showToast(message, 'danger');
    setDrafts((current) => [...current, ...picked].slice(0, 10));
  }, []);

  const upload = useCallback(
    async (courseId: string | null): Promise<boolean> => {
      if (drafts.length === 0 || uploading) return false;
      setUploading(true);
      const done: string[] = [];
      try {
        for (const draft of drafts) {
          const id = crypto.randomUUID();
          await attachmentRepository.add({
            id,
            topicId: null,
            taskId: null,
            courseId,
            category: 'exam',
            noHandwriting: draft.printed && draft.mime === 'application/pdf',
            kind: 'file',
            title: draft.title.trim() || draft.file.name,
            url: null,
            file: draft.file,
            mimeType: draft.mime,
            sizeBytes: draft.file.size,
          });
          done.push(id);
        }
      } catch (error) {
        showToast(describeError(error).message, 'danger');
      } finally {
        setUploading(false);
        void queryClient.invalidateQueries({ queryKey: attachmentKeys.all });
      }
      if (done.length === 0) return false;
      await queryClient.invalidateQueries({ queryKey: pastExamKeys.papers() });
      setDrafts([]);
      showToast(`${done.length} sınav yüklendi; sorulara ayrılıyor.`, 'info');
      // Each paper is split on its own; the page shows each one's progress.
      for (const id of done) {
        analyze.mutate(id, {
          onError: (error) => showToast(describeError(error).message, 'danger'),
        });
      }
      return true;
    },
    [drafts, uploading, queryClient, analyze],
  );

  return {
    drafts,
    uploading,
    pick,
    upload,
    rename: (key: string, title: string) => setDrafts((list) => list.map((draft) => (draft.key === key ? { ...draft, title } : draft))),
    setPrinted: (key: string, printed: boolean) => setDrafts((list) => list.map((draft) => (draft.key === key ? { ...draft, printed } : draft))),
    remove: (key: string) => setDrafts((list) => list.filter((draft) => draft.key !== key)),
    clear: () => setDrafts([]),
  };
}

export type PastExamUpload = ReturnType<typeof usePastExamUpload>;
