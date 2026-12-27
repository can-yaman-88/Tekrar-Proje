import type { ProcessingStatus } from '@contracts/enums.contract';
import type { SyllabusFindings } from '@contracts/syllabus.contract';

export interface SyllabusUpload {
  id: string;
  filename: string;
  storagePath: string;
  status: ProcessingStatus;
  errorMessage: string | null;
  courseId: string | null;
  createdAt: string;
}

/** One syllabus whose exams and hand-ins wait for the student, with the course they belong to. */
export interface WaitingFindings {
  uploadId: string;
  courseId: string;
  courseName: string;
  findings: SyllabusFindings;
}

/** What the student approved, as it is written (settle_syllabus_findings). */
export interface ApprovedFindings {
  exams: { kind: SyllabusFindings['exams'][number]['kind']; title: string; date: string; weightPercent: number | null; topicWeeks: number[] }[];
  deadlines: { title: string; date: string; minutes: number }[];
}

export const isUploadPending = (upload: Pick<SyllabusUpload, 'status'>): boolean =>
  upload.status === 'pending' || upload.status === 'processing';

/**
 * The list is a status board, not a log. Work in progress always shows; a
 * failure shows until removed or a day passes; a success disappears shortly
 * after it has been seen.
 */
const SUCCESS_VISIBLE_MS = 10 * 60_000;
const FAILURE_VISIBLE_MS = 24 * 60 * 60_000;

export function isUploadVisible(upload: Pick<SyllabusUpload, 'status' | 'createdAt'>, now: number = Date.now()): boolean {
  if (isUploadPending(upload)) return true;
  const age = now - Date.parse(upload.createdAt);
  if (Number.isNaN(age)) return true;
  return upload.status === 'failed' ? age < FAILURE_VISIBLE_MS : age < SUCCESS_VISIBLE_MS;
}
