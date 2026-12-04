// Persistent agent workspace files MCP tools (SARTNAME 1.6):
//   - agent_files_list: lists active (or archived) files with lastLocalSync & conflict flags
//   - agent_files_read: reads up to 20 files by relative path
//   - agent_files_write: creates or updates a file with optimistic concurrency (`ifVersion` | "new")
//   - agent_files_edit: targeted find/replace and/or append edits with version history
//   - agent_files_archive: archives or restores files (no delete; K7 ItemResult[])
import { z } from 'zod';
import {
  isConflictPath,
  MAX_AGENT_FILE_BYTES,
  MAX_AGENT_READ_PATHS,
  sha256HexText,
  validateAgentContent,
  validateAgentPath,
} from '../_shared/domain/agent-files.ts';
import { HttpError } from '../_shared/errors.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import { editedBody } from './text-edit.ts';
import { basePlan, requestIdField, tool, type ToolDef } from './tool-def.ts';

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const escapeLike = (raw: string): string => raw.replace(/[\\%_]/g, (m) => `\\${m}`);

function requireValidAgentPath(raw: string): string {
  const checked = validateAgentPath(raw);
  if (!checked.ok) {
    throw new McpToolError('INVALID_PARAMS', checked.error, { details: { path: raw } });
  }
  return checked.path;
}

function requireValidAgentContent(content: string): number {
  const checked = validateAgentContent(content);
  if (!checked.ok) {
    throw new McpToolError('FILE_TOO_LARGE', checked.error, {
      details: { limitBytes: MAX_AGENT_FILE_BYTES, actualBytes: checked.sizeBytes },
    });
  }
  return checked.sizeBytes;
}

