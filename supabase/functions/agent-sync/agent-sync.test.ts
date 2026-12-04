import { assert, assertEquals } from 'jsr:@std/assert@1';
import { sha256HexText, timingSafeEqualHex } from '../_shared/domain/agent-files.ts';
import type { Env } from '../_shared/env.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { authenticateMcp } from '../mcp-server/auth.ts';
import {
  type AgentFileRow,
  contentDispositionOf,
  handleAgentSyncRequest,
  type LibraryPdfRow,
  type SyncBackend,
  type SyncTokenRecord,
} from './sync.ts';

class MemorySyncBackend implements SyncBackend {
  tokens = new Map<string, SyncTokenRecord>();
  files = new Map<string, AgentFileRow>();
  pdfs = new Map<string, { row: LibraryPdfRow; bytes: Uint8Array }>();
  syncState = new Map<string, { lastLocalSyncAt: string | null; lastConflicts: unknown[] }>();
  touchedTokenIds: string[] = [];

  async addToken(userId: string, rawToken: string, revokedAt: string | null = null): Promise<string> {
    const hash = await sha256HexText(rawToken);
    const id = crypto.randomUUID();
    this.tokens.set(hash, { id, userId, tokenHash: hash, revokedAt });
    return id;
  }

  findTokenByHash(hash: string): Promise<SyncTokenRecord | null> {
    const hit = this.tokens.get(hash);
    if (!hit || hit.revokedAt !== null) return Promise.resolve(null);
    return Promise.resolve(hit);
  }

  touchTokenUsed(tokenId: string): Promise<void> {
    this.touchedTokenIds.push(tokenId);
    return Promise.resolve();
  }

  checkRateLimit(_userId: string): Promise<void> {
    return Promise.resolve();
  }

  listFiles(userId: string, includeArchived: boolean) {
    const out = [...this.files.values()]
      .filter((f) => f.id.startsWith(`${userId}:`) && (includeArchived || f.archivedAt === null))
      .map(({ id: _id, content: _content, ...rest }) => rest);
    return Promise.resolve(out);
  }

  getFile(userId: string, path: string): Promise<AgentFileRow | null> {
    return Promise.resolve(this.files.get(`${userId}:${path}`) ?? null);
  }

  createFile(userId: string, input: { path: string; content: string; sha256: string; sizeBytes: number }): Promise<AgentFileRow> {
    const row: AgentFileRow = {
      id: `${userId}:${input.path}`,
      path: input.path,
      content: input.content,
      version: 1,
      sha256: input.sha256,
      sizeBytes: input.sizeBytes,
      actor: 'local_sync',
      archivedAt: null,
      updatedAt: '2026-12-05T12:00:00.000Z',
    };
    this.files.set(row.id, row);
    return Promise.resolve(row);
  }

  async updateFile(
    userId: string,
    fileId: string,
    expectedVersion: number,
    input: { content: string },
  ): Promise<AgentFileRow | null> {
    const cur = this.files.get(fileId);
    if (!cur || !fileId.startsWith(`${userId}:`) || cur.version !== expectedVersion) return null;
    const sha256 = await sha256HexText(input.content);
    const updated: AgentFileRow = {
      ...cur,
      content: input.content,
      sha256,
      sizeBytes: new TextEncoder().encode(input.content).byteLength,
      version: cur.version + 1,
      archivedAt: null,
      updatedAt: '2026-12-05T12:05:00.000Z',
    };
    this.files.set(fileId, updated);
    return updated;
  }

  getSyncState(userId: string) {
    return Promise.resolve(this.syncState.get(userId) ?? { lastLocalSyncAt: null, lastConflicts: [] });
  }

  recordHeartbeat(userId: string, syncedAt: string, conflicts: { path: string; conflictPath: string; at: string }[]): Promise<void> {
    this.syncState.set(userId, { lastLocalSyncAt: syncedAt, lastConflicts: conflicts });
    return Promise.resolve();
  }

  listLibraryPdfs(userId: string): Promise<LibraryPdfRow[]> {
    return Promise.resolve(
      [...this.pdfs.values()].filter((e) => e.row.storagePath.startsWith(`${userId}/`)).map((e) => e.row),
    );
  }

  getLibraryPdf(userId: string, id: string) {
    const hit = this.pdfs.get(id);
    if (!hit || !hit.row.storagePath.startsWith(`${userId}/`)) return Promise.resolve(null);
    return Promise.resolve(hit);
  }
}

Deno.test('timingSafeEqualHex performs strict equal-length constant-time comparison', () => {
  const h = 'a'.repeat(64);
  assertEquals(timingSafeEqualHex(h, h), true);
  assertEquals(timingSafeEqualHex(h, h.toUpperCase()), true);
  assertEquals(timingSafeEqualHex(h, 'a'.repeat(63) + 'b'), false);
  assertEquals(timingSafeEqualHex(h, 'short'), false);
  assertEquals(timingSafeEqualHex('', ''), false);
});

Deno.test('agent-sync rejects missing, malformed, revoked or JWT tokens with 401', async () => {
  const backend = new MemorySyncBackend();
  const revokedToken = `tsync_${'c'.repeat(64)}`;
  await backend.addToken('user-1', revokedToken, '2026-12-05T00:00:00Z');

  for (const authHeader of [
    null,
    'Bearer not-a-sync-token',
    'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig',
    `Bearer ${revokedToken}`,
    `Bearer tsync_${'d'.repeat(64)}`,
  ]) {
    const headers = authHeader ? { Authorization: authHeader } : undefined;
    const res = await handleAgentSyncRequest(
      new Request('https://example.test/functions/v1/agent-sync/manifest', { headers }),
      backend,
    );
    assertEquals(res.status, 401, String(authHeader));
  }
});

