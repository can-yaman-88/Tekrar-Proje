// Faz 3a end-to-end integration tests against a live Supabase stack (SARTNAME 3.1, 3.2, 3.3, 3.4, 3.6).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { PDFDocument } from 'pdf-lib';
import { toBase64 } from '../../_shared/files/file-text.ts';
import { PDF_PAGE_DIMENSIONS } from '../../assistant-chat/outside/pdf.ts';
import { encodeRawPixelsToPng, IMAGE_UNAVAILABLE_WARNING_CODE, previewStoragePath } from '../file-images.ts';
import { codeOf } from '../permanent-handles.ts';
import {
  findHandleByTitle,
  IT_ANON_KEY,
  IT_ENABLED,
  IT_URL,
  llmQueue,
  llmReset,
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

/** Minimal valid 8x8 grayscale JFIF baseline JPEG for in-test raster & scanned-PDF fixtures. */
function buildTinyJpeg(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xdb, 0x00, 0x43, 0x00, ...Array.from({ length: 64 }, () => 0x08),
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, ...Array.from({ length: 15 }, () => 0x00), 0x00,
    0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, ...Array.from({ length: 15 }, () => 0x00), 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x3f,
    0xff, 0xd9,
  ]);
}

// ---------------------------------------------------------------------------
// 3.1 & 3.2: Structured mock_exam, read_document (Z… & E…), BOOX layout & pageSize
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3a · 3.1 & 3.2 structured mock_exam, read_document(Z/E), BOOX 1-question/page & profile page size',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 202', ['Kontrol Hacimleri (Ch5)']);
      const topicId = topicIds[0]!;
      const topicHandle = codeOf('K', topicId);

      // 1. Brief call without content includes no-sub-parts & end answer-key rules
      const briefRes = await f.mcp.callTool('create_study_material', {
        kind: 'mock_exam',
        topics: [topicHandle],
        questionCount: 6,
        brief: 'ME 202 Ch5 için 6 soruluk yapılandırılmış deneme sınavı.',
      });
      assertEquals(briefRes.isError, false, briefRes.text);
      assert(briefRes.text.includes('Yazım talimatı'), briefRes.text);
      assert(briefRes.text.toLowerCase().includes('alt şık') || briefRes.text.toLowerCase().includes('sub-part'), briefRes.text);

      // 2. Seed 6 real topic_patterns (validated since Faz 3b) and create structured 6-question mock_exam
      const patSeed = await f.mcp.callTool('manage_patterns', {
        create: Array.from({ length: 6 }, (_, i) => ({
          topic: topicHandle,
          title: `Ch5 Örüntü ${i + 1}`,
          steps: [`Kontrol hacmi sınırını çiz (${i + 1})`, 'Sürekli akış enerji dengesini yaz'],
        })),
      });
      assertEquals(patSeed.isError, false, patSeed.text);
      const patternHandles = (patSeed.structured.created as { pattern: string }[]).map((p) => p.pattern);
      assertEquals(patternHandles.length, 6);

      const questions = Array.from({ length: 6 }, (_, i) => ({
        id: `Q${i + 1}`,
        topic: topicHandle,
        pattern: patternHandles[i]!,
        points: i < 4 ? 15 : 20,
        prompt: `Problem ${i + 1}: Steam enters a steady-flow nozzle at $P_1 = ${300 + i * 50}\\,\\text{kPa}$. Find exit velocity.`,
        answer: `Exit velocity for Q${i + 1} is $V_2 = ${120 + i * 10}\\,\\text{m/s}$.`,
        rubric: [
          { step: 'Steady-flow energy balance', points: 5 },
          { step: 'Final velocity with units', points: i < 4 ? 10 : 15 },
        ],
      }));
      const created = await f.mcp.callTool('create_study_material', {
        kind: 'mock_exam',
        topics: [topicHandle],
        questionCount: 6,
        brief: 'ME 202 Ch5 için 6 soruluk yapılandırılmış deneme sınavı.',
        content: {
          title: 'ME 202 Ch5 Deneme Sınavı',
          questions,
        },
      });
      assertEquals(created.isError, false, created.text);
      const zHandle = created.structured.document as string;
      assert(typeof zHandle === 'string' && zHandle.startsWith('Z'), `Expected Z… handle, got ${JSON.stringify(created.structured)}`);
      assertEquals(created.structured.questionsCount, 6);
      assertEquals(created.structured.pointTotal, 100);

      // 3. read_document(Z…) returns structured questions, pointTotal & validated O… pattern
      const readZ = await f.mcp.callTool('read_document', { document: zHandle });
      assertEquals(readZ.isError, false, readZ.text);
      assertEquals(readZ.structured.title, 'ME 202 Ch5 Deneme Sınavı');
      assertEquals(readZ.structured.kind, 'mock_exam');
      assertEquals(readZ.structured.pointTotal, 100);
      const zQuestions = readZ.structured.questions as { id: string; topic: string; pattern?: string; points: number }[];
      assertEquals(zQuestions.length, 6);
      assertEquals(zQuestions[0]?.topic, topicHandle);
      assertEquals(zQuestions[0]?.pattern, patternHandles[0]);

      // 4. Student sets BOOX page size to A5 in profiles (via authenticated user client)
      const { error: prefErr } = await f.user
        .from('profiles')
        .update({ boox_page_size: 'A5' })
        .eq('id', f.userId);
      assertEquals(prefErr, null);

      // 5. save_document(layout: "boox") respects profile A5 & produces >= 7 pages (6 questions + end key)
      const saved = await f.mcp.callTool('save_document', {
        document: zHandle,
        topic: topicHandle,
        layout: 'boox',
      });
      assertEquals(saved.isError, false, saved.text);
      const eHandle = saved.structured.file as string;
      assert(typeof eHandle === 'string' && eHandle.startsWith('E'));
      assertEquals(saved.structured.layout, 'boox');
      assertEquals(saved.structured.pageSize, 'A5');
      assert((saved.structured.pages as number) >= 7, `Expected >= 7 BOOX pages, got ${saved.structured.pages}`);

      // Verify actual stored PDF bytes have A5 dimensions
      const { data: attRow } = await f.service
        .from('attachments')
        .select('storage_path, page_count')
        .eq('user_id', f.userId)
        .eq('title', 'ME 202 Ch5 Deneme Sınavı')
        .single();
      assert(attRow?.storage_path);
      const { data: pdfBlob } = await f.service.storage.from('attachments').download(attRow.storage_path);
      assert(pdfBlob);
      const loadedPdf = await PDFDocument.load(new Uint8Array(await pdfBlob.arrayBuffer()));
      assert(loadedPdf.getPageCount() >= 7);
      assertEquals(Math.round(loadedPdf.getPage(0).getSize().width), Math.round(PDF_PAGE_DIMENSIONS.A5.width));
      assertEquals(Math.round(loadedPdf.getPage(0).getSize().height), Math.round(PDF_PAGE_DIMENSIONS.A5.height));

      // 6. read_document(E…) returns structured questions from persisted attachments.structured_doc
      const readE = await f.mcp.callTool('read_document', { document: eHandle });
      assertEquals(readE.isError, false, readE.text);
      assertEquals(readE.structured.pointTotal, 100);
      assertEquals((readE.structured.questions as unknown[]).length, 6);

      // 7. render_document(layout: "boox") produces BOOX PDF with zero Faz 2a warning
      const rendered = await f.mcp.callTool('render_document', {
        title: 'BOOX Çalışma Kâğıdı',
        source: [
          '### Soru 1 (50 puan)',
          'İzotermal işi bul.',
          '**Cevap:** $W = nRT \\ln(V_2/V_1)$.',
          '',
          '### Soru 2 (50 puan)',
          'Carnot verimini bul.',
          '**Cevap:** $\\eta = 1 - T_L/T_H$.',
        ].join('\n'),
        kind: 'worksheet',
        layout: 'boox',
        pageSize: 'A4',
        topic: topicHandle,
        keepSource: false,
      });
      assertEquals(rendered.isError, false, rendered.text);
      assertEquals(rendered.structured.layout, 'boox');
      assertEquals(rendered.structured.pageSize, 'A4');
      assert(!rendered.text.includes('henüz'), `Unexpected Faz 2a warning: ${rendered.text}`);
      assert((rendered.structured.pages as number) >= 3, `Expected >= 3 pages (2 questions + end key), got ${rendered.structured.pages}`);
    });
  },
});

