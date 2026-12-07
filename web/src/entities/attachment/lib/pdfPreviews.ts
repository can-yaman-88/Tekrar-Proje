// Client-side vector PDF preview cache for MCP read_file(as:"image"|"both") (SARTNAME §3.6, KARARLAR #5).
//
// Renders the first <= 30 pages of a library PDF with pdf.js at long edge <= 1600 px
// as JPEG (0.82) and stores them under `<userId>/previews/<attachmentId>/p<N>.jpg` in
// the existing `attachments` bucket (which already matches the student's storage RLS).
// Runs lazily and best-effort when a PDF is uploaded or its detail page is opened.
import type { TypedSupabaseClient } from '@shared/api/supabase';
import { ATTACHMENT_BUCKET } from '../domain/attachment';

export const PDF_PREVIEW_MAX_PAGES = 30;
export const PDF_PREVIEW_LONG_EDGE_PX = 1600;
const PDF_PREVIEW_JPEG_QUALITY = 0.82;

const inFlight = new Set<string>();
const completed = new Set<string>();

export function previewPathOf(userId: string, attachmentId: string, page: number): string {
  return `${userId}/previews/${attachmentId}/p${page}.jpg`;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

let workerReady = false;

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  if (!workerReady) {
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
    workerReady = true;
  }
  return pdfjs;
}

export interface EnsurePdfPreviewsInput {
  db: TypedSupabaseClient;
  userId: string;
  attachmentId: string;
  /** Either the uploaded File (on upload) or its storage path (on file detail open). */
  source: File | { storagePath: string };
}

/**
 * Best-effort generator: renders and caches up to 30 JPEG previews (<= 1600 px long edge)
 * for a PDF attachment. Skips work if page 1 already exists or generation is already running.
 */
export async function ensurePdfPreviews({ db, userId, attachmentId, source }: EnsurePdfPreviewsInput): Promise<void> {
  if (typeof document === 'undefined') return;
  if (completed.has(attachmentId) || inFlight.has(attachmentId)) return;
  inFlight.add(attachmentId);
  let loadingTask: { destroy: () => Promise<void> } | null = null;

  try {
    // Check whether p1.jpg is already cached before downloading or initializing pdf.js.
    const folder = `${userId}/previews/${attachmentId}`;
    const { data: existing } = await db.storage.from(ATTACHMENT_BUCKET).list(folder, { limit: 1, search: 'p1.jpg' });
    if (existing && existing.some((item) => item.name === 'p1.jpg')) {
      completed.add(attachmentId);
      return;
    }

    const pdfjs = await loadPdfJs();
    let docParam: { data: Uint8Array } | { url: string };
    if (source instanceof File) {
      docParam = { data: new Uint8Array(await source.arrayBuffer()) };
    } else {
      const { data: signed, error: signErr } = await db.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUrl(source.storagePath, 600);
      if (signErr || !signed?.signedUrl) return;
      docParam = { url: signed.signedUrl };
    }

    const task = pdfjs.getDocument(docParam);
    loadingTask = task;
    const doc = await task.promise;
    const total = Math.min(doc.numPages, PDF_PREVIEW_MAX_PAGES);
    const canvas = document.createElement('canvas');

    for (let pageNum = 1; pageNum <= total; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const base = page.getViewport({ scale: 1 });
      const longEdge = Math.max(base.width, base.height, 1);
      const scale = Math.min(2, PDF_PREVIEW_LONG_EDGE_PX / longEdge);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({ canvas, viewport }).promise;

      const blob = await canvasToJpegBlob(canvas, PDF_PREVIEW_JPEG_QUALITY);
      if (!blob) continue;

      const path = previewPathOf(userId, attachmentId, pageNum);
      const { error: uploadErr } = await db.storage
        .from(ATTACHMENT_BUCKET)
        .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (uploadErr && !/already exists|duplicate/i.test(uploadErr.message)) {
        // Stop on real storage/quota errors; partial previews stay useful.
        break;
      }
    }
    completed.add(attachmentId);
  } catch {
    // Best-effort background cache; failures never disrupt the student's upload or file view.
  } finally {
    inFlight.delete(attachmentId);
    await loadingTask?.destroy().catch(() => undefined);
  }
}
