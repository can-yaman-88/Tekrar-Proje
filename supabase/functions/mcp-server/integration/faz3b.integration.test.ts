// Faz 3b end-to-end integration tests against a live Supabase stack
// (SARTNAME 3.5, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, R15 + WRITE_DISABLED).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { PDFDocument } from 'pdf-lib';
import { toBase64 } from '../../_shared/files/file-text.ts';
import { encodeRawPixelsToPng } from '../file-images.ts';
import { codeOf } from '../permanent-handles.ts';
import {
  IT_ENABLED,
  llmCalls,
  llmReset,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopics(
  f: TestFixture,
  courseName: string,
  code: string,
  topics: readonly { title: string; chapter?: string; week?: number }[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code })
    .select('id')
    .single();
  if (cErr) throw new Error(cErr.message);

  const { data: rows, error: tErr } = await f.service
    .from('topics')
    .insert(
      topics.map((t, idx) => ({
        user_id: f.userId,
        course_id: course.id,
        title: t.title,
        chapter: t.chapter ?? null,
        week_number: t.week ?? idx + 1,
        position: idx,
        in_study_cycle: true,
      })),
    )
    .select('id');
  if (tErr) throw new Error(tErr.message);
  return { courseId: course.id, topicIds: rows.map((r) => r.id) };
}

