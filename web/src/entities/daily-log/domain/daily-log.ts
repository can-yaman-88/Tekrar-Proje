import type { AttachmentMime, IsoDate } from '@contracts/enums.contract';

export interface NewDailyLog {
  logDate: IsoDate;
  rawText: string;
}

/** One past check-in, with what it did to the plan. */
export interface CheckinRecord {
  id: string;
  logDate: IsoDate;
  rawText: string;
  summary: string | null;
  createdAt: string;
  revertedAt: string | null;
  taskChanges: number;
  /** Tasks this check-in removed from the plan. */
  removedTasks: number;
  topicChanges: number;
  createdTasks: number;
}

export interface CheckinTaskChange {
  id: string;
  taskTitle: string;
  previousStatus: string;
  /** null when the task was deleted outright rather than moved to a new status. */
  newStatus: string | null;
  note: string | null;
  problemsSolved: number | null;
}

export const isRevertable = (record: CheckinRecord): boolean => record.revertedAt === null;

/** One topic/course batch recorded in `undo_batches` (2.10), reversible via `revert_undo_batch`. */
export interface UndoBatchRecord {
  id: string;
  kind: string;
  actor: string;
  label: string;
  createdAt: string;
  revertedAt: string | null;
}

/** A file the student attached to a check-in, after upload. */
export interface CheckinAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** A file picked or dropped in the browser, before upload. */
export interface NewCheckinFile {
  /** The object's name in the student's folder: a fresh id and the extension. */
  objectName: string;
  filename: string;
  mimeType: AttachmentMime;
  file: File;
}
