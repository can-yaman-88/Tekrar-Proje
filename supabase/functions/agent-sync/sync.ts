// /functions/v1/agent-sync — authenticated ONLY with per-user sync tokens
// (Authorization: Bearer tsync_<64hex>, SHA-256 constant-time hash match).
// Sync tokens are never JWTs and never work on MCP or PostgREST endpoints.
import { z } from 'zod';
import {
  AGENT_SYNC_TOKEN_RE,
  MAX_AGENT_FILE_BYTES,
  sha256HexText,
  SYNCABLE_PDF_ORIGINS,
  timingSafeEqualHex,
  validateAgentContent,
  validateAgentPath,
} from '../_shared/domain/agent-files.ts';
import type { Json } from '../_shared/database.types.ts';
import { HttpError } from '../_shared/errors.ts';
import { readBodyText } from '../_shared/http.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import type { TypedClient } from '../_shared/supabase.ts';

/** Security R-14: one agent file and its envelope, at most. */
const MAX_AGENT_BODY_BYTES = 2 * 1024 * 1024;

export const SYNC_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SyncTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  revokedAt: string | null;
}

export interface AgentFileRow {
  id: string;
  path: string;
  content: string;
  version: number;
  sha256: string;
  sizeBytes: number;
  actor: string;
  archivedAt: string | null;
  updatedAt: string;
}

export interface LibraryPdfRow {
  id: string;
  title: string;
  storagePath: string;
  courseId: string | null;
  courseCode: string | null;
  courseName: string | null;
  topicTitle: string | null;
  fileRole: string;
  category: string;
  origin: string;
  sha256: string | null;
  sizeBytes: number | null;
  updatedAt: string;
}

export interface SyncConflictRecord {
  path: string;
  conflictPath: string;
  at: string;
}

/** Injectable persistence layer so agent-sync endpoints can be unit-tested cleanly. */
export interface SyncBackend {
  findTokenByHash(hash: string): Promise<SyncTokenRecord | null>;
  touchTokenUsed(tokenId: string): Promise<void>;
  checkRateLimit(userId: string): Promise<void>;
  listFiles(userId: string, includeArchived: boolean): Promise<Omit<AgentFileRow, 'id' | 'content'>[]>;
  getFile(userId: string, path: string): Promise<AgentFileRow | null>;
  createFile(userId: string, input: { path: string; content: string; sha256: string; sizeBytes: number }): Promise<AgentFileRow>;
  updateFile(
    userId: string,
    fileId: string,
    expectedVersion: number,
    input: { content: string },
  ): Promise<AgentFileRow | null>;
  getSyncState(userId: string): Promise<{ lastLocalSyncAt: string | null; lastConflicts: unknown[] }>;
  recordHeartbeat(userId: string, syncedAt: string, conflicts: SyncConflictRecord[]): Promise<void>;
  listLibraryPdfs(userId: string): Promise<LibraryPdfRow[]>;
  getLibraryPdf(userId: string, id: string): Promise<{ row: LibraryPdfRow; bytes: Uint8Array } | null>;
}

