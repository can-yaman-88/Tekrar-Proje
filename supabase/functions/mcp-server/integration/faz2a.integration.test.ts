// Faz 2a end-to-end integration tests against a live Supabase stack (SARTNAME 1.4, 1.5, 1.6, R6, R18).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { MAX_UPLOAD_BYTES } from '../tools-docs.ts';
import {
  findHandleByTitle,
  IT_ANON_KEY,
  IT_ENABLED,
  IT_URL,
  McpClient,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopic(
  f: TestFixture,
  courseName: string,
  code: string,
  topicTitles: readonly string[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code })
    .select('id')
    .single();
  if (cErr) throw new Error(cErr.message);

  const { data: topics, error: tErr } = await f.service
    .from('topics')
    .insert(
      topicTitles.map((title, idx) => ({
        user_id: f.userId,
        course_id: course.id,
        title,
        week_number: idx + 1,
        position: idx,
        in_study_cycle: true,
      })),
    )
    .select('id');
  if (tErr) throw new Error(tErr.message);
  return { courseId: course.id, topicIds: topics.map((t) => t.id) };
}

/** Builds a valid ~300 KB PNG-like payload (starts with PNG magic signature + deterministic padding). */
function buildSyntheticPngBase64(targetBytes: number): string {
  const bytes = new Uint8Array(targetBytes);
  // Standard 8-byte PNG signature
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) bytes[i] = sig[i]!;
  for (let i = sig.length; i < targetBytes; i++) bytes[i] = i & 0xff;
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

Deno.test({
  name: 'Faz 2a · 1.5 Permanent handles across sessions, tombstones, legacy error, Z handles (R6), and note links intact',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 202', ['Carnot Çevrimi']);
      const topicId = topicIds[0]!;
      const { data: taskRow } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Carnot kalıcı kod görevi',
          type: 'quiz',
          due_date: f.today,
          estimated_minutes: 25,
          source: 'manual',
        })
        .select('id')
        .single();
      assert(taskRow?.id);

      // Existing note with UUID wiki-link [[topic:<uuid>|Carnot Çevrimi]]
      const { data: noteRow } = await f.service
        .from('notes')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Carnot Notu',
          body: `Özet: [[topic:${topicId}|Carnot Çevrimi]] verimi $1 - T_C/T_H$.`,
        })
        .select('id')
        .single();
      assert(noteRow?.id);

      // Session 1 reads state
      const state1 = await f.mcp.callTool('get_state', { full: true });
      const handle1 = findHandleByTitle(state1.text, 'T', 'Carnot kalıcı kod görevi');
      const topicHandle1 = findHandleByTitle(state1.text, 'K', 'Carnot Çevrimi');
      assert(/^T[0-9a-f]{8}$/.test(handle1), `Expected permanent handle, got ${handle1}`);
      assertEquals(handle1, `T${taskRow.id.slice(0, 8).toLowerCase()}`);

      // Session 2 (brand new MCP session for same user) gets the EXACT same permanent handle
      const mcp2 = new McpClient(IT_URL, f.token);
      await mcp2.initialize('tekrar-it-session-2');
      const state2 = await mcp2.callTool('get_state', { full: true });
      const handle2 = findHandleByTitle(state2.text, 'T', 'Carnot kalıcı kod görevi');
      assertEquals(handle2, handle1);

      // Legacy sequential code (T1) returns explicit upgrade error
      const legacyRes = await mcp2.callTool('record_task_results', {
        mode: 'dry_run',
        results: [{ task: 'T1', outcome: 'done' }],
      });
      assertEquals(legacyRes.isError, true);
      assertEquals((legacyRes.structured.error as { code?: string } | undefined)?.code, 'INVALID_PARAMS');
      assert(legacyRes.text.includes('kodlar artık kalıcı'), legacyRes.text);

      // Existing note [[topic:<uuid>|Ad]] link stays intact and readable via permanent N… handle
      const { data: noteLinks } = await f.service
        .from('note_links')
        .select('target_kind, target_topic_id')
        .eq('source_note_id', noteRow.id);
      assertEquals(noteLinks?.length, 1);
      assertEquals(noteLinks?.[0]?.target_kind, 'topic');
      assertEquals(noteLinks?.[0]?.target_topic_id, topicId);

      const readNoteRes = await mcp2.callTool('read_note', { note: `N${noteRow.id.slice(0, 8).toLowerCase()}` });
      assertEquals(readNoteRes.isError, false, readNoteRes.text);
      assert(readNoteRes.text.includes('Carnot Çevrimi'));

      // R6: create_study_material emits permanent Z… handle (not raw UUID) and save_document accepts it
      const mat = await f.mcp.callTool('create_study_material', {
        kind: 'summary',
        topics: [topicHandle1],
        brief: 'Türkçe hazırla',
        content: {
          title: 'Carnot Kısa Özeti',
          markdown:
            '## Carnot Çevrimi\n\nTersinir bir ısı makinesinin en yüksek verimi mutlak sıcaklıklarla verilir: $\\eta = 1 - \\frac{T_C}{T_H}$. Sıcaklıklar mutlaka Kelvin cinsinden yazılmalıdır.',
        },
      });
      assertEquals(mat.isError, false, mat.text);
      const docHandle = mat.structured.document as string;
      assert(/^Z[0-9a-f]{8}$/.test(docHandle), `Expected Z<8hex> handle, got ${String(docHandle)}`);
      const saved = await mcp2.callTool('save_document', { document: docHandle, topic: topicHandle1 });
      assertEquals(saved.isError, false, saved.text);
      const savedFileHandle = saved.structured.file as string;
      assert(/^E[0-9a-f]{8}$/.test(savedFileHandle));

      // Delete task → tombstone trigger fires → calling with old permanent code returns NOT_FOUND "silinmiş."
      await f.service.from('tasks').delete().eq('id', taskRow.id);
      const deletedRes = await mcp2.callTool('record_task_results', {
        mode: 'dry_run',
        results: [{ task: handle1, outcome: 'done' }],
      });
      assertEquals(deletedRes.isError, true);
      assertEquals((deletedRes.structured.error as { code?: string } | undefined)?.code, 'NOT_FOUND');
      assert(deletedRes.text.includes('silinmiş'), deletedRes.text);

      // Clean up storage object created by save_document
      const { data: atts } = await f.service.from('attachments').select('storage_path').eq('user_id', f.userId);
      const paths = (atts ?? []).map((a) => a.storage_path).filter((p): p is string => Boolean(p));
      if (paths.length > 0) await f.service.storage.from('attachments').remove(paths);
    });
  },
});