// ---------------------------------------------------------------------------
// 3.5 Patterns: manage_patterns, list_patterns, export_pattern_sheet (both),
//     validated pattern O… on quiz & record_attempt, patterns telemetry (x/y)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 3.5 patterns CRUD, Formullu & Adimlar sheets, 10-question quiz & patterns telemetry (x/y)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Diferansiyel Denklemler', 'MATH 212', [
        { title: 'Laplace Dönüşümü', chapter: 'Ch6', week: 6 },
      ]);
      const courseHandle = codeOf('D', courseId);
      const topicHandle = codeOf('K', topicIds[0]!);

      // 1. Create 3 patterns on MATH 212 Ch6
      const created = await f.mcp.callTool('manage_patterns', {
        create: [
          {
            topic: topicHandle,
            title: 'Basamak fonksiyonu',
            steps: ['Denklemi birim basamak cinsinden yaz', 'Kaydırma teoremini uygula'],
            formulas: ['\\mathcal{L}\\{u_c(t)f(t-c)\\} = e^{-cs}F(s)'],
            traps: ['f(t) yerine f(t-c) yaz'],
          },
          {
            topic: topicHandle,
            title: 'Konvolüsyon integrali',
            steps: ['Çarpım halindeki iki Laplace terimini ayır', 'Konvolüsyon integralini kur'],
            formulas: ['(f * g)(t) = \\int_0^t f(t-\\tau)g(\\tau)d\\tau'],
          },
          {
            topic: topicHandle,
            title: 'Dirac delta dürtüsü',
            steps: ['Dürtü anını belirle', 'Süzme özelliğini uygula'],
            formulas: ['\\mathcal{L}\\{\\delta(t-c)\\} = e^{-cs}'],
          },
        ],
      });
      assertEquals(created.isError, false, created.text);
      const pats = created.structured.created as { pattern: string; title: string }[];
      assertEquals(pats.length, 3);
      const [o1, o2, o3] = pats.map((p) => p.pattern);
      assert(o1 && o2 && o3 && o1.startsWith('O'));

      // 2. list_patterns by course & chapter
      const listed = await f.mcp.callTool('list_patterns', { course: courseHandle, chapter: 'Ch6' });
      assertEquals(listed.isError, false, listed.text);
      assertEquals((listed.structured.patterns as unknown[]).length, 3);

      // 3. export_pattern_sheet(variant: "both") produces MATH212_Ch6_Oruntu_Formullu.pdf & Adimlar.pdf
      const exported = await f.mcp.callTool('export_pattern_sheet', {
        course: courseHandle,
        chapter: 'Ch6',
        variant: 'both',
      });
      assertEquals(exported.isError, false, exported.text);
      const files = exported.structured.files as string[];
      const details = exported.structured.details as { file: string; fileName: string; variant: string }[];
      assertEquals(files.length, 2);
      assertEquals(
        details.map((d) => d.fileName).sort(),
        ['MATH212_Ch6_Oruntu_Adimlar.pdf', 'MATH212_Ch6_Oruntu_Formullu.pdf'],
      );

      // Verify DB metadata (origin:'mcp', file_role:'study_material', category:'summary' → Notlar/<DERS>/Notlar/)
      const { data: attRows } = await f.service
        .from('attachments')
        .select('title, origin, file_role, category')
        .eq('user_id', f.userId)
        .in('title', ['MATH212_Ch6_Oruntu_Formullu.pdf', 'MATH212_Ch6_Oruntu_Adimlar.pdf']);
      assertEquals(attRows?.length, 2);
      for (const row of attRows ?? []) {
        assertEquals(row.origin, 'mcp');
        assertEquals(row.file_role, 'study_material');
        assertEquals(row.category, 'summary');
      }

      // Verify Adimlar PDF text has NO formulas, while Formullu has formulas
      const stepsFile = details.find((d) => d.variant === 'steps')!.file;
      const formFile = details.find((d) => d.variant === 'formulas')!.file;
      const stepsText = await f.mcp.callTool('read_file', { file: stepsFile, as: 'text' });
      const formText = await f.mcp.callTool('read_file', { file: formFile, as: 'text' });
      assertEquals(stepsText.isError, false, stepsText.text);
      assert(!stepsText.text.includes('e^{-cs}'), `Adimlar sheet leaked formula:\n${stepsText.text}`);
      assert(!stepsText.text.includes('Formüller:'), stepsText.text);
      assert(formText.text.includes('e^{-cs}'), formText.text);

      // 4. Invalid O… handle in create_quiz is rejected with NOT_FOUND
      const badQuiz = await f.mcp.callTool('create_quiz', {
        kind: 'quiz',
        topics: [topicHandle],
        questionCount: 3,
        brief: 'Geçersiz örüntü testi',
        content: {
          title: 'Hatalı Quiz',
          questions: [
            { topicId: topicHandle, pattern: 'Odeadbeef', prompt: 'Soru 1 nedir?', choices: ['A', 'B'], answerIndex: 0, answer: 'A', explanation: '' },
            { topicId: topicHandle, prompt: 'Soru 2 nedir?', choices: ['A', 'B'], answerIndex: 0, answer: 'A', explanation: '' },
            { topicId: topicHandle, prompt: 'Soru 3 nedir?', choices: ['A', 'B'], answerIndex: 0, answer: 'A', explanation: '' },
          ],
        },
      });
      assertEquals(badQuiz.isError, true);
      assertEquals((badQuiz.structured.error as { code?: string })?.code, 'NOT_FOUND');

      // 5. 10-question quiz tagged with real O… patterns (4×o1, 4×o2, 2×o3)
      const qPatterns = [o1, o1, o1, o1, o2, o2, o2, o2, o3, o3];
      const quizRes = await f.mcp.callTool('create_quiz', {
        kind: 'quiz',
        topics: [topicHandle],
        questionCount: 10,
        brief: 'MATH 212 Ch6 örüntü ölçüm quizi',
        content: {
          title: 'Ch6 Örüntü Quizi',
          questions: qPatterns.map((pat, i) => ({
            topicId: topicHandle,
            pattern: pat,
            prompt: `Ch6 örnek soru ${i + 1}: doğru dönüşümü seçin.`,
            choices: ['Doğru şık', 'Yanlış 1', 'Yanlış 2', 'Yanlış 3'],
            answerIndex: 0,
            answer: 'Doğru şık',
            explanation: 'Kurala göre.',
          })),
        },
      });
      assertEquals(quizRes.isError, false, quizRes.text);
      const quizHandle = quizRes.structured.quiz as string;
      assert(quizHandle && quizHandle.startsWith('Z'));

      // Submit answers: o1=3/4, o2=2/4, o3=2/2
      const choices = [0, 0, 0, 1, 0, 0, 1, 2, 0, 0];
      const subRes = await f.mcp.callTool('submit_quiz_answers', {
        quiz: quizHandle,
        answers: choices.map((choice, idx) => ({ question: `q${idx + 1}`, choice })),
      });
      assertEquals(subRes.isError, false, subRes.text);

      // 6. get_quiz_result reports byPattern
      const resOut = await f.mcp.callTool('get_quiz_result', { quiz: quizHandle });
      assertEquals(resOut.isError, false, resOut.text);
      const byPattern = resOut.structured.byPattern as { pattern: string; correct: number; total: number }[];
      assertEquals(byPattern.length, 3);
      assertEquals(byPattern.find((p) => p.pattern === o1)?.correct, 3);
      assertEquals(byPattern.find((p) => p.pattern === o1)?.total, 4);
      assertEquals(byPattern.find((p) => p.pattern === o2)?.correct, 2);
      assertEquals(byPattern.find((p) => p.pattern === o3)?.correct, 2);

      // 7. read_telemetry(view:"patterns") reports exact x/y per pattern
      const tel = await f.mcp.callTool('read_telemetry', { view: 'patterns', course: courseHandle, days: 14 });
      assertEquals(tel.isError, false, tel.text);
      assert(tel.text.includes(`${o1}`) && tel.text.includes('3/4'), tel.text);
      assert(tel.text.includes(`${o2}`) && tel.text.includes('2/4'), tel.text);
      assert(tel.text.includes(`${o3}`) && tel.text.includes('2/2'), tel.text);
    });
  },
});

