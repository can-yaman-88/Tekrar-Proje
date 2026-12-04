// Shared path, size, conflict and sync-token rules for agent_files (SARTNAME 1.6).
// Used identically by mcp-server/tools-agent-files.ts and agent-sync Edge Function.

/** Maximum UTF-8 byte size of one agent workspace file (512 KiB). */
export const MAX_AGENT_FILE_BYTES = 524_288;

/** Allowed file extensions for agent_files. */
export const ALLOWED_AGENT_FILE_EXTS = ['md', 'tex', 'csv', 'json', 'txt'] as const;
export type AgentFileExt = (typeof ALLOWED_AGENT_FILE_EXTS)[number];

/** Maximum number of paths in a single `agent_files_read` call. */
export const MAX_AGENT_READ_PATHS = 20;

/** Strict format of a local-sync bearer token (`tsync_` + 64 lowercase hex). */
export const AGENT_SYNC_TOKEN_RE = /^tsync_[0-9a-f]{64}$/;

/** Matches local conflict copies written by tekrar-sync (`ad (çakışma YYYY-MM-DD HHMM).md`). */
const CONFLICT_PATH_RE = /\(çakışma \d{4}-\d{2}-\d{2} \d{4}(?:-\d+)?\)\.[^/]+$/i;

export const isConflictPath = (path: string): boolean => CONFLICT_PATH_RE.test(path);

export type PathValidationResult =
  | { ok: true; path: string }
  | { ok: false; error: string };

/**
 * Validates a relative agent_files path:
 * - Relative (no leading `/`, no Windows drive prefix)
 * - No `..` or `.` segments, no `\\`, no `//`, no control chars
 * - Length 3..240, trimmed
 * - Allowed extension: .md, .tex, .csv, .json, .txt
 */
export function validateAgentPath(raw: string): PathValidationResult {
  if (typeof raw !== 'string') return { ok: false, error: 'Dosya yolu metin olmalıdır.' };
  if (raw !== raw.trim()) return { ok: false, error: 'Dosya yolunun başında veya sonunda boşluk olamaz.' };
  const path = raw;
  if (path.length < 3 || path.length > 240) {
    return { ok: false, error: 'Dosya yolu 3 ile 240 karakter arasında olmalıdır.' };
  }
  if (/[\x00-\x1f\x7f]/.test(path)) {
    return { ok: false, error: 'Dosya yolunda kontrol karakteri bulunamaz.' };
  }
  if (path.includes('\\')) {
    return { ok: false, error: 'Dosya yolunda ters bölü (\\) kullanılamaz; `/` kullan.' };
  }
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) {
    return { ok: false, error: 'Mutlak dosya yolu yasaktır; göreli yol kullan (örn. memory/profil.md).' };
  }
  if (path.endsWith('/') || path.includes('//')) {
    return { ok: false, error: 'Dosya yolu `/` ile bitemez ve boş klasör segmenti (`//`) içeremez.' };
  }
  const segments = path.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return { ok: false, error: 'Dosya yolunda `.` veya `..` üst klasör referansı yasaktır.' };
    }
  }
  const last = segments[segments.length - 1]!;
  const dot = last.lastIndexOf('.');
  const ext = dot > 0 ? last.slice(dot + 1).toLowerCase() : '';
  if (!(ALLOWED_AGENT_FILE_EXTS as readonly string[]).includes(ext)) {
    return {
      ok: false,
      error: `İzin verilmeyen uzantı (.${ext || 'yok'}); yalnızca ${ALLOWED_AGENT_FILE_EXTS.map((e) => `.${e}`).join(', ')} desteklenir.`,
    };
  }
  return { ok: true, path };
}

export function validateAgentContent(content: string): { ok: true; sizeBytes: number } | { ok: false; error: string; sizeBytes: number } {
  const sizeBytes = new TextEncoder().encode(content).byteLength;
  if (sizeBytes > MAX_AGENT_FILE_BYTES) {
    return {
      ok: false,
      sizeBytes,
      error: `Dosya 512 KB (${MAX_AGENT_FILE_BYTES} bayt) sınırını aşıyor (${sizeBytes} bayt).`,
    };
  }
  return { ok: true, sizeBytes };
}

export async function sha256HexText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time equality comparison for equal-length hex digest strings (timing-safe). */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();
  if (normA.length === 0 || normA.length !== normB.length) return false;
  let diff = 0;
  for (let i = 0; i < normA.length; i++) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

/** Allowed `attachments.origin` values eligible for local library PDF sync. */
export const SYNCABLE_PDF_ORIGINS = ['mcp', 'assistant_doc', 'upload', 'automation'] as const;