// ---------------------------------------------------------------------------
// 3.3: record_attempt (exam.point_table, out_of_scope, blank, task link, change_events, telemetry)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3a · 3.3 record_attempt scoring, exam.pointTable defaults, task update, attempts & weak_spots tag telemetry',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 202', ['Bölüm 5']);
      const courseHandle = codeOf('D', courseId);
      const topicHandle = codeOf('K', topicIds[0]!);

      await f.mcp.callTool('begin_session', { kind: 'chat', label: 'Deneme değerlendirme' });

      // Seed an exam with pointTable (34 + 66 = 100) via manage_exams
      const examDate = new Date(Date.parse(`${f.today}T00:00:00Z`) + 10 * 86400_000).toISOString().slice(0, 10);
      const examRes = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        create: [
          {
            course: courseHandle,
            kind: 'midterm',
            title: 'ME 202 Vize 1',
            date: examDate,
            pointTable: [
              { label: 'Q1', points: 34 },
              { label: 'Q2', points: 66 },
            ],
          },
        ],
      });
      assertEquals(examRes.isError, false, examRes.text);
      const state1 = await f.mcp.callTool('get_state', { full: true });
      const examHandle = findHandleByTitle(state1.text, 'S', 'ME 202 Vize 1');

      // Seed a scorable task + a group parent task
      const { data: scorableTask } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'ME 202 Ch5 Deneme Görevi',
          type: 'problem_set',
          due_date: f.today,
          estimated_minutes: 45,
          source: 'manual',
        })
        .select('id')
        .single();
      assert(scorableTask);
      const taskHandle = codeOf('T', scorableTask.id);

      const { data: groupParent } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'Grup Kartı',
          type: 'learning',
          due_date: f.today,
          source: 'manual',
        })
        .select('id')
        .single();
      assert(groupParent);
      await f.service.from('tasks').insert({
        user_id: f.userId,
        topic_id: topicIds[0]!,
        parent_task_id: groupParent.id,
        title: 'Grup Adımı 1',
        type: 'problem_set',
        due_date: f.today,
        source: 'manual',
      });

      // Group parent task must be rejected with TASK_IS_GROUP
      const groupErr = await f.mcp.callTool('record_attempt', {
        source: { title: 'Grup red testi' },
        task: codeOf('T', groupParent.id),
        items: [{ questionId: 'Q1', points: 10, maxPoints: 10, status: 'correct' }],
      });
      assertEquals(groupErr.isError, true);
      assertEquals((groupErr.structured.error as { code?: string })?.code, 'TASK_IS_GROUP');

      // Seed two real topic_patterns (validated since Faz 3b)
      const patRes = await f.mcp.callTool('manage_patterns', {
        create: [
          { topic: topicHandle, title: 'Lületaşı akışı', steps: ['Kütle dengesi yaz'] },
          { topic: topicHandle, title: 'Türbin enerji dengesi', steps: ['Entalpi farkını al'] },
        ],
      });
      assertEquals(patRes.isError, false, patRes.text);
      const [pat1, pat2] = (patRes.structured.created as { pattern: string }[]).map((p) => p.pattern);
      assert(pat1 && pat2);

      // Attempt 1: ME 202 Ch5 using exam.pointTable defaults (23/34 + 25/66 = 48/100) + linked task
      const att1 = await f.mcp.callTool('record_attempt', {
        source: { exam: examHandle, title: 'ME 202 Ch5 Deneme 1' },
        task: taskHandle,
        items: [
          { questionId: 'Q1', topic: topicHandle, pattern: pat1, points: 23, status: 'partial', tags: ['S'] },
          { questionId: 'Q2', topic: topicHandle, pattern: pat2, points: 25, status: 'partial', tags: ['S', 'M'] },
        ],
      });
      assertEquals(att1.isError, false, att1.text);
      const a1Handle = att1.structured.attempt as string;
      assert(typeof a1Handle === 'string' && a1Handle.startsWith('A'));
      assertEquals((att1.structured.totals as { got: number; max: number; inScopeMax: number }).got, 48);
      assertEquals((att1.structured.totals as { got: number; max: number; inScopeMax: number }).max, 100);
      assertEquals((att1.structured.totals as { got: number; max: number; inScopeMax: number }).inScopeMax, 100);
      assert(att1.structured.taskDailyLogId, 'Expected linked task dailyLogId');

      // Linked task was updated via 1.1 path (48/100 < 60% -> score_passed=false)
      const { data: updatedTask } = await f.service
        .from('tasks')
        .select('status, completed_count, correct_count, score_passed')
        .eq('id', scorableTask.id)
        .single();
      assertEquals(updatedTask?.completed_count, 100);
      assertEquals(updatedTask?.correct_count, 48);
      assertEquals(updatedTask?.score_passed, false);

      // Attempt 2: out_of_scope deducted from inScopeMax; blank excluded from tags & mistakeCandidates
      const att2 = await f.mcp.callTool('record_attempt', {
        source: { title: 'ME 202 Ch5 Ek Set' },
        items: [
          { questionId: 'Q1', topic: topicHandle, points: 20, maxPoints: 25, status: 'partial', tags: ['S'] },
          { questionId: 'Q2', topic: topicHandle, points: 0, maxPoints: 25, status: 'blank', tags: ['S', 'C'] },
          { questionId: 'Q3', topic: topicHandle, points: 0, maxPoints: 50, status: 'out_of_scope', tags: ['C'] },
        ],
      });
      assertEquals(att2.isError, false, att2.text);
      const t2 = att2.structured.totals as { got: number; max: number; inScopeMax: number; blankCount: number; outOfScopeCount: number };
      assertEquals(t2.got, 20);
      assertEquals(t2.max, 100);
      assertEquals(t2.inScopeMax, 50);
      assertEquals(t2.blankCount, 1);
      assertEquals(t2.outOfScopeCount, 1);
      assertEquals((att2.structured.mistakeCandidates as { questionId: string }[]).map((m) => m.questionId), ['Q1']);

      // Verify quiz_finished change_events logged
      const { data: ceRows } = await f.service
        .from('change_events')
        .select('kind, actor, summary')
        .eq('user_id', f.userId)
        .eq('kind', 'quiz_finished');
      assert((ceRows ?? []).length >= 2, `Expected quiz_finished events, got ${JSON.stringify(ceRows)}`);
      assertEquals(ceRows![0]?.actor, 'claude_chat');

      // Telemetry: view:"attempts" & view:"weak_spots" tag line
      const telAttempts = await f.mcp.callTool('read_telemetry', { view: 'attempts', course: courseHandle, days: 14 });
      assertEquals(telAttempts.isError, false, telAttempts.text);
      assert(telAttempts.text.includes('ME 202 Ch5 Deneme 1'), telAttempts.text);
      assert(telAttempts.text.includes('48/100'), telAttempts.text);
      assert(telAttempts.text.includes(pat1), telAttempts.text);

      const telWeak = await f.mcp.callTool('read_telemetry', { view: 'weak_spots', course: courseHandle, days: 14 });
      assertEquals(telWeak.isError, false, telWeak.text);
      // 3 non-blank S tags across attempts (Q1, Q2 in att1 + Q1 in att2; Q2 blank in att2 is excluded!)
      assert(telWeak.text.includes('S (işaret/birim): son 14 günde 3 kez'), telWeak.text);
    });
  },
});