// ---------------------------------------------------------------------------
// 3.7 Past exam bank: tag_files, search with role, LLM-free index_questions, list_past_questions
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 3.7 tag_files, search role, LLM-free index_questions & list_past_questions',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'Kontrol Hacimleri', chapter: 'Ch5', week: 5 },
      ]);
      const courseHandle = codeOf('D', courseId);
      const topicHandle = codeOf('K', topicIds[0]!);

      const patRes = await f.mcp.callTool('manage_patterns', {
        create: [{ topic: topicHandle, title: 'Sürekli akış lületaşı', steps: ['Enerji dengesini yaz'] }],
      });
      const patternHandle = (patRes.structured.created as { pattern: string }[])[0]!.pattern;

      // Upload a minimal valid PDF representing a past midterm
      const doc = await PDFDocument.create();
      doc.addPage([300, 400]);
      const pdfBytes = await doc.save();
      const up = await f.mcp.callTool('upload_file', {
        fileName: 'ME202_2024_Guz_Vize1.pdf',
        mimeType: 'application/pdf',
        contentBase64: toBase64(pdfBytes),
      });
      assertEquals(up.isError, false, up.text);
      const fileHandle = up.structured.file as string;

      // 1. tag_files sets role, course, term, examKind
      const tagged = await f.mcp.callTool('tag_files', {
        files: [{ file: fileHandle, role: 'past_exam', course: courseHandle, term: '2024-Güz', examKind: 'midterm' }],
      });
      assertEquals(tagged.isError, false, tagged.text);
      assertEquals((tagged.structured.tagged as { role: string }[])[0]?.role, 'past_exam');

      // 2. search results include the file's role
      const found = await f.mcp.callTool('search', { query: 'ME202_2024_Guz_Vize1' });
      assertEquals(found.isError, false, found.text);
      assert(found.text.includes('[past_exam'), found.text);

      // 3. index_questions writes into past_exam_* with ZERO LLM calls
      await llmReset();
      const indexed = await f.mcp.callTool('index_questions', {
        file: fileHandle,
        label: '2024 Güz Vize 1',
        term: '2024-Güz',
        examKind: 'midterm',
        examYear: 2024,
        questions: [
          {
            number: '1',
            topic: topicHandle,
            pattern: patternHandle,
            points: 35,
            kind: 'calculation',
            summary: 'Buhar lületaşında çıkış hızı ve kesit alanı hesabı.',
          },
          {
            number: '2',
            topic: topicHandle,
            points: 30,
            kind: 'open',
            summary: 'Adyabatik türbinin izentropik verim yorumu.',
          },
        ],
      });
      assertEquals(indexed.isError, false, indexed.text);
      assertEquals((indexed.structured.questions as unknown[]).length, 2);

      const calls = await llmCalls();
      assertEquals(calls.calls.length, 0, 'index_questions must make ZERO LLM calls');

      // 4. list_past_questions by topic and by pattern
      const byTopic = await f.mcp.callTool('list_past_questions', { topic: topicHandle });
      assertEquals(byTopic.isError, false, byTopic.text);
      assertEquals((byTopic.structured.questions as unknown[]).length, 2);

      const byPattern = await f.mcp.callTool('list_past_questions', { pattern: patternHandle });
      assertEquals(byPattern.isError, false, byPattern.text);
      const patQs = byPattern.structured.questions as { number: string; pattern: string }[];
      assertEquals(patQs.length, 1);
      assertEquals(patQs[0]?.number, '1');
      assertEquals(patQs[0]?.pattern, patternHandle);
    });
  },
});

