import {
  SyllabusIngestResponseSchema,
  type SyllabusIngestResponse,
} from '@contracts/syllabus.contract';
import { invokeEdgeFunction } from '@shared/api/supabase';

/** Reads the uploaded PDF. Its exams and hand-ins come back as findings the student goes over first. */
export function ingestSyllabus(uploadId: string, localDate: string, courseId?: string): Promise<SyllabusIngestResponse> {
  return invokeEdgeFunction('ingest-syllabus', { uploadId, review: true, ...(courseId ? { courseId } : {}) }, SyllabusIngestResponseSchema, {
    // The PDF rarely states the year; the function needs the student's today.
    'x-local-date': localDate,
  });
}