Deno.test({
  name: 'Faz 2a · 1.4 render_document (Turkish+math, broken LaTeX RENDER_FAILED) & upload_file (300 KB PNG, FILE_TOO_LARGE)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Fizik II', 'PHYS 102', ['Gauss Yasası']);
      const topicId = topicIds[0]!;
      const { data: taskRow } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Gauss ödev çözümü',
          type: 'problem_set',
          due_date: f.today,
          estimated_minutes: 40,
          source: 'homework',
        })
        .select('id')
        .single();
      assert(taskRow?.id);

      const s0 = await f.mcp.callTool('get_state', { full: true });
      const kGauss = findHandleByTitle(s0.text, 'K', 'Gauss Yasası');
      const tGauss = findHandleByTitle(s0.text, 'T', 'Gauss ödev çözümü');

      try {
        // 1. render_document (Markdown, Turkish + math, keepSource: true, layout: 'boox')
        const rendered = await f.mcp.callTool('render_document', {
          title: 'Gauss Yasası Özeti',
          source: '# Gauss Yasası\n\nElektrik akısı ($\\Phi_E$) kapalı yüzeyde:\n\n$$\n\\oint \\vec{E} \\cdot d\\vec{A} = \\frac{Q_{\\text{iç}}}{\\varepsilon_0}\n$$\n\nTürkçe karakterler: ç ğ ı İ ö ş ü.',
          format: 'markdown',
          kind: 'summary',
          role: 'study_material',
          layout: 'boox',
          keepSource: true,
          topic: kGauss,
        });
        assertEquals(rendered.isError, false, rendered.text);
        assertEquals(rendered.structured.ok, true);
        assert(/^E[0-9a-f]{8}$/.test(String(rendered.structured.file)));
        assert(/^E[0-9a-f]{8}$/.test(String(rendered.structured.sourceFile)));
        // Faz 3a made BOOX real: the old "comes with Faz 3a" notice is gone.
        assert(!((rendered.structured.warnings as string[] | undefined) ?? []).some((w) => w.includes('Faz 3a')));

        const { data: attRows } = await f.service
          .from('attachments')
          .select('id, title, mime_type, origin, file_role, storage_path')
          .eq('user_id', f.userId)
          .order('created_at', { ascending: true });
        assertEquals(attRows?.length, 2, 'PDF and .md source both stored in library');
        const pdfRow = attRows!.find((r) => r.mime_type === 'application/pdf');
        const mdRow = attRows!.find((r) => r.mime_type === 'text/markdown');
        assert(pdfRow && mdRow);
        assertEquals(pdfRow.origin, 'mcp');
        assertEquals(pdfRow.file_role, 'study_material');
        assert(pdfRow.title.startsWith('PHYS102_'), `Expected KLASOR_YAPISI prefix, got ${pdfRow.title}`);

        const { data: pdfBlob } = await f.service.storage.from('attachments').download(pdfRow.storage_path!);
        assert(pdfBlob);
        const head = new TextDecoder().decode(new Uint8Array(await pdfBlob.arrayBuffer()).slice(0, 5));
        assertEquals(head, '%PDF-');

        // 2. Broken LaTeX → RENDER_FAILED with line number and ZERO new attachments
        const broken = await f.mcp.callTool('render_document', {
          title: 'Bozuk Belge',
          source: '\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\nHi\n\\end{document}',
          format: 'latex',
          topic: kGauss,
        });
        assertEquals(broken.isError, true);
        assertEquals((broken.structured.error as { code?: string } | undefined)?.code, 'RENDER_FAILED');
        assertEquals((broken.structured.error as { details?: { line?: number } } | undefined)?.details?.line, 2);

        const { count: countAfterBroken } = await f.service
          .from('attachments')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', f.userId);
        assertEquals(countAfterBroken, 2, 'broken render leaves zero partial rows');

        // 3. upload_file: ~300 KB PNG attached to task
        const pngBase64 = buildSyntheticPngBase64(300 * 1024);
        const uploaded = await f.mcp.callTool('upload_file', {
          fileName: 'gauss_cozum.png',
          mimeType: 'image/png',
          contentBase64: pngBase64,
          role: 'student_work',
          task: tGauss,
        });
        assertEquals(uploaded.isError, false, uploaded.text);
        assertEquals(uploaded.structured.sizeBytes, 300 * 1024);
        const { data: taskAtts } = await f.service
          .from('attachments')
          .select('id, mime_type, file_role, task_id, size_bytes')
          .eq('user_id', f.userId)
          .eq('task_id', taskRow.id);
        assertEquals(taskAtts?.length, 1);
        assertEquals(taskAtts?.[0]?.mime_type, 'image/png');
        assertEquals(taskAtts?.[0]?.file_role, 'student_work');
        assertEquals(taskAtts?.[0]?.size_bytes, 300 * 1024);

        // 4. upload_file: > 1.5 MB rejected with FILE_TOO_LARGE + details.limitBytes
        const tooBig = await f.mcp.callTool('upload_file', {
          fileName: 'dev.txt',
          mimeType: 'text/plain',
          text: 'x'.repeat(MAX_UPLOAD_BYTES + 1024),
          topic: kGauss,
        });
        assertEquals(tooBig.isError, true);
        assertEquals((tooBig.structured.error as { code?: string } | undefined)?.code, 'FILE_TOO_LARGE');
        assertEquals(
          (tooBig.structured.error as { details?: { limitBytes?: number } } | undefined)?.details?.limitBytes,
          MAX_UPLOAD_BYTES,
        );
      } finally {
        const { data: atts } = await f.service.from('attachments').select('storage_path').eq('user_id', f.userId);
        const paths = (atts ?? []).map((a) => a.storage_path).filter((p): p is string => Boolean(p));
        if (paths.length > 0) await f.service.storage.from('attachments').remove(paths);
      }
    });
  },
});

