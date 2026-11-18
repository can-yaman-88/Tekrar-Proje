import {
  acceptedMime,
  cleanTitle,
  defaultLinkTitle,
  MAX_ATTACHMENT_BYTES,
  type NewAttachment,
} from '@entities/attachment';
import { fileTitle, type Rejection } from '../domain/drafts';

/** Where new material goes: a task (and so its topic), a topic directly, or a mistake-book entry on its topic. */
export interface AttachmentTarget {
  topicId: string;
  taskId: string | null;
  mistakeId?: string | null;
}

export interface Drafts {
  attachments: NewAttachment[];
  rejected: Rejection[];
}

/**
 * Turns picked or dropped files into attachments ready to upload: each is
 * checked and named under a fresh id. What cannot be added is reported, not
 * thrown — the rest still go.
 */
export function draftFiles(files: readonly File[], target: AttachmentTarget): Drafts {
  const result: Drafts = { attachments: [], rejected: [] };
  for (const file of files) {
    const mime = acceptedMime(file.type, file.name);
    if (!mime) {
      result.rejected.push({ name: file.name, reason: 'unsupported' });
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      result.rejected.push({ name: file.name, reason: 'too_big' });
      continue;
    }
    if (file.size === 0) {
      result.rejected.push({ name: file.name, reason: 'unreadable' });
      continue;
    }
    result.attachments.push({
      id: crypto.randomUUID(),
      topicId: target.topicId,
      taskId: target.taskId,
      ...(target.mistakeId ? { mistakeId: target.mistakeId } : {}),
      kind: 'file',
      title: fileTitle(file.name, mime),
      url: null,
      file,
      mimeType: mime,
      sizeBytes: file.size,
    });
  }
  return result;
}

/** A link with the name the student gave, else the page's, else its site's. */
export function draftLink(
  url: string,
  title: string | null,
  suggested: string | null,
  target: AttachmentTarget,
): NewAttachment {
  return {
    id: crypto.randomUUID(),
    topicId: target.topicId,
    taskId: target.taskId,
    ...(target.mistakeId ? { mistakeId: target.mistakeId } : {}),
    kind: 'link',
    title: cleanTitle(title) || cleanTitle(suggested) || defaultLinkTitle(url),
    url,
    file: null,
    mimeType: null,
    sizeBytes: null,
  };
}