// ---------------------------------------------------------------------------
// 3.4: update_mistake_book (tags, similar, evidence reopen, propose checkbox card) & list_mistakes
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3a · 3.4 mistake book tags, similar warning, evidence reopen, propose checkbox apply & list_mistakes',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 202', ['Entropi']);
      const courseHandle = codeOf('D', courseId);
      const topicHandle = codeOf('K', topicIds[0]!);

      // Record an attempt to link in evidence
      const att = await f.mcp.callTool('record_attempt', {
        source: { title: 'Entropi Quiz' },
        items: [{ questionId: 'Q1', topic: topicHandle, points: 5, maxPoints: 20, status: 'partial', tags: ['S'] }],
      });
      assertEquals(att.isError, false, att.text);
      const attemptHandle = att.structured.attempt as string;

      // 1. Add mistake with tag S
      const add1 = await f.mcp.callTool('update_mistake_book', {
        add: [
          {
            topic: topicHandle,
            body: 'Entropi değişiminde Q/T işaretini ters aldım',
            correction: 'Sistemden ısı çıkıyorsa Q negatiftir',
            tags: ['S'],
          },
        ],
      });
      assertEquals(add1.isError, false, add1.text);
      const addedList = add1.structured.added as { mistake: string; tags: string[] }[];
      assertEquals(addedList.length, 1);
      const h1 = addedList[0]!.mistake;
      assertEquals(addedList[0]!.tags, ['S']);

      // 2. Adding a similarly worded mistake returns similar:[h1] warning
      const addSimilar = await f.mcp.callTool('update_mistake_book', {
        mode: 'propose',
        add: [
          {
            topic: topicHandle,
            body: 'Entropi hesabında Q/T işaretini ters alma hatası',
            tags: ['S'],
          },
          {
            topic: topicHandle,
            body: 'İdeal gaz sabiti R birimini kJ yerine J aldım',
            tags: ['S', 'A'],
          },
        ],
      });
      assertEquals(addSimilar.isError, false, addSimilar.text);
      assert((addSimilar.structured.similar as string[]).includes(h1), `Expected similar to include ${h1}`);
      const cardRef = addSimilar.structured.card as string;
      const proposalItems = addSimilar.structured.items as { id: string; body?: string }[];
      assertEquals(proposalItems.length, 2);

      // Verify propose wrote nothing yet & appears in list_pending_cards(kind:"mistakes")
      const pending = await f.mcp.callTool('list_pending_cards', { kind: 'mistakes' });
      assertEquals(pending.isError, false, pending.text);
      assert((pending.structured.cards as { card: string }[]).some((c) => c.card === cardRef));

      // Student selectively checks ONLY the 2nd item ("p2") via web assistant-chat card_action
      const [messageId, cardId] = cardRef.split(':');
      const webRes = await fetch(`${IT_URL}/functions/v1/assistant-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${f.token}`,
          apikey: IT_ANON_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'card_action',
          messageId,
          cardId,
          op: 'apply',
          today: f.today,
          selectedIds: [proposalItems[1]!.id],
        }),
      });
      assert(webRes.ok, `card_action failed (${webRes.status}): ${await webRes.text()}`);

      // Only 2 total mistakes exist (h1 + selected p2; unchecked p1 was NOT written)
      const listAfterPropose = await f.mcp.callTool('list_mistakes', { status: 'open', topic: topicHandle });
      assertEquals(listAfterPropose.isError, false, listAfterPropose.text);
      assertEquals((listAfterPropose.structured.mistakes as unknown[]).length, 2);

      // 3. Resolve h1, then attach evidence linked to attempt -> reopens with reopenedCount=1, occurrences=2
      const res1 = await f.mcp.callTool('update_mistake_book', { resolve: [h1] });
      assertEquals(res1.isError, false, res1.text);

      const ev1 = await f.mcp.callTool('update_mistake_book', {
        evidence: [
          {
            mistake: h1,
            attempt: attemptHandle,
            note: 'Entropi Quiz Q1 içinde yine aynı işaret hatası',
          },
        ],
      });
      assertEquals(ev1.isError, false, ev1.text);
      const evOut = (ev1.structured.evidences as { mistake: string; occurrences: number; reopened: boolean; reopenedCount: number }[])[0]!;
      assertEquals(evOut.mistake, h1);
      assertEquals(evOut.occurrences, 2);
      assertEquals(evOut.reopened, true);
      assertEquals(evOut.reopenedCount, 1);

      // 4. list_mistakes filters by course, tag:'S', minOccurrences:2 and includes evidence history
      const filtered = await f.mcp.callTool('list_mistakes', {
        status: 'open',
        course: courseHandle,
        tag: 'S',
        minOccurrences: 2,
      });
      assertEquals(filtered.isError, false, filtered.text);
      const found = filtered.structured.mistakes as {
        mistake: string;
        occurrences: number;
        reopenedCount: number;
        history: { note: string; attempt?: string }[];
      }[];
      assertEquals(found.length, 1);
      assertEquals(found[0]?.mistake, h1);
      assertEquals(found[0]?.occurrences, 2);
      assertEquals(found[0]?.reopenedCount, 1);
      assertEquals(found[0]?.history.length, 1);
      assertEquals(found[0]?.history[0]?.attempt, attemptHandle);
    });
  },
});