// ---------------------------------------------------------------------------
// 3.8 Course rubric: set_course_rubric versioned, get_state(about) & read_telemetry(course)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 3.8 set_course_rubric versioning, get_state(about:"termo") & read_telemetry(course)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'İlk Yasa', chapter: 'Ch4', week: 4 },
      ]);
      const courseHandle = codeOf('D', courseId);

      const v1 = await f.mcp.callTool('set_course_rubric', {
        course: courseHandle,
        markdown: '### Kriter v1\n- Her adımda birim yazılacak.',
      });
      assertEquals(v1.isError, false, v1.text);
      assertEquals(v1.structured.version, 1);

      const v2 = await f.mcp.callTool('set_course_rubric', {
        course: courseHandle,
        markdown: '### Kriter v2\n- Her adımda birim yazılacak.\n- Kontrol hacmi şeması çizilecek (%20 puan).',
      });
      assertEquals(v2.isError, false, v2.text);
      assertEquals(v2.structured.version, 2);

      // Both versions stored in course_rubric_versions
      const { data: versions } = await f.user
        .from('course_rubric_versions')
        .select('version, markdown')
        .eq('course_id', courseId)
        .order('version', { ascending: true });
      assertEquals(versions?.length, 2);
      assertEquals(versions?.[0]?.version, 1);
      assertEquals(versions?.[1]?.version, 2);

      // get_state(about: "termo ...") returns ME 202 rubric automatically
      const state = await f.mcp.callTool('get_state', { full: false, about: 'termo sınavına nasıl çalışayım?' });
      assertEquals(state.isError, false, state.text);
      assert(state.text.includes('Kontrol hacmi şeması çizilecek'), state.text);

      // read_telemetry(view: "course") returns the rubric too
      const tel = await f.mcp.callTool('read_telemetry', { view: 'course', course: courseHandle });
      assertEquals(tel.isError, false, tel.text);
      assert(tel.text.includes('Kontrol hacmi şeması çizilecek'), tel.text);
    });
  },
});

