import {
  ATTACHMENT_BUCKET,
  attachmentRepository,
  extensionFor,
  acceptedMime,
  isImage,
  isPdf,
  normalizeUrl,
  sectionsOf,
  useAddAttachment,
  useAttachmentPreviews,
  useRemoveAttachment,
  useMistakeMaterials,
  useRenameAttachment,
  useTaskMaterials,
  useTopicMaterials,
  useUpdateFiles,
  type Attachment,
  type NewAttachment,
} from '@entities/attachment';
import { taskKeys } from '@entities/task';
import { topicMistakeKeys } from '@entities/topic-mistake';
import { filePath } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { AppError, describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { fetchPageTitle } from '../data/page-title.api';
import { rejectionMessage } from '../domain/drafts';
import { draftFiles, draftLink, type AttachmentTarget } from './attachment-drafts';

export interface AttachmentListSection {
  key: string;
  /** Null on a topic's page, where everything is the topic's. */
  title: string | null;
  items: Attachment[];
}

/** The file types the picker offers; the server checks again. */
export const ACCEPTED_FILES = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

/** "Hafta 3 problemleri.pdf": a stored file's own name when it leaves the app. */
const fileNameOf = (attachment: Attachment): string => {
  const mime = acceptedMime(attachment.mimeType);
  const extension = mime ? extensionFor(mime) : 'bin';
  const base = attachment.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'ek';
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
};

const canShareFiles = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';

/** The link form: the address, an optional name, and YouTube's own name as a hint. */
function useLinkDraft(isOpen: boolean) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  // The page's name, remembered with the address it belongs to: a name found
  // for what was typed a moment ago is not offered for what is typed now.
  const [found, setFound] = useState<{ url: string; title: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const normalized = normalizeUrl(url);
  const suggestion = found && found.url === normalized ? found.title : null;

  useEffect(() => {
    if (!isOpen || !normalized) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void fetchPageTitle(normalized).then((pageTitle) => {
        if (!cancelled) setFound({ url: normalized, title: pageTitle });
      });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, normalized]);

  return {
    url,
    title,
    suggestion,
    error,
    normalized,
    onUrl: (next: string) => {
      setUrl(next);
      setError(null);
    },
    onTitle: setTitle,
    setError,
    reset: () => {
      setUrl('');
      setTitle('');
      setFound(null);
      setError(null);
    },
  };
}

/**
 * Everything the "Ekler" section does, for a task (its own material, its
 * group's, its source file, its topic's) or for a topic (all of it). An upload
 * shows in the list the moment it starts; a failure takes it back out and
 * says why.
 */
export function useAttachments(target: AttachmentTarget) {
  const { topicId, taskId } = target;
  const mistakeId = target.mistakeId ?? null;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const onMistake = mistakeId !== null;
  const onTaskScreen = !onMistake && taskId !== null;
  const taskQuery = useTaskMaterials(onTaskScreen ? taskId : null);
  const topicQuery = useTopicMaterials(onTaskScreen || onMistake ? null : topicId);
  const mistakeQuery = useMistakeMaterials(mistakeId);
  const query = onMistake ? mistakeQuery : onTaskScreen ? taskQuery : topicQuery;
  const list = useMemo(() => query.data ?? [], [query.data]);
  const previews = useAttachmentPreviews(list);

  // A task's card shows how many attachments it has; a mistake-book entry too.
  const refreshCards = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    if (onMistake) void queryClient.invalidateQueries({ queryKey: topicMistakeKeys.all });
  }, [onMistake, queryClient]);
  const reportError = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);
  const { mutate: addMutate } = useAddAttachment({ onError: reportError, onSettled: refreshCards });
  const { mutate: renameMutate } = useRenameAttachment({ onError: reportError });
  const { mutate: removeMutate } = useRemoveAttachment({ onError: reportError, onSettled: refreshCards });
  const { mutate: updateMutate } = useUpdateFiles({ onError: reportError });

  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ attachment: Attachment; url: string } | null>(null);
  const [isLinkOpen, setLinkOpen] = useState(false);
  const link = useLinkDraft(isLinkOpen);
  const [renaming, setRenaming] = useState<Attachment | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameUrl, setRenameUrl] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const enqueue = useCallback(
    (attachments: readonly NewAttachment[]) => {
      for (const attachment of attachments) addMutate(attachment);
    },
    [addMutate],
  );

  const addFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return;
      const drafts = draftFiles(files, target);
      enqueue(drafts.attachments);
      const rejected = rejectionMessage(drafts.rejected);
      if (rejected) showToast(rejected, 'danger');
    },
    [enqueue, target],
  );

  /** A stored file's short-lived address; the source file of a check-in lives in its own bucket. */
  const addressOf = useCallback(async (attachment: Attachment, downloadAs?: string): Promise<string> => {
    if (!attachment.bucket || !attachment.storagePath) throw new AppError('not_found', 'Dosya henüz yüklenmemiş.');
    return attachmentRepository.signedUrl(attachment.bucket, attachment.storagePath, downloadAs);
  }, []);

  const withBusy = useCallback(
    async (attachment: Attachment, work: () => Promise<void>) => {
      setBusyId(attachment.id);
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

  const onOpen = useCallback(
    (attachment: Attachment) => {
      if (attachment.kind === 'link') {
        if (attachment.url) window.open(attachment.url, '_blank', 'noopener,noreferrer');
        return;
      }
      void withBusy(attachment, async () => {
        const url = await addressOf(attachment);
        setPreview({ attachment, url });
      });
    },
    [addressOf, withBusy],
  );

  /** A row of the library has its own page; a check-in's source file only a preview. */
  const hasPage = useCallback((attachment: Attachment) => attachment.editable && !attachment.isPending, []);
  /** A tap on the row: the file's page, or — for a file that has none — the preview. */
  const onRowOpen = useCallback(
    (attachment: Attachment) => {
      if (hasPage(attachment)) void navigate(filePath(attachment.id));
      else onOpen(attachment);
    },
    [hasPage, navigate, onOpen],
  );

  const onOpenInNewTab = useCallback(
    (attachment: Attachment) => {
      if (attachment.kind === 'link') {
        onOpen(attachment);
        return;
      }
      // Opened now, while the click still counts, and pointed at the file once
      // its address arrives — a window opened after a wait is a blocked pop-up.
      const opened = window.open('', '_blank');
      void withBusy(attachment, async () => {
        try {
          const url = await addressOf(attachment);
          if (opened) {
            opened.opener = null;
            opened.location.href = url;
          } else {
            setPreview({ attachment, url });
          }
        } catch (error) {
          opened?.close();
          throw error;
        }
      });
    },
    [addressOf, onOpen, withBusy],
  );

  const onDownload = useCallback(
    (attachment: Attachment) =>
      void withBusy(attachment, async () => {
        const url = await addressOf(attachment, fileNameOf(attachment));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.rel = 'noopener';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      }),
    [addressOf, withBusy],
  );

  const onShare = useCallback(
    (attachment: Attachment) =>
      void withBusy(attachment, async () => {
        if (attachment.kind === 'link' && attachment.url) {
          if (typeof navigator.share === 'function') {
            await navigator.share({ title: attachment.title, url: attachment.url }).catch(() => undefined);
          } else {
            await navigator.clipboard.writeText(attachment.url);
            showToast('Link panoya kopyalandı.', 'success');
          }
          return;
        }
        const response = await fetch(await addressOf(attachment));
        if (!response.ok) throw new AppError('server', 'Dosya indirilemedi.');
        const file = new File([await response.blob()], fileNameOf(attachment), {
          type: attachment.mimeType ?? 'application/octet-stream',
        });
        if (!navigator.canShare({ files: [file] })) {
          throw new AppError('validation', 'Bu tarayıcı dosya paylaşamıyor; “İndir” ile kaydedip paylaşabilirsin.');
        }
        // Closing the share sheet without choosing is not an error.
        await navigator.share({ files: [file], title: attachment.title }).catch(() => undefined);
      }),
    [addressOf, withBusy],
  );

  const onDelete = useCallback(
    async (attachment: Attachment) => {
      const elsewhere =
        onTaskScreen && attachment.relation !== 'task'
          ? ' Bu ek konunun diğer görevlerinde de görünüyor; hepsinden kalkar.'
          : '';
      const where = attachment.kind === 'file' ? ' Dosya sunucudan da silinir.' : '';
      const confirmed = await confirmAction({
        title: 'Ek silinsin mi?',
        message: `"${attachment.title}" silinecek.${where}${elsewhere}`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (confirmed) removeMutate(attachment.id);
    },
    [onTaskScreen, removeMutate],
  );

  const previewOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const attachment of list) {
      if (!isImage(attachment) || attachment.bucket !== ATTACHMENT_BUCKET || !attachment.storagePath) continue;
      const uri = previews.data?.[attachment.storagePath];
      if (uri) map.set(attachment.id, uri);
    }
    return map;
  }, [list, previews.data]);

  const sections: AttachmentListSection[] = onTaskScreen
    ? sectionsOf(list).map((section) => ({ key: section.relation, title: section.title, items: section.items }))
    : onMistake
      ? list.length > 0
        ? [{ key: 'mistake', title: null, items: [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }]
        : []
      : list.length > 0
        ? [{ key: 'topic', title: null, items: [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }]
        : [];

  return {
    isLoading: query.isPending,
    error: query.isError && query.data === undefined ? describeError(query.error).message : null,
    retry: () => void query.refetch(),
    count: list.length,
    sections,
    showsTaskOf: (attachment: Attachment) => !onTaskScreen || attachment.relation === 'topic',
    previewOf: (attachment: Attachment) => previewOf.get(attachment.id) ?? null,
    busyId,
    onTaskScreen,
    isUploading: list.some((attachment) => attachment.isPending),

    addFiles,
    openLink: () => {
      link.reset();
      setLinkOpen(true);
    },

    onOpen,
    onRowOpen,
    hasPage,
    openPage: (attachment: Attachment) => void navigate(filePath(attachment.id)),
    onOpenInNewTab,
    onDownload,
    onShare,
    /** Files can be shared only where the browser has a share sheet; links always (copied when it has none). */
    canShare: (attachment: Attachment) => attachment.kind === 'link' || canShareFiles(),
    onRename: (attachment: Attachment) => {
      setRenaming(attachment);
      setRenameTitle(attachment.title);
      setRenameUrl(attachment.url ?? '');
      setRenameError(null);
    },
    onDelete: (attachment: Attachment) => void onDelete(attachment),
    /** "El yazısı yok": the assistant reads the PDF's text layer and never pays to scan it. */
    onToggleHandwriting: (attachment: Attachment) =>
      updateMutate({ ids: [attachment.id], changes: { noHandwriting: !attachment.noHandwriting } }),
    onToggleStar: (attachment: Attachment) => updateMutate({ ids: [attachment.id], changes: { starred: attachment.starredAt === null } }),

    link: {
      open: isLinkOpen,
      url: link.url,
      title: link.title,
      titlePlaceholder: link.suggestion ?? 'Boş bırakırsan sitenin ve sayfanın adı kullanılır',
      suggestion: link.suggestion,
      error: link.error,
      canSave: link.url.trim().length > 0,
      onUrl: link.onUrl,
      onTitle: link.onTitle,
      onDismiss: () => setLinkOpen(false),
      onSave: () => {
        if (!link.normalized) {
          link.setError('Geçerli bir web adresi yaz; örneğin https://www.youtube.com/…');
          return;
        }
        enqueue([draftLink(link.normalized, link.title, link.suggestion, target)]);
        setLinkOpen(false);
        link.reset();
      },
    },

    rename: {
      open: renaming !== null,
      isLink: renaming?.kind === 'link',
      title: renameTitle,
      url: renameUrl,
      error: renameError,
      onTitle: setRenameTitle,
      onUrl: (next: string) => {
        setRenameUrl(next);
        setRenameError(null);
      },
      onDismiss: () => setRenaming(null),
      onSave: () => {
        if (!renaming) return;
        if (renameTitle.trim().length === 0) {
          setRenameError('Bir ad yaz.');
          return;
        }
        let url: string | null = null;
        if (renaming.kind === 'link') {
          url = normalizeUrl(renameUrl);
          if (!url) {
            setRenameError('Geçerli bir web adresi yaz.');
            return;
          }
        }
        renameMutate({ attachmentId: renaming.id, title: renameTitle, url });
        setRenaming(null);
      },
    },

    preview: {
      open: preview !== null,
      title: preview?.attachment.title ?? '',
      url: preview?.url ?? null,
      kind: preview === null ? null : isPdf(preview.attachment) ? ('pdf' as const) : ('image' as const),
      onDismiss: () => setPreview(null),
      onDownload: () => {
        if (preview) onDownload(preview.attachment);
      },
    },
  };
}

export type AttachmentsController = ReturnType<typeof useAttachments>;