// 3.4: a mistake-book card that half fails keeps what it wrote and retries only the rest
Deno.test({
  name: 'Faz 3a · 3.4 a half-failed mistake card resumes: written items are never written twice',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 203', ['Entalpi']);
      const topicHandle = codeOf('K', topicIds[0]!);

      const seeded = await f.mcp.callTool('update_mistake_book', {
        add: [{ topic: topicHandle, body: 'Entalpi tablosunda yanlış satırı okudum', tags: ['T'] }],
      });
      assertEquals(seeded.isError, false, seeded.text);
      const hOld = (seeded.structured.added as { mistake: string }[])[0]!.mistake;

      const proposed = await f.mcp.callTool('update_mistake_book', {
        mode: 'propose',
        add: [{ topic: topicHandle, body: 'Kısmi türevde sabit tutulan değişkeni karıştırdım', tags: ['C'] }],
        evidence: [{ mistake: hOld, note: 'Ödev 4 soru 2 yine aynı satır' }],
      });
      assertEquals(proposed.isError, false, proposed.text);
      const cardRef = proposed.structured.card as string;
      const [messageId, cardId] = cardRef.split(':');

      // The evidence's mistake goes away before the student presses: that item must fail.
      const { error: delErr } = await f.service.from('topic_mistakes').delete().eq('user_id', f.userId).neq('body', 'x');
      if (delErr) throw new Error(delErr.message);

      const press = () =>
        fetch(`${IT_URL}/functions/v1/assistant-chat`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${f.token}`, apikey: IT_ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'card_action', messageId, cardId, op: 'apply', today: f.today }),
        });

      const first = await press();
      const firstBody = await first.json();
      assert(first.ok, `first press failed (${first.status}): ${JSON.stringify(firstBody)}`);
      const card = (firstBody.cards as { id: string; status: string; appliedIds: string[]; error: string | null }[]).find(
        (c) => c.id === cardId,
      )!;
      assertEquals(card.status, 'proposed');
      assertEquals(card.appliedIds.length, 1);
      assert(card.error && card.error.length > 0);

      // A second press retries only the failing evidence; nothing new goes in, so it is refused.
      const second = await press();
      await second.body?.cancel();
      assertEquals(second.ok, false);

      const { data: rows } = await f.service
        .from('topic_mistakes')
        .select('body')
        .eq('user_id', f.userId)
        .eq('body', 'Kısmi türevde sabit tutulan değişkeni karıştırdım');
      assertEquals(rows?.length, 1);
    });
  },
});

// ---------------------------------------------------------------------------
// 3.6: read_file (PNG, scanned PDF with embedded JPEG, vector PDF fallback + preview, >6 pages cap) & scan_file
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3a · 3.6 read_file three-layer image support, 6-page cap & scan_file OCR pipeline',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Fizik', 'PHYS 101', ['Kuvvetler']);
      const topicHandle = codeOf('K', topicIds[0]!);

      // Layer 1 fixture: small 4x4 PNG uploaded via upload_file
      const pngBytes = await encodeRawPixelsToPng({
        width: 4,
        height: 4,
        channels: 3,
        pixels: new Uint8Array(4 * 4 * 3).fill(200),
      });
      const upPng = await f.mcp.callTool('upload_file', {
        fileName: 'tahta.png',
        mimeType: 'image/png',
        contentBase64: toBase64(pngBytes),
        topic: topicHandle,
      });
      assertEquals(upPng.isError, false, upPng.text);
      const pngHandle = upPng.structured.file as string;

      const readPng = await f.mcp.callTool('read_file', { file: pngHandle, as: 'image' });
      assertEquals(readPng.isError, false, readPng.text);
      assertEquals(readPng.images.length, 1);
      assertEquals(readPng.images[0]?.mimeType, 'image/png');
      assertEquals(readPng.structured.layer, 'direct_image');

      // Layer 2 fixture: 2-page PDF with embedded 8x8 JPEG on each page
      const tinyJpeg = buildTinyJpeg();
      const scanDoc = await PDFDocument.create();
      const jpg = await scanDoc.embedJpg(tinyJpeg);
      scanDoc.addPage([200, 200]).drawImage(jpg, { x: 0, y: 0, width: 200, height: 200 });
      scanDoc.addPage([200, 200]).drawImage(jpg, { x: 0, y: 0, width: 200, height: 200 });
      const scannedPdfBytes = await scanDoc.save();

      const upScanPdf = await f.mcp.callTool('upload_file', {
        fileName: 'boox-cozum.pdf',
        mimeType: 'application/pdf',
        contentBase64: toBase64(scannedPdfBytes),
        topic: topicHandle,
      });
      assertEquals(upScanPdf.isError, false, upScanPdf.text);
      const scanPdfHandle = upScanPdf.structured.file as string;

      const readScanPdf = await f.mcp.callTool('read_file', { file: scanPdfHandle, pages: '1-2', as: 'image' });
      assertEquals(readScanPdf.isError, false, readScanPdf.text);
      assertEquals(readScanPdf.images.length, 2);
      assertEquals(readScanPdf.images[0]?.mimeType, 'image/jpeg');
      assertEquals((readScanPdf.structured.layers as { embedded: number[] }).embedded, [1, 2]);

      // Exceeding 6-page limit returns INVALID_PARAMS
      const tooMany = await f.mcp.callTool('read_file', { file: scanPdfHandle, pages: '1-7', as: 'image' });
      assertEquals(tooMany.isError, true);
      assertEquals((tooMany.structured.error as { code?: string })?.code, 'INVALID_PARAMS');

      // Layer 3 fixture: vector PDF via render_document -> first warns IMAGE_UNAVAILABLE_FOR_VECTOR_PDF,
      // then after caching p1.jpg preview in storage returns the JPEG preview!
      const vecDoc = await f.mcp.callTool('render_document', {
        title: 'Vektörel Ders Notu',
        source: '## Newton Yasaları\n\n$F = ma$ temel hareket denklemidir.',
        kind: 'summary',
        topic: topicHandle,
        keepSource: false,
      });
      assertEquals(vecDoc.isError, false, vecDoc.text);
      const vecHandle = vecDoc.structured.file as string;

      const vecBefore = await f.mcp.callTool('read_file', { file: vecHandle, pages: '1', as: 'image' });
      assertEquals(vecBefore.isError, false, vecBefore.text);
      assertEquals(vecBefore.images.length, 0);
      const warns = (vecBefore.structured.warnings ?? []) as { code: string }[];
      assert(warns.some((w) => w.code === IMAGE_UNAVAILABLE_WARNING_CODE), JSON.stringify(vecBefore.structured));
      assert(vecBefore.text.includes('Newton'), 'Vector fallback must return text layer');

      // Simulate web pdf.js uploading cached p1.jpg preview into student's storage folder
      const { data: vecAtt } = await f.service
        .from('attachments')
        .select('id')
        .eq('user_id', f.userId)
        .eq('title', 'PHYS_101_Kuvvetler_Ozet.pdf')
        .maybeSingle();
      const { data: fallbackAtt } = vecAtt
        ? { data: vecAtt }
        : await f.service
            .from('attachments')
            .select('id')
            .eq('user_id', f.userId)
            .eq('mime_type', 'application/pdf')
            .order('created_at', { ascending: false })
            .limit(1)
            .single();
      assert(fallbackAtt?.id);
      const { error: prevUpErr } = await f.service.storage
        .from('attachments')
        .upload(previewStoragePath(f.userId, fallbackAtt.id, 1), tinyJpeg, {
          contentType: 'image/jpeg',
          upsert: false,
        });
      assertEquals(prevUpErr, null);

      const vecAfter = await f.mcp.callTool('read_file', { file: vecHandle, pages: '1', as: 'image' });
      assertEquals(vecAfter.isError, false, vecAfter.text);
      assertEquals(vecAfter.images.length, 1);
      assertEquals(vecAfter.images[0]?.mimeType, 'image/jpeg');
      assertEquals((vecAfter.structured.layers as { preview: number[] }).preview, [1]);

      // scan_file runs OCR pipeline synchronously on the PNG using mock LLM container
      await llmReset();
      await llmQueue(JSON.stringify({ markdown: '[Sayfa 1]\nTahta notu: $F = m \\cdot a$' }));
      const scanned = await f.mcp.callTool('scan_file', { file: pngHandle });
      assertEquals(scanned.isError, false, scanned.text);
      assertEquals(scanned.structured.status, 'done');
      assertEquals(scanned.structured.pages, 1);

      const readOcr = await f.mcp.callTool('read_file', { file: pngHandle, as: 'text' });
      assertEquals(readOcr.isError, false, readOcr.text);
      assert(readOcr.text.includes('Tahta notu'), readOcr.text);
    });
  },
});

// ---------------------------------------------------------------------------
// Write-disabled guard across all Faz 3a tools
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3a · WRITE_DISABLED rejects writing tools while read_document, list_mistakes and read_file stay allowed',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Matematik', 'MATH 101', ['Türev']);
      const topicHandle = codeOf('K', topicIds[0]!);

      // Seed one PNG file while writes are on
      const pngBytes = await encodeRawPixelsToPng({
        width: 2,
        height: 2,
        channels: 3,
        pixels: new Uint8Array(2 * 2 * 3).fill(100),
      });
      const up = await f.mcp.callTool('upload_file', {
        fileName: 'okunur.png',
        mimeType: 'image/png',
        contentBase64: toBase64(pngBytes),
        topic: topicHandle,
      });
      assertEquals(up.isError, false, up.text);
      const fileHandle = up.structured.file as string;

      await f.setCanWrite(false);

      for (const [toolName, args] of [
        ['record_attempt', { source: { title: 'Test' }, items: [{ questionId: 'Q1', points: 5, maxPoints: 10, status: 'partial' }] }],
        ['update_mistake_book', { add: [{ topic: topicHandle, body: 'Türev işareti hatası' }] }],
        ['scan_file', { file: fileHandle }],
        ['render_document', { title: 'Test', source: 'İçerik', topic: topicHandle }],
      ] as const) {
        const res = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(res.isError, true, `${toolName} should fail when writing is off`);
        assertEquals((res.structured.error as { code?: string })?.code, 'WRITE_DISABLED', toolName);
      }

      // Read-only Faz 3a tools continue working cleanly
      const lm = await f.mcp.callTool('list_mistakes', { status: 'open' });
      assertEquals(lm.isError, false, lm.text);
      const rf = await f.mcp.callTool('read_file', { file: fileHandle, as: 'image' });
      assertEquals(rf.isError, false, rf.text);
      assertEquals(rf.images.length, 1);
      const rd = await f.mcp.callTool('read_document', { document: fileHandle });
      assertEquals(rd.isError, false, rd.text);
    });
  },
});