/** Builds a standardized VERSION_CONFLICT error carrying the latest server version & content. */
export function buildVersionConflictError(input: {
  path: string;
  expectedVersion: number | 'new';
  currentVersion: number;
  currentContent: string;
  sha256: string;
  archivedAt?: string | null;
}): McpToolError {
  const message =
    input.expectedVersion === 'new'
      ? `${input.path} zaten var (sürüm ${input.currentVersion}). Güncellemek için ifVersion: ${input.currentVersion} gönder.`
      : `${input.path} sürüm çakışması: beklenen sürüm ${input.expectedVersion}, güncel sürüm ${input.currentVersion}.`;
  return new McpToolError('VERSION_CONFLICT', message, {
    details: {
      path: input.path,
      expectedVersion: input.expectedVersion,
      currentVersion: input.currentVersion,
      currentContent: input.currentContent,
      sha256: input.sha256,
      ...(input.archivedAt !== undefined ? { archivedAt: input.archivedAt } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// agent_files_list
// ---------------------------------------------------------------------------
const agentFilesList = tool({
  name: 'agent_files_list',
  description:
    'List the student\'s persistent agent workspace files (e.g. memory/**, _Genel/**) with version, size, last updated ' +
    'time, conflict-copy flags and the computer\'s lastLocalSync timestamp from tekrar-sync. Filter optionally by path prefix.',
  input: z.object({
    prefix: z.string().trim().max(200).optional().describe('Optional path prefix filter (e.g. "memory/" or "_Genel/").'),
    includeArchived: z.boolean().default(false).describe('true: include archived files as well (default false).'),
    limit: z.number().int().min(1).max(500).default(200),
  }),
  annotations: { title: 'Çalışma dosyalarını listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Çalışma dosyaları listelendi'), light: true }),
  async run(scope, args) {
    const { user, userId } = scope.ctx;
    let query = user
      .from('agent_files')
      .select('path, version, size_bytes, sha256, actor, archived_at, updated_at')
      .eq('user_id', userId);
    if (!args.includeArchived) query = query.is('archived_at', null);
    if (args.prefix) {
      if (args.prefix.includes('..') || args.prefix.includes('\\') || args.prefix.startsWith('/')) {
        throw new McpToolError('INVALID_PARAMS', 'Geçersiz yol öneki (prefix).', { details: { prefix: args.prefix } });
      }
      query = query.like('path', `${escapeLike(args.prefix)}%`);
    }
    const [filesRes, syncRes] = await Promise.all([
      query.order('path', { ascending: true }).limit(args.limit),
      user.from('agent_sync_state').select('last_local_sync_at, last_conflicts').eq('user_id', userId).maybeSingle(),
    ]);
    if (filesRes.error) throw dbError('list agent_files', filesRes.error);
    if (syncRes.error) throw dbError('load agent_sync_state', syncRes.error);

    const lastLocalSync = syncRes.data?.last_local_sync_at ?? null;
    const lastConflicts = Array.isArray(syncRes.data?.last_conflicts) ? syncRes.data.last_conflicts : [];
    const files = (filesRes.data ?? []).map((row) => ({
      path: row.path,
      version: row.version,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      actor: row.actor,
      archivedAt: row.archived_at,
      updatedAt: row.updated_at,
      isConflict: isConflictPath(row.path),
    }));

    const syncLine = `Son yerel eşitleme: ${lastLocalSync ?? 'henüz yok'}.`;
    const conflictCount = files.filter((f) => f.isConflict).length;
    const conflictLine =
      conflictCount > 0 ? `Dikkat: ${conflictCount} çakışma kopyası var (iki tarafta da değişen dosya).` : '';
    const fileLines = files.map((f) => {
      const flags = [
        f.isConflict ? 'ÇAKIŞMA' : null,
        f.archivedAt ? 'ARŞİV' : null,
      ].filter(Boolean);
      const badge = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
      return `- ${f.path}${badge} · v${f.version} · ${f.sizeBytes} B · ${f.updatedAt.slice(0, 16)}`;
    });

    return {
      text: [
        syncLine,
        ...(conflictLine ? [conflictLine] : []),
        files.length === 0 ? 'Bu ölçütlere uyan çalışma dosyası yok.' : `${files.length} dosya:`,
        ...fileLines,
      ].join('\n'),
      structured: {
        files,
        lastLocalSync,
        lastConflicts,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// agent_files_read
// ---------------------------------------------------------------------------
const agentFilesRead = tool({
  name: 'agent_files_read',
  description:
    'Read the content and current version of up to 20 agent workspace files by relative path. Returns missing paths ' +
    'separately so you know which files need to be created with ifVersion="new".',
  input: z.object({
    paths: z
      .array(z.string().min(3).max(240))
      .min(1)
      .max(MAX_AGENT_READ_PATHS)
      .describe(`Relative file paths to read (at most ${MAX_AGENT_READ_PATHS}).`),
  }),
  annotations: { title: 'Çalışma dosyalarını oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => ({ ...basePlan(null, `${args.paths.length} çalışma dosyası okundu`), light: true }),
  async run(scope, args) {
    const validPaths = [...new Set(args.paths.map(requireValidAgentPath))];
    const { user, userId } = scope.ctx;
    const { data, error } = await user
      .from('agent_files')
      .select('path, content, version, size_bytes, sha256, actor, archived_at, updated_at')
      .eq('user_id', userId)
      .in('path', validPaths);
    if (error) throw dbError('read agent_files', error);

    const byPath = new Map((data ?? []).map((row) => [row.path, row]));
    const files: {
      path: string;
      content: string;
      version: number;
      sizeBytes: number;
      sha256: string;
      actor: string;
      archivedAt: string | null;
      updatedAt: string;
      isConflict: boolean;
    }[] = [];
    const missing: string[] = [];

    for (const p of validPaths) {
      const row = byPath.get(p);
      if (!row) {
        missing.push(p);
        continue;
      }
      files.push({
        path: row.path,
        content: row.content,
        version: row.version,
        sizeBytes: row.size_bytes,
        sha256: row.sha256,
        actor: row.actor,
        archivedAt: row.archived_at,
        updatedAt: row.updated_at,
        isConflict: isConflictPath(row.path),
      });
    }

    const blocks = files.map(
      (f) => `<agent_file path="${f.path}" version="${f.version}"${f.archivedAt ? ' archived="true"' : ''}>\n${f.content}\n</agent_file>`,
    );
    if (missing.length > 0) blocks.push(`Bulunamayan yollar: ${missing.join(', ')}`);

    return {
      text: blocks.join('\n\n') || 'Dosya bulunamadı.',
      structured: { files, missing },
    };
  },
});

// ---------------------------------------------------------------------------
// agent_files_write
// ---------------------------------------------------------------------------
const agentFilesWrite = tool({
  name: 'agent_files_write',
  description:
    'Create or overwrite an agent workspace file (relative path, .md/.tex/.csv/.json/.txt, <= 512 KB). Requires ' +
    'optimistic concurrency: pass `ifVersion: "new"` to create a new file or the integer `version` you last read to ' +
    'update an existing one. Returns VERSION_CONFLICT with current version and content on mismatch. Old versions are kept automatically.',
  input: z.object({
    path: z.string().min(3).max(240).describe('Relative path (e.g. "memory/profil.md", "_Genel/plan.md").'),
    content: z.string().describe('Full UTF-8 file content (<= 512 KB).'),
    ifVersion: z
      .union([z.literal('new'), z.number().int().min(1)])
      .describe('"new" to create a new file, or the exact current integer version to update.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Çalışma dosyası yaz', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, `Çalışma dosyası yazıldı: ${args.path}`),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const path = requireValidAgentPath(args.path);
    const sizeBytes = requireValidAgentContent(args.content);
    const { user, userId } = scope.ctx;
    const actor = scope.deps.session.actorKind;
    const sha256 = await sha256HexText(args.content);

    const { data: existing, error: selErr } = await user
      .from('agent_files')
      .select('id, path, content, version, sha256, archived_at')
      .eq('user_id', userId)
      .eq('path', path)
      .maybeSingle();
    if (selErr) throw dbError('load agent_file for write', selErr);

    if (args.ifVersion === 'new') {
      if (existing) {
        throw buildVersionConflictError({
          path,
          expectedVersion: 'new',
          currentVersion: existing.version,
          currentContent: existing.content,
          sha256: existing.sha256,
          archivedAt: existing.archived_at,
        });
      }
      const { data: inserted, error: insErr } = await user
        .from('agent_files')
        .insert({
          user_id: userId,
          path,
          content: args.content,
          sha256,
          size_bytes: sizeBytes,
          version: 1,
          actor,
        })
        .select('path, version, size_bytes, sha256, updated_at')
        .single();
      if (insErr) {
        if (insErr.code === '23505') {
          const { data: raced } = await user
            .from('agent_files')
            .select('content, version, sha256, archived_at')
            .eq('user_id', userId)
            .eq('path', path)
            .maybeSingle();
          if (raced) {
            throw buildVersionConflictError({
              path,
              expectedVersion: 'new',
              currentVersion: raced.version,
              currentContent: raced.content,
              sha256: raced.sha256,
              archivedAt: raced.archived_at,
            });
          }
        }
        if (insErr.code === '23514') throw new McpToolError('INVALID_PARAMS', insErr.message, { cause: insErr });
        throw dbError('insert agent_file', insErr);
      }
      return {
        text: `${inserted.path} oluşturuldu (v${inserted.version}, ${inserted.size_bytes} bayt).`,
        structured: {
          path: inserted.path,
          version: inserted.version,
          sizeBytes: inserted.size_bytes,
          sha256: inserted.sha256,
          updatedAt: inserted.updated_at,
          created: true,
        },
      };
    }

    // Update existing file with optimistic concurrency
    if (!existing) {
      throw new McpToolError(
        'NOT_FOUND',
        `${path} bulunamadı; yeni dosya oluşturmak için ifVersion: "new" kullan.`,
        { details: { path } },
      );
    }
    if (existing.version !== args.ifVersion) {
      throw buildVersionConflictError({
        path,
        expectedVersion: args.ifVersion,
        currentVersion: existing.version,
        currentContent: existing.content,
        sha256: existing.sha256,
        archivedAt: existing.archived_at,
      });
    }

    const { data: updated, error: updErr } = await user
      .from('agent_files')
      .update({
        content: args.content,
        actor,
        archived_at: null,
      })
      .eq('id', existing.id)
      .eq('user_id', userId)
      .eq('version', args.ifVersion)
      .select('path, version, size_bytes, sha256, updated_at')
      .maybeSingle();
    if (updErr) {
      if (updErr.code === '23514') throw new McpToolError('INVALID_PARAMS', updErr.message, { cause: updErr });
      throw dbError('update agent_file', updErr);
    }
    if (!updated) {
      const { data: raced } = await user
        .from('agent_files')
        .select('content, version, sha256, archived_at')
        .eq('user_id', userId)
        .eq('path', path)
        .maybeSingle();
      if (raced) {
        throw buildVersionConflictError({
          path,
          expectedVersion: args.ifVersion,
          currentVersion: raced.version,
          currentContent: raced.content,
          sha256: raced.sha256,
          archivedAt: raced.archived_at,
        });
      }
      throw new McpToolError('NOT_FOUND', `${path} bulunamadı.`, { details: { path } });
    }

    return {
      text: `${updated.path} güncellendi (v${updated.version}, ${updated.size_bytes} bayt).`,
      structured: {
        path: updated.path,
        version: updated.version,
        sizeBytes: updated.size_bytes,
        sha256: updated.sha256,
        updatedAt: updated.updated_at,
        created: false,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// agent_files_edit
// ---------------------------------------------------------------------------
const agentFilesEdit = tool({
  name: 'agent_files_edit',
  description:
    'Edit an existing agent workspace file in place using exact find/with replacements and/or appending text at the end. ' +
    'Pass `ifVersion` to enforce optimistic concurrency (VERSION_CONFLICT on mismatch). Previous content is automatically ' +
    'archived into version history.',
  input: z.object({
    path: z.string().min(3).max(240).describe('Relative path of the existing file.'),
    ifVersion: z.number().int().min(1).optional().describe('Optional expected integer version for optimistic concurrency.'),
    replace: z
      .array(z.object({ find: z.string().min(1).max(20_000), with: z.string().max(100_000) }))
      .max(30)
      .optional()
      .describe('Exact text replacements (each `find` must occur once).'),
    append: z.string().min(1).max(200_000).optional().describe('Text appended to the end of the file.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Çalışma dosyasını düzenle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, `Çalışma dosyası düzenlendi: ${args.path}`),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const path = requireValidAgentPath(args.path);
    const hasReplace = (args.replace?.length ?? 0) > 0;
    const hasAppend = args.append !== undefined && args.append.length > 0;
    if (!hasReplace && !hasAppend) {
      throw new McpToolError('INVALID_PARAMS', '`replace` veya `append` alanlarından en az biri zorunludur.');
    }

    const { user, userId } = scope.ctx;
    const { data: existing, error: selErr } = await user
      .from('agent_files')
      .select('id, path, content, version, sha256, archived_at')
      .eq('user_id', userId)
      .eq('path', path)
      .maybeSingle();
    if (selErr) throw dbError('load agent_file for edit', selErr);
    if (!existing) {
      throw new McpToolError('NOT_FOUND', `${path} bulunamadı.`, { details: { path } });
    }
    if (args.ifVersion !== undefined && existing.version !== args.ifVersion) {
      throw buildVersionConflictError({
        path,
        expectedVersion: args.ifVersion,
        currentVersion: existing.version,
        currentContent: existing.content,
        sha256: existing.sha256,
        archivedAt: existing.archived_at,
      });
    }

    let nextContent = existing.content;
    if (hasReplace) {
      const edited = editedBody(nextContent, { replace: args.replace }, MAX_AGENT_FILE_BYTES);
      if ('error' in edited) {
        throw new McpToolError('INVALID_PARAMS', edited.error, { details: { path } });
      }
      nextContent = edited.body;
    }
    if (hasAppend) {
      const appended = editedBody(nextContent, { append: args.append }, MAX_AGENT_FILE_BYTES);
      if ('error' in appended) {
        throw new McpToolError('INVALID_PARAMS', appended.error, { details: { path } });
      }
      nextContent = appended.body;
    }

    requireValidAgentContent(nextContent);

    const { data: updated, error: updErr } = await user
      .from('agent_files')
      .update({
        content: nextContent,
        actor: scope.deps.session.actorKind,
      })
      .eq('id', existing.id)
      .eq('user_id', userId)
      .eq('version', existing.version)
      .select('path, version, size_bytes, sha256, updated_at')
      .maybeSingle();
    if (updErr) {
      if (updErr.code === '23514') throw new McpToolError('INVALID_PARAMS', updErr.message, { cause: updErr });
      throw dbError('edit agent_file', updErr);
    }
    if (!updated) {
      const { data: raced } = await user
        .from('agent_files')
        .select('content, version, sha256, archived_at')
        .eq('user_id', userId)
        .eq('path', path)
        .maybeSingle();
      if (raced) {
        throw buildVersionConflictError({
          path,
          expectedVersion: args.ifVersion ?? existing.version,
          currentVersion: raced.version,
          currentContent: raced.content,
          sha256: raced.sha256,
          archivedAt: raced.archived_at,
        });
      }
      throw new McpToolError('NOT_FOUND', `${path} bulunamadı.`, { details: { path } });
    }

    return {
      text: `${updated.path} düzenlendi (v${updated.version}, ${updated.size_bytes} bayt).`,
      structured: {
        path: updated.path,
        version: updated.version,
        sizeBytes: updated.size_bytes,
        sha256: updated.sha256,
        updatedAt: updated.updated_at,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// agent_files_archive
// ---------------------------------------------------------------------------
const agentFilesArchive = tool({
  name: 'agent_files_archive',
  description:
    'Archive agent workspace files so they leave active lists without ever deleting history, or restore archived files ' +
    '(`restore: true`). Returns per-path ItemResult[] outcomes (K7).',
  input: z.object({
    paths: z.array(z.string().min(3).max(240)).min(1).max(50).describe('Relative paths to archive or restore.'),
    restore: z.boolean().default(false).describe('false (default): archive files. true: restore archived files.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Çalışma dosyalarını arşivle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, args.restore ? `Çalışma dosyaları geri alındı (${args.paths.length})` : `Çalışma dosyaları arşivlendi (${args.paths.length})`),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, userId } = scope.ctx;
    const results: ItemResult[] = [];
    const validByIndex: { index: number; path: string }[] = [];

    for (let i = 0; i < args.paths.length; i++) {
      const checked = validateAgentPath(args.paths[i]!);
      if (!checked.ok) {
        results.push({ index: i, input: args.paths[i], status: 'rejected', reason: checked.error });
      } else {
        validByIndex.push({ index: i, path: checked.path });
      }
    }

    if (validByIndex.length > 0) {
      const uniquePaths = [...new Set(validByIndex.map((v) => v.path))];
      const { data: rows, error: selErr } = await user
        .from('agent_files')
        .select('id, path, archived_at')
        .eq('user_id', userId)
        .in('path', uniquePaths);
      if (selErr) throw dbError('load agent_files for archive', selErr);
      const byPath = new Map((rows ?? []).map((r) => [r.path, r]));

      const idsToChange: string[] = [];
      const changedPaths = new Set<string>();
      for (const entry of validByIndex) {
        const row = byPath.get(entry.path);
        if (!row) {
          results.push({ index: entry.index, input: entry.path, status: 'rejected', reason: 'Dosya bulunamadı.' });
          continue;
        }
        const alreadyInTarget = args.restore ? row.archived_at === null : row.archived_at !== null;
        if (alreadyInTarget) {
          results.push({
            index: entry.index,
            input: entry.path,
            status: 'skipped',
            reason: args.restore ? 'Dosya zaten etkin.' : 'Dosya zaten arşivli.',
          });
          continue;
        }
        if (!changedPaths.has(entry.path)) {
          changedPaths.add(entry.path);
          idsToChange.push(row.id);
        }
        results.push({
          index: entry.index,
          input: entry.path,
          status: 'applied',
          reason: args.restore ? 'arşivden çıkarıldı' : 'arşivlendi',
        });
      }

      if (idsToChange.length > 0) {
        const { error: updErr } = await user
          .from('agent_files')
          .update({ archived_at: args.restore ? null : new Date().toISOString() })
          .eq('user_id', userId)
          .in('id', idsToChange);
        if (updErr) throw dbError('archive agent_files', updErr);
      }
    }

    results.sort((a, b) => a.index - b.index);
    const appliedCount = results.filter((r) => r.status === 'applied').length;
    const head = args.restore
      ? `${appliedCount} dosya arşivden çıkarıldı.`
      : `${appliedCount} dosya arşivlendi (silinmedi).`;

    return {
      text: [head, formatItemResults(results)].filter(Boolean).join('\n\n'),
      structured: {
        restore: args.restore,
        applied: appliedCount,
        results,
      },
    };
  },
});

export const AGENT_FILE_TOOLS: readonly ToolDef[] = [
  agentFilesList,
  agentFilesRead,
  agentFilesWrite,
  agentFilesEdit,
  agentFilesArchive,
] as ToolDef[];