// ---------------------------------------------------------------------------
// 4.1 & 4.2 Topic briefing + Feynman history (preQuestions, diff, photos, telemetry)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 4.1 & 4.2 briefing (exact 3 preQuestions), Feynman 2-round diff, photos & feynman telemetry',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'Entropi', chapter: 'Ch6', week: 6 },
      ]);
      const topicHandle = codeOf('K', topicIds[0]!);

      // Rejects 2 preQuestions
      const badBriefing = await f.mcp.callTool('set_topic_briefing', {
        topic: topicHandle,
        markdown: 'Entropi giriş brifingi.',
        preQuestions: ['Soru 1?', 'Soru 2?'],
      });
      assertEquals(badBriefing.isError, true);
      assertEquals((badBriefing.structured.error as { code?: string })?.code, 'INVALID_PARAMS');

      // Accepts exactly 3 preQuestions
      const setB = await f.mcp.callTool('set_topic_briefing', {
        topic: topicHandle,
        markdown: '## Kapsam\nClausius eşitsizliği, entropi üretimi ve izentropik verim.',
        preQuestions: [
          'Tersinir ve tersinmez süreç arasındaki temel fark nedir?',
          'Entropi üretimi neden negatif olamaz?',
          'İzentropik süreç her zaman adyabatik midir?',
        ],
      });
      assertEquals(setB.isError, false, setB.text);

      // Student writes an optional answer via web (authenticated update on answers column only)
      const { error: ansErr } = await f.user
        .from('topic_briefings')
        .update({ answers: ['Sürtünme ve ısı kaybı olmaması.', '', ''] })
        .eq('topic_id', topicIds[0]!);
      assertEquals(ansErr, null);

      const gotB = await f.mcp.callTool('get_topic_briefing', { topic: topicHandle });
      assertEquals(gotB.isError, false, gotB.text);
      assertEquals((gotB.structured.preQuestions as string[]).length, 3);
      assertEquals((gotB.structured.answers as string[])[0], 'Sürtünme ve ısı kaybı olmaması.');
      assert(typeof gotB.structured.updatedAt === 'string');

      // Upload a Feynman page photo (PNG)
      const pngBytes = await encodeRawPixelsToPng({
        width: 4,
        height: 4,
        channels: 3,
        pixels: new Uint8Array(4 * 4 * 3).fill(210),
      });
      const upPhoto = await f.mcp.callTool('upload_file', {
        fileName: 'feynman_sayfa1.png',
        mimeType: 'image/png',
        contentBase64: toBase64(pngBytes),
        topic: topicHandle,
      });
      assertEquals(upPhoto.isError, false, upPhoto.text);
      const photoHandle = upPhoto.structured.file as string;

      // Round 1 brief must include the 3 preQuestions & student's saved answer
      const brief1 = await f.mcp.callTool('feynman_review', {
        topic: topicHandle,
        explanation: 'Entropi sistemdeki düzensizliğin ölçüsüdür ve adyabatik süreçlerde sabit kalır.',
        files: [photoHandle],
      });
      assertEquals(brief1.isError, false, brief1.text);
      assert(brief1.text.includes('Entropi üretimi neden negatif olamaz?'), brief1.text);
      assert(brief1.text.includes('Sürtünme ve ısı kaybı olmaması.'), brief1.text);

      // Round 1 review saved with preQuestionCheck + missing + attached photo
      const rev1 = await f.mcp.callTool('feynman_review', {
        topic: topicHandle,
        explanation: 'Entropi sistemdeki düzensizliğin ölçüsüdür ve adyabatik süreçlerde sabit kalır.',
        files: [photoHandle],
        content: {
          coverage: 55,
          covered: ['Entropinin hal özelliği olduğunu sezdirmişsin.'],
          missing: [
            { point: 'Clausius eşitsizliği', why: 'Tersinmezliği nicel olarak tanımlar.', major: true },
            { point: 'İzentropik verim formülü', why: 'Türbin sorularında doğrudan kullanılır.', major: true },
          ],
          misconceptions: [
            { claim: 'Her adyabatik süreçte entropi sabittir', correction: 'Yalnızca tersinir adyabatik süreç izentropiktir.' },
          ],
          suggestedMistakes: [{ body: 'Adyabatik ile izentropik süreçleri aynı sandım' }],
          nextStep: 'Clausius eşitsizliğini yazıp tekrar anlat.',
          preQuestionCheck: [
            { question: 'Tersinir ve tersinmez süreç arasındaki temel fark nedir?', studentAnswer: 'Sürtünme ve ısı kaybı olmaması.', verdict: 'partial', note: 'Yarı-statik şartını ekle.' },
          ],
        },
      });
      assertEquals(rev1.isError, false, rev1.text);
      assertEquals(rev1.structured.coverage, 55);
      assertEquals(rev1.structured.files, [photoHandle]);

      // Round 2 brief must include Round 1's missing items
      const brief2 = await f.mcp.callTool('feynman_review', {
        topic: topicHandle,
        explanation: 'Clausius eşitsizliğine göre kapalı çevrimde dQ/T integrali sıfırdan küçük eşittir, tersinir adyabatik süreç izentropiktir.',
      });
      assertEquals(brief2.isError, false, brief2.text);
      assert(brief2.text.includes('Clausius eşitsizliği'), brief2.text);
      assert(brief2.text.includes('İzentropik verim formülü'), brief2.text);

      // Round 2 review saved with closedSinceLast & stillMissing
      const rev2 = await f.mcp.callTool('feynman_review', {
        topic: topicHandle,
        explanation: 'Clausius eşitsizliğine göre kapalı çevrimde dQ/T integrali sıfırdan küçük eşittir, tersinir adyabatik süreç izentropiktir.',
        content: {
          coverage: 85,
          covered: ['Clausius eşitsizliği doğru.', 'Tersinir adyabatik şartı net.'],
          missing: [{ point: 'İzentropik verim formülü', why: 'Türbin/kompresör hesabı için gerekli.', major: true }],
          misconceptions: [],
          suggestedMistakes: [],
          nextStep: 'İzentropik verimle 3 soru çöz.',
          closedSinceLast: ['Clausius eşitsizliği'],
          stillMissing: ['İzentropik verim formülü'],
        },
      });
      assertEquals(rev2.isError, false, rev2.text);
      assertEquals(rev2.structured.closedSinceLast, ['Clausius eşitsizliği']);
      assertEquals(rev2.structured.stillMissing, ['İzentropik verim formülü']);

      // read_telemetry(view:"feynman") reports %55 → %85 progression
      const tel = await f.mcp.callTool('read_telemetry', { view: 'feynman', topic: topicHandle });
      assertEquals(tel.isError, false, tel.text);
      assert(tel.text.includes('%55') && tel.text.includes('%85'), tel.text);
    });
  },
});

