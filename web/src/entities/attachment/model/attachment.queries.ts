import type { IsoDate } from '@contracts/enums.contract';
import { toAppError } from '@shared/lib/errors';
import { keepPreviousData, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { attachmentRepository, type FileChanges, type FileNote } from '../data/attachment.repository';
import type { LibraryFile } from '../domain/library';
import {
  ATTACHMENT_BUCKET,
  cleanTitle,
  isImage,
  type Attachment,
  type AttachmentRelation,
  type NewAttachment,
} from '../domain/attachment';

export const attachmentKeys = {
  all: ['attachments'] as const,
  task: (taskId: string) => ['attachments', 'task', taskId] as const,
  topic: (topicId: string) => ['attachments', 'topic', topicId] as const,
  mistake: (mistakeId: string) => ['attachments', 'mistake', mistakeId] as const,
  byIds: (ids: readonly string[]) => ['attachments', 'byIds', [...ids].sort().join(',')] as const,
  previews: (paths: readonly string[]) => ['attachments', 'previews', [...paths].sort().join(',')] as const,
  library: ['attachments', 'library'] as const,
  places: (today: IsoDate) => ['attachments', 'places', today] as const,
  search: (query: string) => ['attachments', 'search', query] as const,
  space: ['attachments', 'space'] as const,
  text: (sha256: string) => ['attachments', 'text', sha256] as const,
  note: (id: string) => ['attachments', 'note', id] as const,
};

export const attachmentMutationKeys = {
  add: ['attachments', 'add'] as const,
  rename: ['attachments', 'rename'] as const,
  remove: ['attachments', 'remove'] as const,
};

/**
 * One queue for every attachment write: a file added, then renamed, then
 * deleted reaches the server in that order.
 */
export const ATTACHMENT_SCOPE = { id: 'attachments' } as const;

export interface RenameAttachmentVariables {
  attachmentId: string;
  title: string;
  /** A link's corrected address; null leaves it (and every file) as it is. */
  url: string | null;
}

/** An upload survives a dropped connection: try again a few times before giving up. */
export const attachmentRetry = (failureCount: number, error: unknown): boolean => {
  const kind = toAppError(error).kind;
  return (kind === 'network' || kind === 'server') && failureCount < 3;
};

export function useTaskMaterials(taskId: string | null) {
  return useQuery({
    queryKey: attachmentKeys.task(taskId ?? 'none'),
    queryFn: () => attachmentRepository.listForTask(taskId ?? ''),
    enabled: taskId !== null,
  });
}

export function useTopicMaterials(topicId: string | null) {
  return useQuery({
    queryKey: attachmentKeys.topic(topicId ?? 'none'),
    queryFn: () => attachmentRepository.listForTopic(topicId ?? ''),
    enabled: topicId !== null,
  });
}

/** The files of one mistake-book entry; asked for only once the entry is opened. */
export function useMistakeMaterials(mistakeId: string | null) {
  return useQuery({
    queryKey: attachmentKeys.mistake(mistakeId ?? 'none'),
    queryFn: () => attachmentRepository.listForMistake(mistakeId ?? ''),
    enabled: mistakeId !== null,
  });
}

/** Short-lived signed URLs for explicit library attachment IDs (e.g. Feynman page photos). */
export function useAttachmentsByIds(ids: readonly string[] | undefined) {
  const list = ids ?? [];
  return useQuery({
    queryKey: attachmentKeys.byIds(list),
    queryFn: () => attachmentRepository.listPreviewsByIds(list),
    enabled: list.length > 0,
    staleTime: 45 * 60_000,
    gcTime: 50 * 60_000,
  });
}

/** Short-lived addresses for the pictures in a list, for thumbnails. They expire within the hour. */
export function useAttachmentPreviews(attachments: readonly Attachment[]) {
  const paths = attachments
    .filter((attachment) => isImage(attachment) && attachment.bucket === ATTACHMENT_BUCKET && attachment.storagePath)
    .map((attachment) => attachment.storagePath as string);
  return useQuery({
    queryKey: attachmentKeys.previews(paths),
    queryFn: () => attachmentRepository.signedUrls(ATTACHMENT_BUCKET, paths),
    enabled: paths.length > 0,
    staleTime: 45 * 60_000,
    gcTime: 50 * 60_000,
  });
}

type Snapshot = [QueryKey, Attachment[] | undefined][];

/** Which cached list an attachment shows up in, and as what. */
function relationIn(key: QueryKey, attachment: NewAttachment): AttachmentRelation | null {
  const [, kind, id] = key;
  if (kind === 'mistake') return attachment.mistakeId && id === attachment.mistakeId ? 'topic' : null;
  if (kind === 'task') return id === attachment.taskId ? 'task' : null;
  if (kind === 'topic') return id === attachment.topicId ? (attachment.taskId ? 'task' : 'topic') : null;
  return null;
}

const isList = (key: QueryKey) => key[1] === 'task' || key[1] === 'topic' || key[1] === 'mistake';

/** Called once per write, however many are sent at once (unlike mutate's own callbacks). */
export interface AttachmentWriteCallbacks<TVariables> {
  onError?: (error: Error, variables: TVariables) => void;
  onSettled?: () => void;
}

/**
 * Shows a write in every cached list at once and puts the lists back if the
 * server says no: an upload appears in the list the moment it starts.
 */
function useOptimisticAttachments<TVariables>(
  mutationKey: readonly unknown[],
  mutationFn: (variables: TVariables) => Promise<void>,
  apply: (list: Attachment[] | undefined, key: QueryKey, variables: TVariables) => Attachment[] | undefined,
  callbacks: AttachmentWriteCallbacks<TVariables> = {},
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: Snapshot }>({
    mutationKey,
    scope: ATTACHMENT_SCOPE,
    mutationFn,
    retry: attachmentRetry,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: attachmentKeys.all });
      const snapshot = queryClient
        .getQueriesData<Attachment[]>({ queryKey: attachmentKeys.all })
        .filter(([key]) => isList(key));
      for (const [key, list] of snapshot) {
        const next = apply(list, key, variables);
        if (next !== undefined && next !== list) queryClient.setQueryData<Attachment[]>(key, next);
      }
      return { snapshot };
    },
    onError: (error, variables, context) => {
      for (const [key, list] of context?.snapshot ?? []) queryClient.setQueryData(key, list);
      callbacks.onError?.(error, variables);
    },
    onSettled: () => {
      callbacks.onSettled?.();
      return queryClient.invalidateQueries({ queryKey: attachmentKeys.all });
    },
  });
}