Deno.test('agent-sync manifest, file CRUD, VERSION_CONFLICT, library PDFs and heartbeat work end-to-end', async () => {
  const backend = new MemorySyncBackend();
  const userId = '11111111-1111-4111-8111-111111111111';
  const token = `tsync_${'a'.repeat(64)}`;
  await backend.addToken(userId, token);

  const pdfId = '22222222-2222-4222-8222-222222222222';
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\nhello');
  backend.pdfs.set(pdfId, {
    row: {
      id: pdfId,
      title: 'ME202_Carnot_Ozet.pdf',
      storagePath: `${userId}/${pdfId}.pdf`,
      courseId: '33333333-3333-4333-8333-333333333333',
      courseCode: 'ME 202',
      courseName: 'Thermodynamics',
      topicTitle: 'Carnot',
      fileRole: 'study_material',
      category: 'summary',
      origin: 'mcp',
      sha256: 'e'.repeat(64),
      sizeBytes: pdfBytes.byteLength,
      updatedAt: '2026-12-05T10:00:00Z',
    },
    bytes: pdfBytes,
  });

  const auth = { Authorization: `Bearer ${token}` };

  // 1. PUT new file
  const put1 = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/file', {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'memory/profil.md', content: '# Profil v1', ifVersion: 'new' }),
    }),
    backend,
  );
  assertEquals(put1.status, 200);
  const put1Json = await put1.json();
  assertEquals(put1Json.file.version, 1);

  // 2. PUT update with ifVersion: 1 → v2
  const put2 = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/file', {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'memory/profil.md', content: '# Profil v2', ifVersion: 1 }),
    }),
    backend,
  );
  assertEquals(put2.status, 200);
  assertEquals((await put2.json()).file.version, 2);

  // 3. Stale PUT with ifVersion: 1 → 409 VERSION_CONFLICT + currentContent
  const conflict = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/file', {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'memory/profil.md', content: '# Eski tabanlı', ifVersion: 1 }),
    }),
    backend,
  );
  assertEquals(conflict.status, 409);
  const conflictJson = await conflict.json();
  assertEquals(conflictJson.error.code, 'VERSION_CONFLICT');
  assertEquals(conflictJson.error.details.currentVersion, 2);
  assertEquals(conflictJson.error.details.currentContent, '# Profil v2');

  // 4. GET /file & GET /manifest
  const readRes = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/file?path=memory%2Fprofil.md', { headers: auth }),
    backend,
  );
  assertEquals(readRes.status, 200);
  assertEquals((await readRes.json()).file.content, '# Profil v2');

  const manifestRes = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/manifest', { headers: auth }),
    backend,
  );
  assertEquals(manifestRes.status, 200);
  assertEquals((await manifestRes.json()).files.length, 1);

  // 5. GET /library-pdfs & download
  const pdfListRes = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/library-pdfs', { headers: auth }),
    backend,
  );
  assertEquals(pdfListRes.status, 200);
  assertEquals((await pdfListRes.json()).files[0].id, pdfId);

  const pdfDlRes = await handleAgentSyncRequest(
    new Request(`https://example.test/functions/v1/agent-sync/library-pdfs/${pdfId}`, { headers: auth }),
    backend,
  );
  assertEquals(pdfDlRes.status, 200);
  assertEquals(pdfDlRes.headers.get('content-type'), 'application/pdf');
  assertEquals(await pdfDlRes.text(), '%PDF-1.4\nhello');

  // 6. POST /heartbeat updates lastLocalSyncAt
  const hbRes = await handleAgentSyncRequest(
    new Request('https://example.test/functions/v1/agent-sync/heartbeat', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncedAt: '2026-12-05T14:30:00Z', conflicts: [] }),
    }),
    backend,
  );
  assertEquals(hbRes.status, 200);
  assertEquals((await backend.getSyncState(userId)).lastLocalSyncAt, '2026-12-05T14:30:00Z');
});

Deno.test('sync token is refused by MCP authentication (scoped strictly to agent-sync)', async () => {
  const syncToken = `tsync_${'f'.repeat(64)}`;
  let authGetUserCalled = false;
  const fakeService = {
    auth: {
      getUser: () => {
        authGetUserCalled = true;
        return Promise.resolve({ data: { user: { id: 'should-never-run' } }, error: null });
      },
    },
  } as unknown as TypedClient;
  const caller = await authenticateMcp(syncToken, {} as Env, fakeService);
  assertEquals(caller, null);
  assertEquals(authGetUserCalled, false);
  assert(syncToken.startsWith('tsync_'));
});

Deno.test('a Turkish PDF title still makes a valid download header', () => {
  const header = contentDispositionOf('ME 202 · Sınav "özeti" (1)');
  // A header value must be bytes ≤ 0xFF: Headers throws otherwise.
  const headers = new Headers({ 'Content-Disposition': header });
  assertEquals(headers.get('Content-Disposition'), header);
  assertEquals(
    header,
    `attachment; filename="ME 202  Snav _ozeti_ (1).pdf"; filename*=UTF-8''ME%20202%20%C2%B7%20S%C4%B1nav%20%22%C3%B6zeti%22%20%281%29.pdf`,
  );
  assertEquals(contentDispositionOf('notlar.PDF'), `attachment; filename="notlar.PDF"; filename*=UTF-8''notlar.PDF`);
  assertEquals(contentDispositionOf('ğüşı'), `attachment; filename="gus.pdf"; filename*=UTF-8''%C4%9F%C3%BC%C5%9F%C4%B1.pdf`);
});