Deno.test({
  name: 'Faz 2a · 1.6 agent_files_*, VERSION_CONFLICT, agent-sync token isolation, and R18 can_write=false',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Calculus II', 'MATH 212', ['Taylor Serileri']);
      const s0 = await f.mcp.callTool('get_state', { full: true });
      const kTaylor = findHandleByTitle(s0.text, 'K', 'Taylor Serileri');

      try {
        // 1. agent_files_write ("new") → v1
        const w1 = await f.mcp.callTool('agent_files_write', {
          path: 'memory/profil.md',
          content: '# Profil\nHedef: 90+\n',
          ifVersion: 'new',
        });
        assertEquals(w1.isError, false, w1.text);
        assertEquals(w1.structured.version, 1);

        // 2. agent_files_edit → v2 + v1 archived in agent_file_versions
        const ed = await f.mcp.callTool('agent_files_edit', {
          path: 'memory/profil.md',
          ifVersion: 1,
          replace: [{ find: 'Hedef: 90+', with: 'Hedef: 95+' }],
          append: 'Not: Taylor önemli.',
        });
        assertEquals(ed.isError, false, ed.text);
        assertEquals(ed.structured.version, 2);

        const { data: versions } = await f.service
          .from('agent_file_versions')
          .select('version, content')
          .eq('user_id', f.userId)
          .eq('path', 'memory/profil.md');
        assertEquals(versions?.length, 1);
        assertEquals(versions?.[0]?.version, 1);
        assert(versions?.[0]?.content.includes('Hedef: 90+'));

        // 3. Stale ifVersion: 1 → VERSION_CONFLICT with currentVersion & currentContent
        const conflict = await f.mcp.callTool('agent_files_write', {
          path: 'memory/profil.md',
          content: '# Bayat yazım',
          ifVersion: 1,
        });
        assertEquals(conflict.isError, true);
        const conflictErr = conflict.structured.error as {
          code?: string;
          details?: { currentVersion?: number; currentContent?: string };
        };
        assertEquals(conflictErr.code, 'VERSION_CONFLICT');
        assertEquals(conflictErr.details?.currentVersion, 2);
        assert(conflictErr.details?.currentContent?.includes('Hedef: 95+'));

        // 4. agent_files_read & agent_files_list & agent_files_archive (archive + restore)
        const rd = await f.mcp.callTool('agent_files_read', { paths: ['memory/profil.md', 'memory/yok.md'] });
        assertEquals(rd.isError, false, rd.text);
        assertEquals((rd.structured.missing as string[]) ?? [], ['memory/yok.md']);
        assert(((rd.structured.files as { content: string }[]) ?? [])[0]?.content.includes('Taylor önemli'));

        const arch = await f.mcp.callTool('agent_files_archive', { paths: ['memory/profil.md'], restore: false });
        assertEquals(arch.isError, false, arch.text);
        const listHidden = await f.mcp.callTool('agent_files_list', {});
        assertEquals(((listHidden.structured.files as unknown[]) ?? []).length, 0);

        const rest = await f.mcp.callTool('agent_files_archive', { paths: ['memory/profil.md'], restore: true });
        assertEquals(rest.isError, false, rest.text);
        const listBack = await f.mcp.callTool('agent_files_list', {});
        assertEquals(((listBack.structured.files as unknown[]) ?? []).length, 1);

        // Render one PDF so agent-sync /library-pdfs has a file to serve
        const pdfRes = await f.mcp.callTool('render_document', {
          title: 'Taylor Özeti',
          source: '# Taylor\n$$e^x = \\sum_{n=0}^{\\infty} \\frac{x^n}{n!}$$',
          format: 'markdown',
          keepSource: false,
          topic: kTaylor,
        });
        assertEquals(pdfRes.isError, false, pdfRes.text);

        // 5. Issue sync token via authenticated RPC and test /functions/v1/agent-sync
        const { data: issuedRaw, error: issueErr } = await f.user.rpc('issue_agent_sync_token', {
          p_label: 'Faz 2a IT',
        });
        if (issueErr) throw new Error(issueErr.message);
        const syncToken = (issuedRaw as { token?: string } | null)?.token ?? '';
        assert(/^tsync_[0-9a-f]{64}$/.test(syncToken), `Unexpected sync token: ${syncToken}`);

        const syncBase = `${IT_URL}/functions/v1/agent-sync`;
        // Reject missing, wrong, and Supabase JWT tokens
        assertEquals((await fetch(`${syncBase}/manifest`)).status, 401);
        assertEquals(
          (await fetch(`${syncBase}/manifest`, { headers: { Authorization: `Bearer tsync_${'0'.repeat(64)}` } })).status,
          401,
        );
        assertEquals(
          (await fetch(`${syncBase}/manifest`, { headers: { Authorization: `Bearer ${f.token}` } })).status,
          401,
        );

        // Sync token MUST be refused by mcp-server AND PostgREST REST API
        const mcpWithSyncTok = await fetch(`${IT_URL}/functions/v1/mcp-server`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${syncToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        });
        assertEquals(mcpWithSyncTok.status, 401);
        await mcpWithSyncTok.body?.cancel();

        const restWithSyncTok = await fetch(`${IT_URL}/rest/v1/tasks?select=id`, {
          headers: { apikey: IT_ANON_KEY, Authorization: `Bearer ${syncToken}` },
        });
        assertEquals(restWithSyncTok.status, 401);
        await restWithSyncTok.body?.cancel();

        // Valid sync token works across manifest, file, library-pdfs, heartbeat
        const authHdr = { Authorization: `Bearer ${syncToken}` };
        const manRes = await fetch(`${syncBase}/manifest`, { headers: authHdr });
        assertEquals(manRes.status, 200);
        const manJson = await manRes.json();
        assertEquals(manJson.files.length, 1);

        const putConflict = await fetch(`${syncBase}/file`, {
          method: 'PUT',
          headers: { ...authHdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: 'memory/profil.md', content: 'eski', ifVersion: 1 }),
        });
        assertEquals(putConflict.status, 409);
        assertEquals((await putConflict.json()).error.code, 'VERSION_CONFLICT');

        const putOk = await fetch(`${syncBase}/file`, {
          method: 'PUT',
          headers: { ...authHdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: 'memory/profil.md', content: '# Profil v3 (yerel)', ifVersion: 2 }),
        });
        assertEquals(putOk.status, 200);
        assertEquals((await putOk.json()).file.version, 3);

        const pdfList = await fetch(`${syncBase}/library-pdfs`, { headers: authHdr });
        assertEquals(pdfList.status, 200);
        const pdfListJson = await pdfList.json();
        assert(pdfListJson.files.length >= 1);
        const pdfId = pdfListJson.files[0].id as string;
        const pdfDl = await fetch(`${syncBase}/library-pdfs/${pdfId}`, { headers: authHdr });
        assertEquals(pdfDl.status, 200);
        assertEquals(new TextDecoder().decode(new Uint8Array(await pdfDl.arrayBuffer()).slice(0, 5)), '%PDF-');

        const syncedAt = '2026-12-05T15:00:00.000Z';
        const hb = await fetch(`${syncBase}/heartbeat`, {
          method: 'POST',
          headers: { ...authHdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncedAt, conflicts: [] }),
        });
        assertEquals(hb.status, 200);

        const listAfterHb = await f.mcp.callTool('agent_files_list', {});
        assertEquals(listAfterHb.isError, false);
        assert(typeof listAfterHb.structured.lastLocalSync === 'string');

        // 6. R18: can_write = false refuses every new Faz 2a writing tool while reads stay allowed
        await f.setCanWrite(false);
        const deniedCalls = [
          await f.mcp.callTool('render_document', { title: 'Red', source: '# X', topic: kTaylor }),
          await f.mcp.callTool('upload_file', { fileName: 'x.txt', mimeType: 'text/plain', text: 'x', topic: kTaylor }),
          await f.mcp.callTool('agent_files_write', { path: 'memory/red.md', content: 'x', ifVersion: 'new' }),
          await f.mcp.callTool('agent_files_edit', { path: 'memory/profil.md', append: 'x' }),
          await f.mcp.callTool('agent_files_archive', { paths: ['memory/profil.md'] }),
        ];
        for (const res of deniedCalls) {
          assertEquals(res.isError, true);
          assertEquals((res.structured.error as { code?: string } | undefined)?.code, 'WRITE_DISABLED');
        }
        // Read-only agent_files tools stay allowed
        assertEquals((await f.mcp.callTool('agent_files_list', {})).isError, false);
        assertEquals((await f.mcp.callTool('agent_files_read', { paths: ['memory/profil.md'] })).isError, false);
        assert(topicIds.length === 1);
      } finally {
        const { data: atts } = await f.service.from('attachments').select('storage_path').eq('user_id', f.userId);
        const paths = (atts ?? []).map((a) => a.storage_path).filter((p): p is string => Boolean(p));
        if (paths.length > 0) await f.service.storage.from('attachments').remove(paths);
      }
    });
  },
});