export const useAddAttachment = (callbacks?: AttachmentWriteCallbacks<NewAttachment>) =>
  useOptimisticAttachments(
    attachmentMutationKeys.add,
    (attachment: NewAttachment) => attachmentRepository.add(attachment),
    (list, key, attachment) => {
      const relation = relationIn(key, attachment);
      if (relation === null || list?.some((item) => item.id === attachment.id)) return list;
      const shown: Attachment = {
        id: attachment.id,
        kind: attachment.kind,
        title: attachment.title,
        url: attachment.url,
        bucket: attachment.kind === 'file' ? ATTACHMENT_BUCKET : null,
        storagePath: null,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        createdAt: new Date().toISOString(),
        relation,
        taskId: attachment.taskId,
        taskTitle: null,
        editable: true,
        isPending: true,
        category: attachment.category ?? null,
        noHandwriting: attachment.noHandwriting ?? false,
        starredAt: null,
      };
      return [shown, ...(list ?? [])];
    },
    callbacks,
  );

export const useRenameAttachment = (callbacks?: AttachmentWriteCallbacks<RenameAttachmentVariables>) =>
  useOptimisticAttachments(
    attachmentMutationKeys.rename,
    ({ attachmentId, title, url }: RenameAttachmentVariables) =>
      attachmentRepository.rename(attachmentId, cleanTitle(title), url),
    (list, _key, { attachmentId, title, url }) =>
      list?.map((item) =>
        item.id === attachmentId ? { ...item, title: cleanTitle(title) || item.title, url: url ?? item.url } : item,
      ),
    callbacks,
  );

export const useRemoveAttachment = (callbacks?: AttachmentWriteCallbacks<string>) =>
  useOptimisticAttachments(
    attachmentMutationKeys.remove,
    (attachmentId: string) => attachmentRepository.remove(attachmentId),
    (list, _key, attachmentId) => list?.filter((item) => item.id !== attachmentId),
    callbacks,
  );

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

/** Every file of the student. Refreshed with every attachment write (it sits under attachmentKeys.all). */
export function useFileLibrary(enabled = true) {
  return useQuery({ queryKey: attachmentKeys.library, queryFn: () => attachmentRepository.library(), enabled });
}

/** Courses, topics and the exams ahead, for folders and for "where does it go". */
export function useLibraryPlaces(today: IsoDate) {
  return useQuery({
    queryKey: attachmentKeys.places(today),
    queryFn: () => attachmentRepository.places(today),
    staleTime: 5 * 60_000,
  });
}