// ---------------------------------------------------------------------------
// 4.3 & R15: manage_cards approve (under claude_scheduled) & edit (FSRS kept, card_versions saved)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 4.3 & R15 manage_cards approve (claude_scheduled) & edit situation_action preserving FSRS + card_versions',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopics(f, 'Matematik', 'MATH 212', [
        { title: 'Euler Denklemi', chapter: 'Ch5', week: 5 },
      ]);
      const topicId = topicIds[0]!;

      // Seed a draft card with non-zero FSRS stats to verify edit NEVER resets schedule
      const dueAt = new Date(Date.now() + 5 * 86400_000).toISOString();
      const { data: cardRow, error: cErr } = await f.service
        .from('cards')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          kind: 'basic',
          card_type: 'first_step',
          front: 'Eski soru ön yüzü',
          back: 'Eski cevap arka yüzü',
          extra: 'Eski not',
          source: 'assistant',
          status: 'draft',
          state: 2,
          reps: 4,
          lapses: 1,
          stability: 12.5,
          difficulty: 5.2,
          due: dueAt,
        })
        .select('id')
        .single();
      assertEquals(cErr, null);
      const cardHandle = codeOf('C', cardRow!.id);

      // R15: scheduled session can approve draft cards
      const begun = await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Gece kart onayı' });
      assertEquals(begun.isError, false, begun.text);

      const approved = await f.mcp.callTool('manage_cards', { approve: [cardHandle] });
      assertEquals(approved.isError, false, approved.text);
      assertEquals(approved.structured.approved, [cardHandle]);

      // Edit wording & switch cardType to situation_action; FSRS fields must remain identical
      const edited = await f.mcp.callTool('manage_cards', {
        edit: [
          {
            card: cardHandle,
            front: 'Durum: $x^2 y\'\' + a x y\' + b y = 0$ biçiminde Euler denklemi verildi.',
            back: 'Ne yapılır / nasıl yapılır: $y = x^r$ dene, $r(r-1)+ar+b=0$ çöz. · Olası hata: $r^2 + ar + b = 0$ yazmak.',
            cardType: 'situation_action',
          },
        ],
      });
      assertEquals(edited.isError, false, edited.text);
      assertEquals(edited.structured.edited, [cardHandle]);

      const { data: after } = await f.service
        .from('cards')
        .select('status, card_type, front, back, state, reps, lapses, stability, difficulty')
        .eq('id', cardRow!.id)
        .single();
      assertEquals(after?.status, 'active');
      assertEquals(after?.card_type, 'situation_action');
      assertEquals(after?.state, 2);
      assertEquals(after?.reps, 4);
      assertEquals(after?.lapses, 1);
      assertEquals(Number(after?.stability), 12.5);
      assertEquals(Number(after?.difficulty), 5.2);

      // Prior wording archived in card_versions
      const { data: versions } = await f.user
        .from('card_versions')
        .select('front, back, card_type, actor')
        .eq('card_id', cardRow!.id);
      assertEquals(versions?.length, 1);
      assertEquals(versions?.[0]?.front, 'Eski soru ön yüzü');
      assertEquals(versions?.[0]?.back, 'Eski cevap arka yüzü');
      assertEquals(versions?.[0]?.card_type, 'first_step');
      assertEquals(versions?.[0]?.actor, 'claude_scheduled');
    });
  },
});

