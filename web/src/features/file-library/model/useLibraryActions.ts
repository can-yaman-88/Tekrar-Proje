import {
  type AttachmentCategory,
  attachmentRepository,
  type FolderRef,
  type LibraryFile,
  type LibraryPlaces,
  normalizeUrl,
  rejectionMessage,
  useAddAttachment,
  useRemoveFiles,
  useScanFile,
  useUpdateFiles,
} from '@entities/attachment';
import { startOutsideAi } from '@entities/outside-ai';
import { assistantAskPath } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { AppError, describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { type Destination, destinationFor, destinationLabel, draftUploads, newAttachmentOf, newLinkOf, type UploadDraft } from './drafts';

const BUCKET = 'attachments';

/** What a study shortcut asks the assistant, about one file or several. */
export type AskKind = 'summary' | 'quiz' | 'formulas' | 'cards' | 'ask';

/** "\"Gauss notları\"" for one file, "3 dosya" for several. */
export function filesLabel(files: readonly Pick<LibraryFile, 'title'>[]): string {
  const [only] = files;
  return files.length === 1 && only ? `"${only.title}"` : `${files.length} dosya`;
}

export function askText(kind: AskKind, files: readonly Pick<LibraryFile, 'title'>[]): string {
  const [only] = files;
  const single = files.length === 1 && only ? only.title : null;
  const subject = single ? `"${single}" dosyasını` : `Bu ${files.length} dosyayı`;
  const from = single ? `"${single}" dosyasından` : `Bu ${files.length} dosyadan`;
  switch (kind) {
    case 'summary':
      return `${subject} özetle: ana fikirler, tanımlar, formüller ve sınavda dikkat edilecekler.`;
    case 'quiz':
      return `${from} 10 soruluk bir mini sınav hazırla.`;
    case 'formulas':
      return `${from} bir formül kağıdı çıkar.`;
    case 'cards':
      return `${from} kart çıkar: tanımlar, formüller ve sınavda dikkat edilecekler.`;
    case 'ask':
      return single ? `"${single}" hakkında: ` : 'Bu dosyalar hakkında: ';
  }
}

/** "Hafta 3 problemleri.pdf": a stored file's own name when it leaves the app. */
function downloadName(file: LibraryFile): string {
  const extension = file.mimeType === 'application/pdf' ? 'pdf' : file.mimeType === 'image/png' ? 'png' : file.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const base = file.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'dosya';
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
}

function clickDownload(url: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

export type LibraryDialog =
  | { kind: 'category'; files: LibraryFile[] }
  | { kind: 'move'; files: LibraryFile[] }
  | { kind: 'rename'; file: LibraryFile }
  | { kind: 'upload'; drafts: UploadDraft[] }
  | { kind: 'link' };

export interface LibraryActionsOptions {
  folder: FolderRef;
  places: LibraryPlaces | undefined;
}

/**
 * Everything that can be done with files of the library, one or many at a
 * time: look, download, mark, move, scan, delete, ask the assistant about,
 * and add new ones into the folder on screen.
 */
export function useLibraryActions({ folder, places }: LibraryActionsOptions) {
  const navigate = useNavigate();
  const reportError = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);
  const update = useUpdateFiles({ onError: reportError });
  const remove = useRemoveFiles({ onError: reportError });
  const scan = useScanFile();
  const add = useAddAttachment({ onError: reportError });

  const [preview, setPreview] = useState<{ file: LibraryFile; url: string | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scanning, setScanning] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<LibraryDialog | null>(null);
  const [uploading, setUploading] = useState(0);

  const addressOf = useCallback(async (file: LibraryFile, downloadAs?: string): Promise<string> => {
    if (!file.storagePath) throw new AppError('not_found', 'Dosya henüz yüklenmemiş.');
    return attachmentRepository.signedUrl(BUCKET, file.storagePath, downloadAs);
  }, []);

  const withBusy = useCallback(
    async (file: LibraryFile, work: () => Promise<void>) => {
      setBusyId(file.id);
      try {
        await work();
      } catch (error) {
        reportError(error);
      } finally {
        setBusyId(null);
      }
    },
    [reportError],
  );

  const open = useCallback(
    (file: LibraryFile) => {
      if (file.kind === 'link') {
        if (file.url) window.open(file.url, '_blank', 'noopener,noreferrer');
        return;
      }
      setPreview({ file, url: null });
      addressOf(file).then(
        (url) => setPreview((current) => (current?.file.id === file.id ? { file, url } : current)),
        (error: unknown) => {
          setPreview(null);
          reportError(error);
        },
      );
    },
    [addressOf, reportError],
  );

  const download = useCallback(
    (file: LibraryFile) => {
      if (file.kind === 'link') {
        open(file);
        return;
      }
      void withBusy(file, async () => clickDownload(await addressOf(file, downloadName(file))));
    },
    [addressOf, open, withBusy],
  );

  /** Several files, one after the other: the browser asks once, then lets them through. */
  const downloadMany = useCallback(
    async (files: readonly LibraryFile[]) => {
      const stored = files.filter((file) => file.kind === 'file');
      for (const file of stored) {
        try {
          clickDownload(await addressOf(file, downloadName(file)));
          await new Promise((resolve) => setTimeout(resolve, 350));
        } catch (error) {
          reportError(error);
        }
      }
      if (stored.length < files.length) showToast('Linkler indirilemez; yalnızca dosyalar indirildi.', 'info');
    },
    [addressOf, reportError],
  );

  const change = useCallback(
    (files: readonly LibraryFile[], changes: Parameters<typeof update.mutate>[0]['changes']) => {
      if (files.length > 0) update.mutate({ ids: files.map((file) => file.id), changes });
    },
    [update],
  );

  const runScan = useCallback(
    (file: LibraryFile) => {
      setScanning((current) => new Set(current).add(file.id));
      showToast(`"${file.title}" taranıyor; uzun PDF’ler bir iki dakika sürebilir.`, 'info');
      scan.mutate(file.id, {
        onSuccess: (result) =>
          showToast(
            `"${file.title}" tarandı${result.pages ? ` (${result.pagesRead && result.pagesRead < result.pages ? `ilk ${result.pagesRead}/${result.pages}` : result.pages} sayfa)` : ''}. Asistan bundan sonra bu metni kullanır.`,
            'success',
          ),
        onError: reportError,
        onSettled: () =>
          setScanning((current) => {
            const next = new Set(current);
            next.delete(file.id);
            return next;
          }),
      });
    },
    [reportError, scan],
  );

  const removeMany = useCallback(
    async (files: readonly LibraryFile[]) => {
      if (files.length === 0) return;
      const confirmed = await confirmAction({
        title: files.length === 1 ? 'Dosya silinsin mi?' : `${files.length} dosya silinsin mi?`,
        message:
          files.length === 1
            ? `${filesLabel(files)} silinecek; görev ve konu ekranlarından da kalkar.`
            : 'Seçilen dosyalar silinecek; görev ve konu ekranlarından da kalkar.',
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (!confirmed) return;
      remove.mutate(files.map((file) => file.id));
      if (preview && files.some((file) => file.id === preview.file.id)) setPreview(null);
    },
    [preview, remove],
  );

  const ask = useCallback(
    (kind: AskKind, files: readonly LibraryFile[]) => {
      if (files.length === 0) return;
      navigate(
        assistantAskPath(
          askText(kind, files),
          files.slice(0, 20).map((file) => ({ kind: 'attachment' as const, id: file.id })),
          kind === 'quiz' || kind === 'formulas' || kind === 'cards' ? { needs: 'files' } : {},
        ),
      );
    },
    [navigate],
  );

  /** The same shortcut, to an outside AI over MCP: the files go with the question, the work shows here live. */
  const askOutside = useCallback((kind: AskKind, files: readonly LibraryFile[]) => {
    if (files.length === 0) return;
    const [only] = files;
    startOutsideAi({
      text: kind === 'ask' ? `${files.length === 1 && only ? `"${only.title}" dosyası` : `Bu ${files.length} dosya`} hakkında sorularım var; önce oku, sonra soruyu bana sor.` : askText(kind, files),
      refs: files.slice(0, 20).map((file) => ({ kind: 'attachment' as const, id: file.id })),
      needs: kind === 'quiz' || kind === 'formulas' || kind === 'cards' ? 'files' : null,
    });
  }, []);

  const pickFiles = useCallback((list: readonly File[]) => {
    if (list.length === 0) return;
    const { drafts, rejected } = draftUploads(list);
    const message = rejectionMessage(rejected);
    if (message) showToast(message, 'danger');
    if (drafts.length > 0) setDialog({ kind: 'upload', drafts });
  }, []);

  const upload = useCallback(
    (drafts: readonly UploadDraft[], destination: Destination) => {
      setDialog(null);
      setUploading((count) => count + drafts.length);
      for (const draft of drafts) {
        add.mutate(newAttachmentOf(draft, destination), { onSettled: () => setUploading((count) => Math.max(0, count - 1)) });
      }
      showToast(
        `${filesLabel(drafts)} yükleniyor → ${destinationLabel(destination, places)}`,
        'info',
      );
    },
    [add, places],
  );

  const addLink = useCallback(
    (input: { url: string; title: string; suggested: string | null; destination: Destination; category: AttachmentCategory | null }): string | null => {
      const url = normalizeUrl(input.url);
      if (!url) return 'Geçerli bir web adresi yaz; örneğin https://www.youtube.com/…';
      add.mutate(newLinkOf(url, input.title, input.suggested, input.destination, input.category));
      setDialog(null);
      return null;
    },
    [add],
  );

  const defaultDestination = useMemo(() => destinationFor(folder, places), [folder, places]);

  return {
    busyId,
    scanning,
    uploading,
    defaultDestination,
    preview,
    closePreview: () => setPreview(null),
    dialog,
    closeDialog: () => setDialog(null),
    askOutside,

    open,
    download,
    downloadMany,
    star: (files: readonly LibraryFile[], on: boolean) => change(files, { starred: on }),
    setCategory: (files: readonly LibraryFile[], category: AttachmentCategory) => {
      change(files, { category });
      setDialog(null);
    },
    move: (files: readonly LibraryFile[], destination: Destination) => {
      change(files, {
        place: {
          topicId: destination.topicId,
          courseId: destination.courseId,
          projectId: destination.projectId ?? null,
          projectPageId: destination.projectPageId ?? null,
        },
      });
      setDialog(null);
      showToast(`${filesLabel(files)} taşındı → ${destinationLabel(destination, places)}`, 'success');
    },
    setNoHandwriting: (files: readonly LibraryFile[], on: boolean) =>
      change(
        files.filter((file) => file.mimeType === 'application/pdf'),
        { noHandwriting: on },
      ),
    rename: (file: LibraryFile, title: string): string | null => {
      const clean = title.replace(/\s+/g, ' ').trim();
      if (!clean) return 'Bir ad yaz.';
      change([file], { title: clean.slice(0, 200) });
      setDialog(null);
      return null;
    },
    scan: runScan,
    remove: (files: readonly LibraryFile[]) => void removeMany(files),
    ask,

    pickFiles,
    upload,
    addLink,
    openCategory: (files: LibraryFile[]) => setDialog({ kind: 'category', files }),
    openMove: (files: LibraryFile[]) => setDialog({ kind: 'move', files }),
    openRename: (file: LibraryFile) => setDialog({ kind: 'rename', file }),
    openLink: () => setDialog({ kind: 'link' }),
  };
}

export type LibraryActions = ReturnType<typeof useLibraryActions>;