export function createSupabaseSyncBackend(service: TypedClient): SyncBackend {
  return {
    async findTokenByHash(hash) {
      const { data, error } = await service
        .from('agent_sync_tokens')
        .select('id, user_id, token_hash, revoked_at')
        .eq('token_hash', hash)
        .is('revoked_at', null)
        .maybeSingle();
      if (error || !data) return null;
      return { id: data.id, userId: data.user_id, tokenHash: data.token_hash, revokedAt: data.revoked_at };
    },

    async touchTokenUsed(tokenId) {
      await service.from('agent_sync_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', tokenId);
    },

    async checkRateLimit(userId) {
      await enforceRateLimit(service, userId, 'agent_sync');
    },

    async listFiles(userId, includeArchived) {
      let query = service
        .from('agent_files')
        .select('path, version, sha256, size_bytes, actor, archived_at, updated_at')
        .eq('user_id', userId);
      if (!includeArchived) query = query.is('archived_at', null);
      const { data, error } = await query.order('path', { ascending: true }).limit(2000);
      if (error) throw new HttpError('internal', 'Database error during list agent_files.', { cause: error });
      return (data ?? []).map((r) => ({
        path: r.path,
        version: r.version,
        sha256: r.sha256,
        sizeBytes: r.size_bytes,
        actor: r.actor,
        archivedAt: r.archived_at,
        updatedAt: r.updated_at,
      }));
    },

    async getFile(userId, path) {
      const { data, error } = await service
        .from('agent_files')
        .select('id, path, content, version, sha256, size_bytes, actor, archived_at, updated_at')
        .eq('user_id', userId)
        .eq('path', path)
        .maybeSingle();
      if (error) throw new HttpError('internal', 'Database error during read agent_file.', { cause: error });
      if (!data) return null;
      return {
        id: data.id,
        path: data.path,
        content: data.content,
        version: data.version,
        sha256: data.sha256,
        sizeBytes: data.size_bytes,
        actor: data.actor,
        archivedAt: data.archived_at,
        updatedAt: data.updated_at,
      };
    },

    async createFile(userId, input) {
      const { data, error } = await service
        .from('agent_files')
        .insert({
          user_id: userId,
          path: input.path,
          content: input.content,
          sha256: input.sha256,
          size_bytes: input.sizeBytes,
          version: 1,
          actor: 'local_sync',
        })
        .select('id, path, content, version, sha256, size_bytes, actor, archived_at, updated_at')
        .single();
      if (error) {
        if (error.code === '23505') throw new HttpError('conflict', 'File already exists.');
        throw new HttpError('internal', 'Database error during create agent_file.', { cause: error });
      }
      return {
        id: data.id,
        path: data.path,
        content: data.content,
        version: data.version,
        sha256: data.sha256,
        sizeBytes: data.size_bytes,
        actor: data.actor,
        archivedAt: data.archived_at,
        updatedAt: data.updated_at,
      };
    },

    async updateFile(userId, fileId, expectedVersion, input) {
      const { data, error } = await service
        .from('agent_files')
        .update({
          content: input.content,
          actor: 'local_sync',
          archived_at: null,
        })
        .eq('id', fileId)
        .eq('user_id', userId)
        .eq('version', expectedVersion)
        .select('id, path, content, version, sha256, size_bytes, actor, archived_at, updated_at')
        .maybeSingle();
      if (error) throw new HttpError('internal', 'Database error during update agent_file.', { cause: error });
      if (!data) return null;
      return {
        id: data.id,
        path: data.path,
        content: data.content,
        version: data.version,
        sha256: data.sha256,
        sizeBytes: data.size_bytes,
        actor: data.actor,
        archivedAt: data.archived_at,
        updatedAt: data.updated_at,
      };
    },

    async getSyncState(userId) {
      const { data, error } = await service
        .from('agent_sync_state')
        .select('last_local_sync_at, last_conflicts')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw new HttpError('internal', 'Database error during load sync state.', { cause: error });
      return {
        lastLocalSyncAt: data?.last_local_sync_at ?? null,
        lastConflicts: Array.isArray(data?.last_conflicts) ? data.last_conflicts : [],
      };
    },

    async recordHeartbeat(userId, syncedAt, conflicts) {
      const { error } = await service.from('agent_sync_state').upsert(
        {
          user_id: userId,
          last_local_sync_at: syncedAt,
          last_conflicts: conflicts.slice(0, 50) as unknown as Json,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );
      if (error) throw new HttpError('internal', 'Database error during heartbeat.', { cause: error });
    },

    async listLibraryPdfs(userId) {
      const { data, error } = await service
        .from('attachments')
        .select(
          'id, title, storage_path, course_id, file_role, category, origin, content_sha256, size_bytes, updated_at, ' +
            'course:courses!attachments_course_fk(code, name), topic:topics!attachments_topic_fk(title)',
        )
        .eq('user_id', userId)
        .is('mas_project_id', null)
        .eq('kind', 'file')
        .eq('mime_type', 'application/pdf')
        .in('origin', [...SYNCABLE_PDF_ORIGINS])
        .not('storage_path', 'is', null)
        .order('updated_at', { ascending: false })
        .limit(1000);
      if (error) throw new HttpError('internal', 'Database error during list library PDFs.', { cause: error });
      type RawRow = {
        id: string;
        title: string;
        storage_path: string;
        course_id: string | null;
        file_role: string;
        category: string;
        origin: string;
        content_sha256: string | null;
        size_bytes: number | null;
        updated_at: string;
        course: { code: string | null; name: string } | null;
        topic: { title: string } | null;
      };
      return ((data ?? []) as unknown as RawRow[]).map((r) => ({
        id: r.id,
        title: r.title,
        storagePath: r.storage_path,
        courseId: r.course_id,
        courseCode: r.course?.code ?? null,
        courseName: r.course?.name ?? null,
        topicTitle: r.topic?.title ?? null,
        fileRole: r.file_role,
        category: r.category,
        origin: r.origin,
        sha256: r.content_sha256,
        sizeBytes: r.size_bytes,
        updatedAt: r.updated_at,
      }));
    },

    async getLibraryPdf(userId, id) {
      const { data, error } = await service
        .from('attachments')
        .select(
          'id, title, storage_path, course_id, file_role, category, origin, content_sha256, size_bytes, updated_at, ' +
            'course:courses!attachments_course_fk(code, name), topic:topics!attachments_topic_fk(title)',
        )
        .eq('id', id)
        .eq('user_id', userId)
        .is('mas_project_id', null)
        .eq('kind', 'file')
        .eq('mime_type', 'application/pdf')
        .in('origin', [...SYNCABLE_PDF_ORIGINS])
        .maybeSingle();
      if (error) throw new HttpError('internal', 'Database error during load library PDF.', { cause: error });
      type RawRow = {
        id: string;
        title: string;
        storage_path: string | null;
        course_id: string | null;
        file_role: string;
        category: string;
        origin: string;
        content_sha256: string | null;
        size_bytes: number | null;
        updated_at: string;
        course: { code: string | null; name: string } | null;
        topic: { title: string } | null;
      };
      const row = data as unknown as RawRow | null;
      if (!row || !row.storage_path) return null;
      const { data: blob, error: dlErr } = await service.storage.from('attachments').download(row.storage_path);
      if (dlErr || !blob) return null;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return {
        row: {
          id: row.id,
          title: row.title,
          storagePath: row.storage_path,
          courseId: row.course_id,
          courseCode: row.course?.code ?? null,
          courseName: row.course?.name ?? null,
          topicTitle: row.topic?.title ?? null,
          fileRole: row.file_role,
          category: row.category,
          origin: row.origin,
          sha256: row.content_sha256,
          sizeBytes: row.size_bytes,
          updatedAt: row.updated_at,
        },
        bytes,
      };
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SYNC_CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function errorJson(code: string, message: string, status: number, details?: Record<string, unknown>): Response {
  return jsonResponse({ ok: false, error: { code, message, ...(details ? { details } : {}) } }, status);
}

/**
 * `attachment` header for a library PDF. A header value must be bytes ≤ 0xFF, so a Turkish title
 * ("Sınav 1") goes in `filename*` (RFC 5987) with a plain-ASCII `filename` beside it.
 */
export function contentDispositionOf(title: string): string {
  const name = title.toLowerCase().endsWith('.pdf') ? title : `${title}.pdf`;
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const ascii = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '_').trim() || 'belge.pdf';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Extracts Bearer sync token from `Authorization: Bearer <token>`. */
export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1]! : null;
}

/** Authenticates a sync request using constant-time SHA-256 hash comparison. */
export async function authenticateSyncToken(req: Request, backend: SyncBackend): Promise<{ userId: string; tokenId: string } | null> {
  const raw = extractBearerToken(req);
  if (!raw || !AGENT_SYNC_TOKEN_RE.test(raw)) return null;
  const digest = await sha256HexText(raw);
  const record = await backend.findTokenByHash(digest);
  if (!record || record.revokedAt !== null) return null;
  if (!timingSafeEqualHex(record.tokenHash, digest)) return null;
  return { userId: record.userId, tokenId: record.id };
}

/** Normalizes request pathname after `/agent-sync` into a clean sub-route (e.g. `/manifest`). */
export function routeOf(pathname: string): string {
  const marker = '/agent-sync';
  const idx = pathname.indexOf(marker);
  const sub = idx >= 0 ? pathname.slice(idx + marker.length) : pathname;
  const clean = sub.replace(/\/+$/, '');
  return clean || '/';
}

const PutFileBodySchema = z.object({
  path: z.string().min(3).max(240),
  content: z.string(),
  ifVersion: z.union([z.literal('new'), z.number().int().min(1)]),
});

const HeartbeatBodySchema = z.object({
  syncedAt: z.iso.datetime({ offset: true }).optional(),
  conflicts: z
    .array(
      z.object({
        path: z.string().min(1).max(240),
        conflictPath: z.string().min(1).max(260),
        at: z.string().min(1).max(60),
      }),
    )
    .max(50)
    .optional()
    .default([]),
});

/** Main HTTP request handler (pure over `SyncBackend`, easy to test). */
export async function handleAgentSyncRequest(req: Request, backend: SyncBackend): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: SYNC_CORS_HEADERS });

  const caller = await authenticateSyncToken(req, backend);
  if (!caller) {
    return errorJson('UNAUTHORIZED', 'Geçersiz veya eksik eşitleme jetonu.', 401);
  }

  try {
    await backend.checkRateLimit(caller.userId);
    await backend.touchTokenUsed(caller.tokenId);

    const url = new URL(req.url);
    const route = routeOf(url.pathname);

    if (req.method === 'GET' && route === '/manifest') {
      const includeArchived = url.searchParams.get('includeArchived') === 'true';
      const [files, state] = await Promise.all([
        backend.listFiles(caller.userId, includeArchived),
        backend.getSyncState(caller.userId),
      ]);
      return jsonResponse({
        ok: true,
        serverTime: new Date().toISOString(),
        lastLocalSyncAt: state.lastLocalSyncAt,
        files,
      });
    }

    if (req.method === 'GET' && route === '/file') {
      const rawPath = url.searchParams.get('path') ?? '';
      const checked = validateAgentPath(rawPath);
      if (!checked.ok) return errorJson('INVALID_PARAMS', checked.error, 400, { path: rawPath });
      const file = await backend.getFile(caller.userId, checked.path);
      if (!file) return errorJson('NOT_FOUND', `${checked.path} bulunamadı.`, 404, { path: checked.path });
      return jsonResponse({
        ok: true,
        file: {
          path: file.path,
          content: file.content,
          version: file.version,
          sha256: file.sha256,
          sizeBytes: file.sizeBytes,
          actor: file.actor,
          archivedAt: file.archivedAt,
          updatedAt: file.updatedAt,
        },
      });
    }

    if (req.method === 'PUT' && route === '/file') {
      let rawBody: unknown;
      const text = await readBodyText(req, MAX_AGENT_BODY_BYTES);
      try {
        rawBody = JSON.parse(text);
      } catch {
        return errorJson('INVALID_PARAMS', 'Geçersiz JSON gövdesi.', 400);
      }
      const parsed = PutFileBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return errorJson('INVALID_PARAMS', parsed.error.issues[0]?.message ?? 'Geçersiz istek.', 400);
      }
      const pathChecked = validateAgentPath(parsed.data.path);
      if (!pathChecked.ok) return errorJson('INVALID_PARAMS', pathChecked.error, 400, { path: parsed.data.path });
      const contentChecked = validateAgentContent(parsed.data.content);
      if (!contentChecked.ok) {
        return errorJson('FILE_TOO_LARGE', contentChecked.error, 413, {
          limitBytes: MAX_AGENT_FILE_BYTES,
          actualBytes: contentChecked.sizeBytes,
        });
      }

      const existing = await backend.getFile(caller.userId, pathChecked.path);
      if (parsed.data.ifVersion === 'new') {
        if (existing) {
          return errorJson('VERSION_CONFLICT', `${pathChecked.path} zaten var (sürüm ${existing.version}).`, 409, {
            path: pathChecked.path,
            expectedVersion: 'new',
            currentVersion: existing.version,
            currentContent: existing.content,
            sha256: existing.sha256,
          });
        }
        const sha256 = await sha256HexText(parsed.data.content);
        try {
          const created = await backend.createFile(caller.userId, {
            path: pathChecked.path,
            content: parsed.data.content,
            sha256,
            sizeBytes: contentChecked.sizeBytes,
          });
          return jsonResponse({
            ok: true,
            file: {
              path: created.path,
              version: created.version,
              sha256: created.sha256,
              sizeBytes: created.sizeBytes,
              actor: created.actor,
              updatedAt: created.updatedAt,
            },
          });
        } catch (err) {
          if (err instanceof HttpError && err.code === 'conflict') {
            const raced = await backend.getFile(caller.userId, pathChecked.path);
            if (raced) {
              return errorJson('VERSION_CONFLICT', `${pathChecked.path} zaten var (sürüm ${raced.version}).`, 409, {
                path: pathChecked.path,
                expectedVersion: 'new',
                currentVersion: raced.version,
                currentContent: raced.content,
                sha256: raced.sha256,
              });
            }
          }
          throw err;
        }
      }

      if (!existing) {
        return errorJson('NOT_FOUND', `${pathChecked.path} bulunamadı.`, 404, { path: pathChecked.path });
      }
      if (existing.version !== parsed.data.ifVersion) {
        return errorJson(
          'VERSION_CONFLICT',
          `${pathChecked.path} sürüm çakışması: beklenen ${parsed.data.ifVersion}, güncel ${existing.version}.`,
          409,
          {
            path: pathChecked.path,
            expectedVersion: parsed.data.ifVersion,
            currentVersion: existing.version,
            currentContent: existing.content,
            sha256: existing.sha256,
          },
        );
      }

      const updated = await backend.updateFile(caller.userId, existing.id, parsed.data.ifVersion, {
        content: parsed.data.content,
      });
      if (!updated) {
        const raced = await backend.getFile(caller.userId, pathChecked.path);
        if (raced) {
          return errorJson('VERSION_CONFLICT', `${pathChecked.path} eşzamanlı olarak değişti (v${raced.version}).`, 409, {
            path: pathChecked.path,
            expectedVersion: parsed.data.ifVersion,
            currentVersion: raced.version,
            currentContent: raced.content,
            sha256: raced.sha256,
          });
        }
        return errorJson('NOT_FOUND', `${pathChecked.path} bulunamadı.`, 404);
      }

      return jsonResponse({
        ok: true,
        file: {
          path: updated.path,
          version: updated.version,
          sha256: updated.sha256,
          sizeBytes: updated.sizeBytes,
          actor: updated.actor,
          updatedAt: updated.updatedAt,
        },
      });
    }

    if (req.method === 'GET' && route === '/library-pdfs') {
      const files = await backend.listLibraryPdfs(caller.userId);
      return jsonResponse({ ok: true, files });
    }

    if (req.method === 'GET' && route.startsWith('/library-pdfs/')) {
      const id = route.slice('/library-pdfs/'.length);
      if (!UUID_RE.test(id)) return errorJson('INVALID_PARAMS', 'Geçersiz PDF kimliği.', 400);
      const found = await backend.getLibraryPdf(caller.userId, id);
      if (!found) return errorJson('NOT_FOUND', 'PDF bulunamadı.', 404);
      return new Response(found.bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          ...SYNC_CORS_HEADERS,
          'Content-Type': 'application/pdf',
          'Content-Disposition': contentDispositionOf(found.row.title),
          ...(found.row.sha256 ? { 'X-File-Sha256': found.row.sha256 } : {}),
        },
      });
    }

    if (req.method === 'POST' && route === '/heartbeat') {
      let rawBody: unknown = {};
      try {
        const txt = await readBodyText(req, MAX_AGENT_BODY_BYTES);
        rawBody = txt.trim() ? JSON.parse(txt) : {};
      } catch {
        return errorJson('INVALID_PARAMS', 'Geçersiz JSON gövdesi.', 400);
      }
      const parsed = HeartbeatBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return errorJson('INVALID_PARAMS', parsed.error.issues[0]?.message ?? 'Geçersiz heartbeat.', 400);
      }
      const syncedAt = parsed.data.syncedAt ?? new Date().toISOString();
      await backend.recordHeartbeat(caller.userId, syncedAt, parsed.data.conflicts);
      return jsonResponse({ ok: true, lastLocalSyncAt: syncedAt });
    }

    return errorJson('NOT_FOUND', `Bilinmeyen uç: ${req.method} ${route}`, 404);
  } catch (error) {
    if (error instanceof HttpError) {
      return errorJson(error.code.toUpperCase(), error.message, error.status);
    }
    return errorJson('INTERNAL_ERROR', 'Sunucuda beklenmeyen bir sorun çıktı.', 500);
  }
}