// ---------------------------------------------------------------------------
// 4.4 Open-book exam pack: compile_exam_pack (TOC + page numbers, Doğrusu only, missing sections)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · 4.4 compile_exam_pack produces page-numbered TOC PDF, Doğrusu-only mistakes & reports missing sections',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'Kontrol Hacimleri', chapter: 'Ch5', week: 5 },
        { title: 'İkinci Yasa ve Entropi', chapter: 'Ch6', week: 6 },
      ]);
      const courseHandle = codeOf('D', courseId);
      const [t1Id, t2Id] = topicIds;
      const t1 = codeOf('K', t1Id!);
      const t2 = codeOf('K', t2Id!);

      // Seed Quiz 2 with both topics in exam_topics
      const examDate = new Date(Date.parse(`${f.today}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
      const { data: examRow, error: eErr } = await f.service
        .from('exams')
        .insert({ user_id: f.userId, course_id: courseId, title: 'Quiz 2', exam_date: examDate, kind: 'quiz' })
        .select('id')
        .single();
      assertEquals(eErr, null);
      const examHandle = codeOf('S', examRow!.id);
      await f.service.from('exam_topics').insert([
        { user_id: f.userId, exam_id: examRow!.id, topic_id: t1Id! },
        { user_id: f.userId, exam_id: examRow!.id, topic_id: t2Id! },
      ]);

      // Topic 1: briefing + concept note + pattern + mistake (with BOTH raw body & Doğrusu correction)
      await f.mcp.callTool('set_topic_briefing', {
        topic: t1,
        markdown: 'Sürekli akış kütle ve enerji dengesi özeti.',
        preQuestions: ['Soru A?', 'Soru B?', 'Soru C?'],
      });
      await f.service.from('notes').insert({
        user_id: f.userId,
        topic_id: t1Id!,
        title: 'Ch5 Konsept',
        body: 'Sürekli akışta $\\dot{m}_1 = \\dot{m}_2$ geçerlidir.',
        kind: 'concept',
        origin: 'own',
      });
      await f.mcp.callTool('manage_patterns', {
        create: [{ topic: t1, title: 'Türbin işi', steps: ['Entalpileri tablodan oku'], formulas: ['w = h_1 - h_2'] }],
      });
      await f.service.from('topic_mistakes').insert({
        user_id: f.userId,
        topic_id: t1Id!,
        body: 'HAM_YANLIS_METIN_PAKETE_GIRMEMELI',
        correction: 'DOGRUSU_SATIRI_ISIL_ISARET_KURALI',
      });

      // Topic 2: ONLY briefing (concept_notes, feynman_notes, pattern_sheets, formula_sheets, mistake_corrections missing)
      await f.mcp.callTool('set_topic_briefing', {
        topic: t2,
        markdown: 'Entropi dengesi temel ilkeleri.',
        preQuestions: ['Entropi 1?', 'Entropi 2?', 'Entropi 3?'],
      });

      const packed = await f.mcp.callTool('compile_exam_pack', {
        exam: examHandle,
        layout: 'print',
      });
      assertEquals(packed.isError, false, packed.text);
      const fileHandle = packed.structured.file as string;
      const pages = packed.structured.pages as number;
      const toc = packed.structured.toc as { title: string; page: number }[];
      const sections = packed.structured.sections as { topic: string; page: number; included: string[]; missing: string[] }[];

      assert(fileHandle.startsWith('E'));
      assertEquals(toc.length, 2);
      assertEquals(toc[0]!.page, 2);
      assert(toc[1]!.page > toc[0]!.page, JSON.stringify(toc));
      assert(pages >= toc[1]!.page);

      // Topic 2 reports missing concept_notes without failing compilation
      const sec2 = sections.find((s) => s.topic === t2)!;
      assert(sec2.missing.includes('concept_notes'), JSON.stringify(sec2));
      assert(sec2.included.includes('briefings'), JSON.stringify(sec2));

      // Verify library metadata (under exam's course, study_material, summary → Notlar/ME202/Notlar/)
      const { data: att } = await f.service
        .from('attachments')
        .select('course_id, exam_id, origin, file_role, category, page_count, storage_path')
        .eq('user_id', f.userId)
        .eq('exam_id', examRow!.id)
        .single();
      assertEquals(att?.course_id, courseId);
      assertEquals(att?.origin, 'mcp');
      assertEquals(att?.file_role, 'study_material');
      assertEquals(att?.category, 'summary');
      assertEquals(att?.page_count, pages);

      const { data: blob } = await f.service.storage.from('attachments').download(att!.storage_path!);
      assert(blob);
      const loadedPdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
      assertEquals(loadedPdf.getPageCount(), pages);

      // Pack text includes ONLY "Doğrusu" correction and NEVER raw mistake body
      const packText = await f.mcp.callTool('read_file', { file: fileHandle, as: 'text' });
      assertEquals(packText.isError, false, packText.text);
      assert(packText.text.includes('DOGRUSU_SATIRI_ISIL_ISARET_KURALI'), packText.text);
      assert(!packText.text.includes('HAM_YANLIS_METIN_PAKETE_GIRMEMELI'), 'Raw mistake body must NOT appear in exam pack');
      assert(courseHandle.startsWith('D'));
    });
  },
});

// ---------------------------------------------------------------------------
// WRITE_DISABLED guard across all Faz 3b tools
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 3b · WRITE_DISABLED rejects all new writing tools while read tools & feynman brief stay allowed',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Fizik', 'PHYS 102', [
        { title: 'Gauss Yasası', chapter: 'Ch2', week: 2 },
      ]);
      const courseHandle = codeOf('D', courseId);
      const topicHandle = codeOf('K', topicIds[0]!);

      const { data: examRow } = await f.service
        .from('exams')
        .insert({ user_id: f.userId, course_id: courseId, title: 'Vize 1', exam_date: f.today, kind: 'midterm' })
        .select('id')
        .single();
      const examHandle = codeOf('S', examRow!.id);
      await f.service.from('exam_topics').insert({ user_id: f.userId, exam_id: examRow!.id, topic_id: topicIds[0]! });

      const { data: cardRow } = await f.service
        .from('cards')
        .insert({ user_id: f.userId, topic_id: topicIds[0]!, kind: 'basic', front: 'Ön', back: 'Arka', source: 'assistant', status: 'draft' })
        .select('id')
        .single();
      const cardHandle = codeOf('C', cardRow!.id);

      const doc = await PDFDocument.create();
      doc.addPage([200, 200]);
      const up = await f.mcp.callTool('upload_file', {
        fileName: 'sinav.pdf',
        mimeType: 'application/pdf',
        contentBase64: toBase64(await doc.save()),
        course: courseHandle,
      });
      const fileHandle = up.structured.file as string;

      await f.setCanWrite(false);

      for (const [toolName, args] of [
        ['manage_patterns', { create: [{ topic: topicHandle, title: 'Küre simetrisi', steps: ['Gauss yüzeyi seç'] }] }],
        ['export_pattern_sheet', { course: courseHandle, variant: 'steps' }],
        ['tag_files', { files: [{ file: fileHandle, role: 'past_exam' }] }],
        ['index_questions', { file: fileHandle, questions: [{ number: '1', topic: topicHandle, summary: 'Soru 1' }] }],
        ['set_course_rubric', { course: courseHandle, markdown: 'Kriter' }],
        ['set_topic_briefing', { topic: topicHandle, markdown: 'Brifing', preQuestions: ['S1?', 'S2?', 'S3?'] }],
        ['compile_exam_pack', { exam: examHandle }],
        ['manage_cards', { approve: [cardHandle] }],
        [
          'feynman_review',
          {
            topic: topicHandle,
            explanation: 'Gauss yasası kapalı yüzeyden geçen elektrik akısının iç yükle ilişkisini verir.',
            content: { coverage: 70, covered: ['Akı tanımı'], missing: [], misconceptions: [], suggestedMistakes: [], nextStep: 'Devam' },
          },
        ],
      ] as const) {
        const res = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(res.isError, true, `${toolName} must fail with WRITE_DISABLED`);
        assertEquals((res.structured.error as { code?: string })?.code, 'WRITE_DISABLED', toolName);
      }

      // Read-only Faz 3b tools & feynman_review brief-only remain allowed
      for (const [toolName, args] of [
        ['list_patterns', { course: courseHandle }],
        ['list_past_questions', { topic: topicHandle }],
        ['get_topic_briefing', { topic: topicHandle }],
        ['read_telemetry', { view: 'patterns', course: courseHandle }],
        ['read_telemetry', { view: 'feynman', topic: topicHandle }],
        ['feynman_review', { topic: topicHandle, explanation: 'Gauss yasası kapalı yüzeyden geçen elektrik akısının iç yükle ilişkisini verir.' }],
      ] as const) {
        const res = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(res.isError, false, `${toolName} should succeed with writes off: ${res.text}`);
      }
    });
  },
});