/** Search inside the files' text; two letters at least. */
export function useFileSearch(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: attachmentKeys.search(trimmed),
    queryFn: () => attachmentRepository.search(trimmed),
    enabled: trimmed.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useAttachmentSpace() {
  return useQuery({ queryKey: attachmentKeys.space, queryFn: () => attachmentRepository.spaceUsed(), staleTime: 60_000 });
}

/** What was read out of a file, for the preview's "Okunan metin". */
export function useKeptText(sha256: string | null) {
  return useQuery({
    queryKey: attachmentKeys.text(sha256 ?? 'none'),
    queryFn: () => attachmentRepository.keptText(sha256 ?? ''),
    enabled: sha256 !== null,
  });
}

export interface UpdateFilesVariables {
  ids: readonly string[];
  changes: FileChanges;
}

/** The library's rows as they will be after a change: shown at once, put back if the server says no. */
function applyChanges(list: LibraryFile[] | undefined, { ids, changes }: UpdateFilesVariables): LibraryFile[] | undefined {
  if (!list) return list;
  const set = new Set(ids);
  return list.map((file) => {
    if (!set.has(file.id)) return file;
    const next: LibraryFile = { ...file };
    if (changes.title !== undefined) next.title = changes.title;
    if (changes.url !== undefined) next.url = changes.url;
    if (changes.category !== undefined) next.category = changes.category;
    if (changes.noHandwriting !== undefined) next.noHandwriting = changes.noHandwriting;
    if (changes.starred !== undefined) next.starredAt = changes.starred ? new Date().toISOString() : null;
    if (changes.place !== undefined) {
      next.topicId = changes.place.topicId;
      next.courseId = changes.place.courseId;
      next.taskId = null;
      next.taskTitle = null;
    }
    return next;
  });
}

/** Changes files of the library — one or many — in every list that shows them. */
export function useUpdateFiles(callbacks: AttachmentWriteCallbacks<UpdateFilesVariables> = {}) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, UpdateFilesVariables, { previous: LibraryFile[] | undefined }>({
    mutationKey: ['attachments', 'update'],
    scope: ATTACHMENT_SCOPE,
    mutationFn: ({ ids, changes }) => attachmentRepository.update(ids, changes),
    retry: attachmentRetry,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: attachmentKeys.library });
      const previous = queryClient.getQueryData<LibraryFile[]>(attachmentKeys.library);
      queryClient.setQueryData<LibraryFile[]>(attachmentKeys.library, (list) => applyChanges(list, variables));
      return { previous };
    },
    onError: (error, variables, context) => {
      if (context?.previous) queryClient.setQueryData(attachmentKeys.library, context.previous);
      callbacks.onError?.(error, variables);
    },
    onSettled: () => {
      callbacks.onSettled?.();
      return queryClient.invalidateQueries({ queryKey: attachmentKeys.all });
    },
  });
}

/** Deletes files of the library; their stored bytes follow through the trash. */
export function useRemoveFiles(callbacks: AttachmentWriteCallbacks<readonly string[]> = {}) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, readonly string[], { previous: LibraryFile[] | undefined }>({
    mutationKey: attachmentMutationKeys.remove,
    scope: ATTACHMENT_SCOPE,
    mutationFn: (ids) => attachmentRepository.removeMany(ids),
    retry: attachmentRetry,
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: attachmentKeys.library });
      const previous = queryClient.getQueryData<LibraryFile[]>(attachmentKeys.library);
      const gone = new Set(ids);
      queryClient.setQueryData<LibraryFile[]>(attachmentKeys.library, (list) => list?.filter((file) => !gone.has(file.id)));
      return { previous };
    },
    onError: (error, ids, context) => {
      if (context?.previous) queryClient.setQueryData(attachmentKeys.library, context.previous);
      callbacks.onError?.(error, ids);
    },
    onSettled: () => {
      callbacks.onSettled?.();
      return queryClient.invalidateQueries({ queryKey: attachmentKeys.all });
    },
  });
}

/** The student's note on a file (its own page). */
export function useFileNote(id: string | null) {
  return useQuery({
    queryKey: attachmentKeys.note(id ?? 'none'),
    queryFn: () => attachmentRepository.note(id ?? ''),
    enabled: id !== null,
  });
}

export function useSetFileNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['attachments', 'note'],
    scope: ATTACHMENT_SCOPE,
    mutationFn: ({ id, note }: { id: string; note: string }) => attachmentRepository.setNote(id, note),
    onSuccess: (_result, { id, note }) =>
      queryClient.setQueryData<FileNote>(attachmentKeys.note(id), { note: note.trim() || null, ready: true }),
    onSettled: (_result, _error, { id }) => queryClient.invalidateQueries({ queryKey: attachmentKeys.note(id) }),
  });
}

/** "El yazısını tara": one file read by a vision model now. */
export function useScanFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['attachments', 'scan'],
    mutationFn: (id: string) => attachmentRepository.scan(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: attachmentKeys.library }),
  });
}

/** Thumbnails for the pictures among these files (short-lived addresses; they expire within the hour). */
export function useFileThumbnails(files: readonly Pick<LibraryFile, 'kind' | 'mimeType' | 'storagePath'>[]) {
  const paths = files
    .filter((file) => file.kind === 'file' && (file.mimeType ?? '').startsWith('image/') && file.storagePath)
    .slice(0, 120)
    .map((file) => file.storagePath as string);
  return useQuery({
    queryKey: attachmentKeys.previews(paths),
    queryFn: () => attachmentRepository.signedUrls(ATTACHMENT_BUCKET, paths),
    enabled: paths.length > 0,
    staleTime: 45 * 60_000,
    gcTime: 50 * 60_000,
    placeholderData: keepPreviousData,
  });
}
