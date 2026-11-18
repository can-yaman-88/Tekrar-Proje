import { z } from 'zod';

/**
 * POST /functions/v1/file-text — reading the files of the library.
 *
 *   index  the PDFs' own text layers, read for search: free, no model. The
 *          web app asks after an upload, and for files the library finds
 *          unread. A photo is only fingerprinted: reading it takes a model.
 *   scan   one file read by a vision model now — handwriting, formulas,
 *          figures — and the transcript kept for every later use. What the
 *          assistant would otherwise do the first time the file is given to it.
 */
export const FileTextRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('index'),
    attachmentIds: z.array(z.uuid()).min(1).max(10),
  }),
  z.object({
    action: z.literal('scan'),
    attachmentId: z.uuid(),
  }),
]);
export type FileTextRequest = z.input<typeof FileTextRequestSchema>;

/**
 * What is known of a file's text:
 *   none   not read yet (or a link);
 *   empty  a PDF without a text layer (a scan) — not readable without scanning;
 *   text   its text layer is read;
 *   ocr    read by a vision model, handwriting included.
 */
export const FileTextStatusSchema = z.enum(['none', 'empty', 'text', 'ocr']);
export type FileTextStatus = z.infer<typeof FileTextStatusSchema>;

export const FileTextResultSchema = z.object({
  attachmentId: z.uuid(),
  status: FileTextStatusSchema,
  pages: z.number().int().nonnegative().nullable(),
  /** Pages the vision model read, when it stopped short of a long PDF. */
  pagesRead: z.number().int().nonnegative().nullable().default(null),
  /** Something the student should know, in Turkish ("ilk 32 sayfa tarandı"). */
  note: z.string().nullable(),
});
export type FileTextResult = z.infer<typeof FileTextResultSchema>;

export const FileIndexResponseSchema = z.object({ files: z.array(FileTextResultSchema) });
export type FileIndexResponse = z.infer<typeof FileIndexResponseSchema>;

export const FileScanResponseSchema = FileTextResultSchema;
export type FileScanResponse = z.infer<typeof FileScanResponseSchema>;
