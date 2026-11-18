import type { AttachmentMime } from '@contracts/enums.contract';
import {
  acceptedMime,
  type AttachmentCategory,
  cleanTitle,
  defaultLinkTitle,
  fileTitle,
  type FolderRef,
  guessCategory,
  type LibraryPlaces,
  MAX_ATTACHMENT_BYTES,
  type NewAttachment,
  type Rejection,
} from '@entities/attachment';

/**
 * Where new files and notes go: a topic, a course as a whole (topicId null),
 * a MAS project (or one of its pages), or nowhere in particular (all null).
 */
export interface Destination {
  courseId: string | null;
  topicId: string | null;
  projectId?: string | null;
  projectPageId?: string | null;
}

export const GENERAL: Destination = { courseId: null, topicId: null };

/** One picked file before it is uploaded: its name, its kind and how the assistant should read it. */
export interface UploadDraft {
  key: string;
  file: File;
  title: string;
  mime: AttachmentMime;
  category: AttachmentCategory;
  /** "El yazısı yok": a PDF read from its text layer, never scanned. Unticked by default. */
  noHandwriting: boolean;
}

/** Picked or dropped files, checked and named; what cannot be added is reported, not thrown. */
export function draftUploads(files: readonly File[], now: Date = new Date()): { drafts: UploadDraft[]; rejected: Rejection[] } {
  const drafts: UploadDraft[] = [];
  const rejected: Rejection[] = [];
  for (const file of files) {
    const mime = acceptedMime(file.type, file.name);
    if (!mime) {
      rejected.push({ name: file.name, reason: 'unsupported' });
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      rejected.push({ name: file.name, reason: 'too_big' });
      continue;
    }
    if (file.size === 0) {
      rejected.push({ name: file.name, reason: 'unreadable' });
      continue;
    }
    const title = fileTitle(file.name, mime, now);
    drafts.push({ key: crypto.randomUUID(), file, title, mime, category: guessCategory(title), noHandwriting: false });
  }
  return { drafts, rejected };
}

/** Uploading inside a folder puts the files there: a topic, a course, or — anywhere else — nowhere yet. */
export function destinationFor(folder: FolderRef, places: LibraryPlaces | undefined): Destination {
  switch (folder.kind) {
    case 'course':
      return { courseId: folder.id, topicId: null };
    case 'topic': {
      const topic = places?.topics.find((row) => row.id === folder.id);
      return topic ? { courseId: topic.courseId, topicId: topic.id } : GENERAL;
    }
    case 'exam': {
      const exam = places?.exams.find((row) => row.id === folder.id);
      return exam ? { courseId: exam.courseId, topicId: null } : GENERAL;
    }
    case 'project':
      return { courseId: null, topicId: null, projectId: folder.id, projectPageId: null };
    case 'projectPage': {
      const page = places?.projectPages?.find((row) => row.id === folder.id);
      return page ? { courseId: null, topicId: null, projectId: page.projectId, projectPageId: page.id } : GENERAL;
    }
    default:
      return GENERAL;
  }
}

/** "Fizik II › Gauss Yasası", "Fizik II (dersin geneli)", "Genel". */
export function destinationLabel(destination: Destination, places: LibraryPlaces | undefined): string {
  if (destination.projectId) {
    const project = places?.projects?.find((row) => row.id === destination.projectId);
    const page = places?.projectPages?.find((row) => row.id === destination.projectPageId);
    return `Projeler › ${project?.title ?? 'Proje'}${page ? ` › ${page.title}` : ''}`;
  }
  const course = places?.courses.find((row) => row.id === destination.courseId);
  const topic = places?.topics.find((row) => row.id === destination.topicId);
  if (topic) return `${course?.name ?? ''} › ${topic.title}`;
  if (course) return `${course.name} (dersin geneli)`;
  return 'Genel';
}

export function newAttachmentOf(draft: UploadDraft, destination: Destination): NewAttachment {
  return {
    id: crypto.randomUUID(),
    topicId: destination.topicId,
    taskId: null,
    courseId: destination.topicId ? null : destination.courseId,
    projectId: destination.projectId ?? null,
    projectPageId: destination.projectPageId ?? null,
    kind: 'file',
    title: cleanTitle(draft.title) || draft.file.name,
    url: null,
    file: draft.file,
    mimeType: draft.mime,
    sizeBytes: draft.file.size,
    category: draft.category,
    noHandwriting: draft.mime === 'application/pdf' && draft.noHandwriting,
  };
}

/** A link with the name given, else the page's, else its site's; its kind guessed when not chosen. */
export function newLinkOf(
  url: string,
  title: string | null,
  suggested: string | null,
  destination: Destination,
  category: AttachmentCategory | null,
): NewAttachment {
  const name = cleanTitle(title) || cleanTitle(suggested) || defaultLinkTitle(url);
  return {
    id: crypto.randomUUID(),
    topicId: destination.topicId,
    taskId: null,
    courseId: destination.topicId ? null : destination.courseId,
    projectId: destination.projectId ?? null,
    projectPageId: destination.projectPageId ?? null,
    kind: 'link',
    title: name,
    url,
    file: null,
    mimeType: null,
    sizeBytes: null,
    category: category ?? guessCategory(name, url),
    noHandwriting: false,
  };
}
