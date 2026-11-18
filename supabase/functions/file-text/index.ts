// POST /functions/v1/file-text
//   { action: 'index', attachmentIds }  → the PDFs' text layers, read for search (free, no model)
//   { action: 'scan', attachmentId }    → one file read by a vision model now, the transcript kept
//
// The web library asks for `index` after an upload and for files it finds
// unread; `scan` is the "El yazısını tara" button. Both keep what they read
// in file_texts by the file's fingerprint, and write the fingerprint and the
// page count on the attachment — the assistant and the search read it there.
//
// Every read is the caller's own (RLS) — the files are looked up with their
// client; storage and file_texts are written with the service role, filtered
// by their id.
import {
  type FileIndexResponse,
  type FileScanResponse,
  FileTextRequestSchema,
  type FileTextResult,
  type FileTextStatus,
} from '../_shared/contracts/files.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import {
  FileTextStore,
  isImageMime,
  type KeptText,
  meaningful,
  readStoredFile,
  readTextLayer,
  sha256Hex,
  type TextMethod,
} from '../_shared/files/file-text.ts';
import { createHandler, jsonResponse, keepAliveJsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';

const BUCKET = 'attachments';

interface FileRow {
  id: string;
  title: string;
  kind: 'file' | 'link';
  mime_type: string | null;
  storage_path: string | null;
  content_sha256: string | null;
  page_count: number | null;
}

async function loadFiles(user: TypedClient, ids: readonly string[]): Promise<FileRow[]> {
  const { data, error } = await user
    .from('attachments')
    .select('id, title, kind, mime_type, storage_path, content_sha256, page_count')
    .in('id', [...ids]);
  if (error) throw new HttpError('internal', 'Database error during load files.', { cause: error });
  return data;
}

async function download(service: TypedClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await service.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/** What is known of a file's text, from what is kept. */
export function statusOf(mime: string | null, kept: Partial<Record<TextMethod, KeptText>>): FileTextStatus {
  if (kept.ocr) return 'ocr';
  if (kept.text && meaningful(kept.text.body)) return 'text';
  if (kept.text && mime === 'application/pdf') return 'empty';
  return 'none';
}

async function remember(service: TypedClient, userId: string, id: string, sha256: string, pages: number | null): Promise<void> {
  const { error } = await service
    .from('attachments')
    .update({ content_sha256: sha256, ...(pages === null ? {} : { page_count: pages }) })
    .eq('id', id)
    .eq('user_id', userId);
  if (error) console.warn(JSON.stringify({ event: 'file_fingerprint_write_failed', message: error.message }));
}

Deno.serve(
  createHandler('file-text', async (req, { log, identify, requestId }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = FileTextRequestSchema.parse(await readJson(req));
    const store = new FileTextStore(service, userId);

    switch (body.action) {
      case 'index': {
        await enforceRateLimit(service, userId, 'file_index');
        const rows = await loadFiles(userClient, body.attachmentIds);
        const files: FileTextResult[] = [];
        for (const row of rows) {
          const result = (status: FileTextStatus, pages: number | null, note: string | null = null): FileTextResult => ({
            attachmentId: row.id,
            status,
            pages,
            pagesRead: null,
            note,
          });
          if (row.kind !== 'file' || !row.storage_path || !row.mime_type) {
            files.push(result('none', null));
            continue;
          }
          if (row.content_sha256) {
            const kept = await store.get(row.content_sha256);
            if (kept.text || kept.ocr || isImageMime(row.mime_type)) {
              files.push(result(statusOf(row.mime_type, kept), row.page_count));
              continue;
            }
          }
          const bytes = await download(service, row.storage_path);
          if (!bytes) {
            files.push(result('none', null, 'dosya okunamadı'));
            continue;
          }
          const sha256 = await sha256Hex(bytes);
          const kept = await store.get(sha256);
          if (row.mime_type !== 'application/pdf' || kept.text) {
            await remember(service, userId, row.id, sha256, kept.text?.pages ?? null);
            files.push(result(statusOf(row.mime_type, kept), kept.text?.pages ?? null));
            continue;
          }
          try {
            const layer = await readTextLayer(bytes);
            await store.put(sha256, 'text', layer.text, { pages: layer.pages.length });
            await remember(service, userId, row.id, sha256, layer.pages.length);
            files.push(
              result(
                kept.ocr ? 'ocr' : meaningful(layer.text) ? 'text' : 'empty',
                layer.pages.length,
                meaningful(layer.text) ? null : 'metin katmanı yok (taranmış PDF)',
              ),
            );
          } catch (error) {
            log.info('text_layer_failed', { id: row.id, message: error instanceof Error ? error.message : String(error) });
            await store.put(sha256, 'text', '', { pages: null });
            await remember(service, userId, row.id, sha256, null);
            files.push(result('empty', null, 'PDF açılamadı'));
          }
        }
        log.info('indexed', { asked: body.attachmentIds.length, files: files.length });
        const response: FileIndexResponse = { files };
        return jsonResponse(response);
      }

      case 'scan': {
        await enforceRateLimit(service, userId, 'file_scan');
        const [row] = await loadFiles(userClient, [body.attachmentId]);
        if (!row) throw new HttpError('not_found', 'Dosya bulunamadı.');
        if (row.kind !== 'file' || !row.storage_path || !row.mime_type) {
          throw new HttpError('bad_request', 'Yalnızca PDF ve fotoğraflar taranabilir.');
        }
        if (row.mime_type !== 'application/pdf' && !isImageMime(row.mime_type)) {
          throw new HttpError('bad_request', 'Bu dosya türü taranamaz.');
        }
        const settings = await readUserLlmSettings(service, userId);
        const path = row.storage_path;
        const mime = row.mime_type;
        return keepAliveJsonResponse(
          async () => {
            const bytes = await download(service, path);
            if (!bytes) throw new HttpError('not_found', 'Dosya depoda bulunamadı.');
            const started = Date.now();
            const reading = await readStoredFile(
              store,
              { bytes, mimeType: mime, filename: row.title },
              { noHandwriting: false, allowOcr: true, llm: () => createLlmProvider(env, settings.model, settings.apiKey) }, // a transcript: no thinking level
            );
            await remember(service, userId, row.id, reading.sha256, reading.pages);
            log.info('scanned', { id: row.id, method: reading.method, now: reading.scannedNow, ms: Date.now() - started });
            if (reading.method !== 'ocr') {
              throw new HttpError('llm_unavailable', `Dosya taranamadı${reading.note ? `: ${reading.note}` : ''}.`);
            }
            const kept = await store.get(reading.sha256);
            const response: FileScanResponse = {
              attachmentId: row.id,
              status: 'ocr',
              pages: reading.pages,
              pagesRead: kept.ocr?.pagesRead ?? null,
              note: reading.note,
            };
            return response;
          },
          (error) => {
            const http = error instanceof HttpError ? error : null;
            log.error('scan_failed', { id: row.id, message: error instanceof Error ? error.message : String(error) });
            return {
              error: {
                code: http?.code ?? 'internal',
                message: http?.message ?? 'Dosya taranırken bir sorun çıktı. Tekrar dene.',
                requestId,
              },
            };
          },
        );
      }
    }
  }),
);
